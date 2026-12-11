import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import {
	defaultIdempotencyKey,
	kom360Request,
	dueOccurrences,
	kom360RequestAll,
	organisationId,
	parseJsonParameter,
} from './shared/transport';
import { agentCall, type AgentOperation } from './shared/agent';

const NETWORKS = [
	'instagram',
	'linkedin',
	'tiktok',
	'youtube',
	'x',
	'facebook_page',
	'facebook_group',
	'reddit',
];
const VARIANT_STATUSES = [
	'proposed',
	'changes_requested',
	'revised',
	'approved',
	'scheduled',
	'published',
	'failed',
	'rejected',
];
const GESTURES = [
	'comment',
	'dm_reply',
	'follow',
	'like_comment',
	'like_post',
	'publish',
	'reply',
	'share',
];
const ACTIVITY_TYPES = ['audit', 'engagement', 'fast_watch', 'publish', 'replies', 'scouting'];
const INCIDENT_TYPES = [
	'account_locked',
	'captcha',
	'input_misdirected',
	'login',
	'publish_failed',
	'silent_failure',
	'timeout',
	'tool_blocked',
	'ui_unavailable',
	'warning',
];
const AGENTS = [
	'chatgpt_agent',
	'claude_code',
	'claude_in_chrome',
	'codex',
	'gemini_cli',
	'hermes',
	'n8n',
	'other',
];
const TASK_TYPES = [
	'engagement',
	'scouting',
	'audience_reading',
	'post_metrics_reading',
	'post_proposal',
	'daily_review',
	'custom',
];

const toOptions = (values: string[]) => values.map((v) => ({ name: v, value: v }));

const show = (resource: string, operation: string[]) => ({
	show: { resource: [resource], operation },
});

/** Champs « Return All » + « Limit » des listes REST. */
function paging(resource: string, operation: string): INodeProperties[] {
	return [
		{
			displayName: 'Return All',
			name: 'returnAll',
			type: 'boolean',
			default: false,
			description: 'Whether to return all results or only up to a given limit',
			displayOptions: show(resource, [operation]),
		},
		{
			displayName: 'Limit',
			name: 'limit',
			type: 'number',
			typeOptions: { minValue: 1 },
			default: 50,
			description: 'Max number of results to return',
			displayOptions: {
				show: { resource: [resource], operation: [operation], returnAll: [false] },
			},
		},
	];
}

const idempotencyField = (resource: string, operation: string | string[]): INodeProperties => ({
	displayName: 'Idempotency Key',
	name: 'idempotencyKey',
	type: 'string',
	default: '',
	description:
		'Unique value per gesture, required by Kom360 on every write. Leave empty to use one derived from the execution, the node and the item (a retry of the same execution replays the same answer).',
	displayOptions: show(resource, Array.isArray(operation) ? operation : [operation]),
});

export class Kom360 implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Kom360',
		name: 'kom360',
		icon: { light: 'file:../../icons/kom360.svg', dark: 'file:../../icons/kom360.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Run the Kom360 agent loop (jobs, gestures, publications), read the tasks due, the posts and the journal, and submit posts',
		defaults: { name: 'Kom360' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'kom360Api', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Agent Loop', value: 'agentLoop' },
					{ name: 'Journal', value: 'journal' },
					{ name: 'Organisation', value: 'organisation' },
					{ name: 'Post', value: 'post' },
					{ name: 'Social Account', value: 'socialAccount' },
					{ name: 'Task', value: 'task' },
				],
				default: 'task',
			},

			// ----- Agent Loop (REST /v1/agent : les outils du MCP, sans MCP) -----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['agentLoop'] } },
				options: [
					{
						name: 'Declare Instance',
						value: 'declareInstance',
						description: 'Say who this AI instance is: vendor, agents, hosting (declare_instance)',
						action: 'Declare this AI instance',
					},
					{
						name: 'Finish Job',
						value: 'finishJob',
						description: 'Close a job with a status and a short summary (finish_job)',
						action: 'Finish a job',
					},
					{
						name: 'Get Brief',
						value: 'getBrief',
						description: 'Rules, limits left today, targets and exclusions of a job (get_brief)',
						action: 'Get the brief of a job',
					},
					{
						name: 'Get Guide',
						value: 'getGuide',
						description: 'The first connection guide (get_onboarding)',
						action: 'Get the first connection guide',
					},
					{
						name: 'Get Publications Due',
						value: 'getPublicationsDue',
						description:
							'Variants to publish now, and those that wait or are blocked (get_publications_due)',
						action: 'Get the publications due',
					},
					{
						name: 'Get Status',
						value: 'getStatus',
						description:
							'Organisation, this instance and its key rights, accounts, incidents (get_status)',
						action: 'Get the status',
					},
					{
						name: 'Get Tasks Due',
						value: 'getTasksDue',
						description: 'Tasks due now for this AI instance (get_tasks_due)',
						action: 'Get the tasks due for this instance',
					},
					{
						name: 'Record Gesture',
						value: 'recordAction',
						description: 'Record what happened for a reserved gesture (record_action)',
						action: 'Record a gesture',
					},
					{
						name: 'Record Publication',
						value: 'recordPublication',
						description: 'Record a variant as published, failed or scheduled (record_publication)',
						action: 'Record a publication',
					},
					{
						name: 'Report Incident',
						value: 'reportIncident',
						description: 'Report what blocks or warns: captcha, login, warning (report_incident)',
						action: 'Report an incident',
					},
					{
						name: 'Reserve Gesture',
						value: 'reserveAction',
						description: 'Ask permission for ONE gesture before doing it (reserve_action)',
						action: 'Reserve a gesture',
					},
					{
						name: 'Start Job',
						value: 'startJob',
						description:
							'Open or resume a job for an account and an activity type, or for a task (start_job)',
						action: 'Start a job',
					},
				],
				default: 'getTasksDue',
			},
			{
				displayName: 'Language',
				name: 'lang',
				type: 'options',
				options: [
					{ name: 'English', value: 'en' },
					{ name: 'French', value: 'fr' },
					{ name: 'Spanish', value: 'es' },
				],
				default: 'en',
				displayOptions: show('agentLoop', ['getGuide']),
			},
			{
				displayName: 'Vendor',
				name: 'vendor',
				type: 'options',
				options: toOptions(['anthropic', 'google', 'mistral', 'openai', 'other']),
				default: 'other',
				description: 'Vendor of the AI model',
				displayOptions: show('agentLoop', ['declareInstance']),
			},
			{
				displayName: 'Agents',
				name: 'agent',
				type: 'multiOptions',
				options: toOptions(AGENTS),
				default: ['n8n'],
				description: 'The agent or agents running this instance',
				displayOptions: show('agentLoop', ['declareInstance']),
			},
			{
				displayName: 'Hosting',
				name: 'hosting',
				type: 'options',
				options: toOptions(['cloud', 'local']),
				default: 'local',
				displayOptions: show('agentLoop', ['declareInstance']),
			},
			{
				displayName: 'Machine',
				name: 'machine',
				type: 'string',
				default: '',
				description: 'Short label of the machine, never an address or a secret',
				displayOptions: show('agentLoop', ['declareInstance']),
			},
			{
				displayName: 'Task ID',
				name: 'taskId',
				type: 'string',
				default: '',
				description:
					'Task to run (from Get Tasks Due). Empty: a job for the account and the activity type below.',
				displayOptions: show('agentLoop', ['startJob']),
			},
			{
				displayName: 'Activity Type',
				name: 'activityType',
				type: 'options',
				options: toOptions(ACTIVITY_TYPES),
				default: 'engagement',
				displayOptions: show('agentLoop', ['startJob']),
			},
			{
				displayName: 'Account',
				name: 'jobAccount',
				type: 'string',
				default: '',
				description: 'Social account ID or handle (required without a task)',
				displayOptions: show('agentLoop', ['startJob']),
			},
			{
				displayName: 'Open Sessions',
				name: 'openSessions',
				type: 'multiOptions',
				options: toOptions(NETWORKS),
				default: [],
				description: "Networks with a session really open in this instance's browser",
				displayOptions: show('agentLoop', ['startJob']),
			},
			{
				displayName: 'Job ID',
				name: 'job',
				type: 'string',
				required: true,
				default: '',
				description: 'Job ID returned by Start Job',
				displayOptions: show('agentLoop', ['getBrief', 'reserveAction', 'finishJob']),
			},
			{
				displayName: 'Target',
				name: 'target',
				type: 'string',
				required: true,
				default: '',
				description: 'Target ID or readable ID such as ig-073',
				displayOptions: show('agentLoop', ['reserveAction']),
			},
			{
				displayName: 'Gesture',
				name: 'gesture',
				type: 'options',
				options: toOptions(GESTURES),
				default: 'like_post',
				displayOptions: show('agentLoop', ['reserveAction']),
			},
			{
				displayName: 'Additional Fields',
				name: 'reserveFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: show('agentLoop', ['reserveAction']),
				options: [
					{
						displayName: 'Criteria (JSON)',
						name: 'criteria',
						type: 'json',
						default: '{\n  "language": "fr"\n}',
						description:
							'Criteria you checked; for a comment or a reply, language (of the post) is required',
					},
					{
						displayName: 'Post Published At',
						name: 'post_published_at',
						type: 'dateTime',
						default: '',
						description: 'Publication date of the post, for the maximum post age',
					},
					{
						displayName: 'Reservation ID',
						name: 'reservation',
						type: 'string',
						default: '',
						description: 'Assisted mode: the pending reservation a person confirmed in the App',
					},
					{
						displayName: 'Text',
						name: 'text',
						type: 'string',
						typeOptions: { rows: 3 },
						default: '',
						description: 'Planned text of a comment or a reply',
					},
					{
						displayName: 'URL',
						name: 'url',
						type: 'string',
						default: '',
						description: 'URL of the post the gesture is about',
					},
				],
			},
			{
				displayName: 'Token',
				name: 'token',
				type: 'string',
				typeOptions: { password: true },
				required: true,
				default: '',
				description: 'Token returned by Reserve Gesture',
				displayOptions: show('agentLoop', ['recordAction']),
			},
			{
				displayName: 'Status',
				name: 'actionStatus',
				type: 'options',
				options: toOptions(['done', 'failed', 'failed_silent', 'skipped']),
				default: 'done',
				description:
					'Use failed_silent when the gesture looked done but is not visible (two in a day open the circuit breaker)',
				displayOptions: show('agentLoop', ['recordAction']),
			},
			{
				displayName: 'Additional Fields',
				name: 'recordFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: show('agentLoop', ['recordAction']),
				options: [
					{
						displayName: 'Evidence',
						name: 'evidence',
						type: 'string',
						default: '',
						description: 'What was observed, e.g. the button state after the click',
					},
					{
						displayName: 'Text',
						name: 'text',
						type: 'string',
						typeOptions: { rows: 3 },
						default: '',
						description: 'Text posted; defaults to the planned text',
					},
				],
			},
			{
				displayName: 'Status',
				name: 'jobStatus',
				type: 'options',
				options: toOptions(['done', 'failed', 'skipped']),
				default: 'done',
				displayOptions: show('agentLoop', ['finishJob']),
			},
			{
				displayName: 'Summary',
				name: 'summary',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
				description: 'Short factual summary of the job',
				displayOptions: show('agentLoop', ['finishJob']),
			},
			{
				displayName: 'Account',
				name: 'agentAccount',
				type: 'string',
				default: '',
				description:
					'Only this social account (ID; handle accepted for publications). Empty: every account.',
				displayOptions: show('agentLoop', ['getTasksDue', 'getPublicationsDue']),
			},
			{
				displayName: 'Variant ID',
				name: 'variant',
				type: 'string',
				required: true,
				default: '',
				description: 'Variant ID, from Get Publications Due',
				displayOptions: show('agentLoop', ['recordPublication']),
			},
			{
				displayName: 'Status',
				name: 'publicationStatus',
				type: 'options',
				options: toOptions(['failed', 'published', 'scheduled']),
				default: 'published',
				description:
					"Use scheduled for a post programmed on the network's own scheduler (approved variants only)",
				displayOptions: show('agentLoop', ['recordPublication']),
			},
			{
				displayName: 'Additional Fields',
				name: 'publicationFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: show('agentLoop', ['recordPublication']),
				options: [
					{
						displayName: 'Checklist (JSON)',
						name: 'checklist',
						type: 'json',
						default: '[\n  { "item": "", "done": true }\n]',
						description: "The account's after-publication checklist, each item done or not",
					},
					{
						displayName: 'Detail',
						name: 'detail',
						type: 'string',
						default: '',
						description: 'What went wrong, for status failed',
					},
					{
						displayName: 'Published At',
						name: 'published_at',
						type: 'dateTime',
						default: '',
						description: 'Real publication time; defaults to now',
					},
					{
						displayName: 'Scheduled At',
						name: 'scheduled_at',
						type: 'dateTime',
						default: '',
						description: 'Time programmed on the network, for status scheduled',
					},
					{
						displayName: 'URL',
						name: 'url',
						type: 'string',
						default: '',
						description: 'Public URL of the published post (required for status published)',
					},
				],
			},
			{
				displayName: 'Type',
				name: 'incidentType',
				type: 'options',
				options: toOptions(INCIDENT_TYPES),
				default: 'warning',
				description:
					'Captcha, login, account_locked and warning open the circuit breaker of the account',
				displayOptions: show('agentLoop', ['reportIncident']),
			},
			{
				displayName: 'Additional Fields',
				name: 'incidentFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: show('agentLoop', ['reportIncident']),
				options: [
					{
						displayName: 'Account',
						name: 'account',
						type: 'string',
						default: '',
						description: 'Social account ID or handle',
					},
					{
						displayName: 'Detail',
						name: 'detail',
						type: 'string',
						default: '',
						description: 'What was seen, factually',
					},
					{
						displayName: 'Job ID',
						name: 'job',
						type: 'string',
						default: '',
						description: 'Job ID, if it happened during a job',
					},
					{
						displayName: 'Scope',
						name: 'scope',
						type: 'options',
						options: toOptions(['account', 'runner']),
						default: 'account',
						description:
							"Runner: this instance's machine has a problem; account: the account has one",
					},
				],
			},
			{
				...idempotencyField('agentLoop', [
					'declareInstance',
					'finishJob',
					'recordAction',
					'recordPublication',
					'reportIncident',
					'reserveAction',
					'startJob',
				]),
			},

			// ----- Organisation -----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['organisation'] } },
				options: [
					{
						name: 'Get',
						value: 'get',
						description: 'The organisation of the key',
						action: 'Get the organisation',
					},
				],
				default: 'get',
			},

			// ----- Social Account -----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['socialAccount'] } },
				options: [
					{
						name: 'Get Many',
						value: 'getAll',
						description: 'The social accounts of the organisation',
						action: 'Get many social accounts',
					},
				],
				default: 'getAll',
			},
			...paging('socialAccount', 'getAll'),

			// ----- Post -----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['post'] } },
				options: [
					{
						name: 'Create',
						value: 'create',
						description: 'Submit a post with one variant per social account',
						action: 'Create a post',
					},
					{
						name: 'Get',
						value: 'get',
						description: 'A post with its variants, versions and memos',
						action: 'Get a post',
					},
					{
						name: 'Get Many',
						value: 'getAll',
						description: 'List posts, filtered on their variants',
						action: 'Get many posts',
					},
				],
				default: 'getAll',
			},
			{
				displayName: 'Post ID',
				name: 'postId',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('post', ['get']),
			},
			{
				displayName: 'Filters',
				name: 'postFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: show('post', ['getAll']),
				options: [
					{ displayName: 'Account ID', name: 'account', type: 'string', default: '' },
					{
						displayName: 'From',
						name: 'from',
						type: 'dateTime',
						default: '',
						description: 'Variants scheduled from this time',
					},
					{
						displayName: 'Network',
						name: 'network',
						type: 'options',
						options: toOptions(NETWORKS),
						default: 'instagram',
					},
					{
						displayName: 'Search',
						name: 'q',
						type: 'string',
						default: '',
						description: 'Text searched in title, slug and text',
					},
					{
						displayName: 'Status',
						name: 'status',
						type: 'multiOptions',
						options: toOptions(VARIANT_STATUSES),
						default: [],
						description: 'A post is returned if one of its variants has one of these statuses',
					},
					{
						displayName: 'To',
						name: 'to',
						type: 'dateTime',
						default: '',
						description: 'Variants scheduled before this time',
					},
				],
			},
			...paging('post', 'getAll'),
			{
				displayName: 'Title',
				name: 'title',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('post', ['create']),
			},
			{
				displayName: 'Variants (JSON)',
				name: 'variants',
				type: 'json',
				required: true,
				default:
					'[\n  {\n    "social_account_id": "",\n    "format": "text",\n    "text": "",\n    "scheduled_at": null\n  }\n]',
				description:
					'One variant per social account (1 to 20): social_account_id, format, text, first_comment, hashtags, media, scheduled_at',
				displayOptions: show('post', ['create']),
			},
			{
				displayName: 'Additional Fields',
				name: 'postFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: show('post', ['create']),
				options: [
					{ displayName: 'Entry URL', name: 'entry_url', type: 'string', default: '' },
					{
						displayName: 'Priority',
						name: 'priority',
						type: 'number',
						typeOptions: { minValue: 1, maxValue: 100 },
						default: 20,
					},
					{ displayName: 'Slug', name: 'slug', type: 'string', default: '' },
					{ displayName: 'Source URL', name: 'source_url', type: 'string', default: '' },
					{
						displayName: 'Type',
						name: 'type',
						type: 'options',
						options: toOptions(['feature', 'tender', 'welcome', 'topic', 'share', 'joker']),
						default: 'topic',
					},
				],
			},
			idempotencyField('post', 'create'),

			// ----- Task -----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['task'] } },
				options: [
					{
						name: 'Get Due',
						value: 'getDue',
						description: 'Task occurrences due now or late, from the last 2 days to the next 30',
						action: 'Get the task occurrences due',
					},
					{
						name: 'Get Many',
						value: 'getAll',
						description: 'List the AI tasks',
						action: 'Get many tasks',
					},
					{
						name: 'Get Occurrences',
						value: 'getOccurrences',
						description: 'Occurrences of the tasks over a period (up to 93 days)',
						action: 'Get task occurrences',
					},
				],
				default: 'getAll',
			},
			{
				displayName: 'Filters',
				name: 'taskFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: show('task', ['getAll']),
				options: [
					{ displayName: 'Account ID', name: 'account', type: 'string', default: '' },
					{
						displayName: 'Status',
						name: 'status',
						type: 'options',
						options: toOptions(['proposed', 'active', 'paused', 'done', 'cancelled']),
						default: 'active',
					},
					{
						displayName: 'Type',
						name: 'type',
						type: 'options',
						options: toOptions(TASK_TYPES),
						default: 'engagement',
					},
				],
			},
			...paging('task', 'getAll'),
			{
				displayName: 'Account ID',
				name: 'dueAccount',
				type: 'string',
				default: '',
				description: 'Only the tasks of this social account. Empty: every task.',
				displayOptions: show('task', ['getDue']),
			},
			{
				displayName: 'From',
				name: 'from',
				type: 'dateTime',
				required: true,
				default: '',
				displayOptions: show('task', ['getOccurrences']),
			},
			{
				displayName: 'To',
				name: 'to',
				type: 'dateTime',
				required: true,
				default: '',
				displayOptions: show('task', ['getOccurrences']),
			},

			// ----- Journal -----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['journal'] } },
				options: [
					{
						name: 'Get Gestures',
						value: 'getActions',
						description: 'Gestures recorded in the journal',
						action: 'Get gestures from the journal',
					},
					{
						name: 'Get Jobs',
						value: 'getJobs',
						description: 'Jobs run by the AI instances',
						action: 'Get jobs from the journal',
					},
				],
				default: 'getActions',
			},
			{
				displayName: 'Filters',
				name: 'journalFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { resource: ['journal'] } },
				options: [
					{ displayName: 'Account ID', name: 'account', type: 'string', default: '' },
					{ displayName: 'From', name: 'from', type: 'dateTime', default: '' },
					{ displayName: 'Status', name: 'status', type: 'string', default: '' },
					{ displayName: 'To', name: 'to', type: 'dateTime', default: '' },
				],
			},
			...paging('journal', 'getActions'),
			...paging('journal', 'getJobs'),
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];
		let orgId: string | undefined;
		const org = async () => (orgId ??= await organisationId(this));

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const result = await run(this, resource, operation, i, org);
				const rows = Array.isArray(result) ? result : [result];
				for (const json of rows) out.push({ json, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					out.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				// Une NodeOperationError est rendue telle quelle ; une NodeApiError garde son message et sa description.
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}
		return [out];
	}
}

/** Retire les champs vides d'une collection n8n. */
function clean(fields: IDataObject): IDataObject {
	const out: IDataObject = {};
	for (const [k, v] of Object.entries(fields)) {
		if (v === '' || v === null || v === undefined) continue;
		if (Array.isArray(v) && v.length === 0) continue;
		out[k] = v;
	}
	return out;
}

async function list(
	ctx: IExecuteFunctions,
	i: number,
	path: string,
	property: string,
	qs: IDataObject,
): Promise<IDataObject[]> {
	const returnAll = ctx.getNodeParameter('returnAll', i) as boolean;
	const max = returnAll ? Number.POSITIVE_INFINITY : (ctx.getNodeParameter('limit', i) as number);
	return await kom360RequestAll(ctx, path, property, qs, max);
}

async function run(
	ctx: IExecuteFunctions,
	resource: string,
	operation: string,
	i: number,
	org: () => Promise<string>,
): Promise<IDataObject | IDataObject[]> {
	const param = <T>(name: string, fallback?: T) => ctx.getNodeParameter(name, i, fallback) as T;

	if (resource === 'organisation' && operation === 'get') {
		const res = await kom360Request(ctx, 'GET', '/v1/organisations');
		return ((res.organisations as IDataObject[] | undefined) ?? [])[0] ?? {};
	}

	if (resource === 'agentLoop') {
		const json = (name: string, label: string) => {
			const fields = param<IDataObject>(name, {});
			for (const key of ['criteria', 'checklist']) {
				if (key in fields) fields[key] = parseJsonParameter(ctx, fields[key], label, i);
			}
			for (const key of ['post_published_at', 'published_at', 'scheduled_at']) {
				if (typeof fields[key] === 'string' && fields[key])
					fields[key] = toIso(fields[key] as string);
			}
			return fields;
		};
		const params: Record<AgentOperation, () => IDataObject> = {
			getGuide: () => ({ lang: param<string>('lang', '') }),
			declareInstance: () => ({
				vendor: param<string>('vendor'),
				agent: param<string[]>('agent', []),
				hosting: param<string>('hosting'),
				machine: param<string>('machine', ''),
			}),
			getStatus: () => ({}),
			getTasksDue: () => ({ account: param<string>('agentAccount', '') }),
			startJob: () => {
				const taskId = param<string>('taskId', '');
				return {
					task_id: taskId,
					type: taskId ? '' : param<string>('activityType'),
					account: taskId ? '' : param<string>('jobAccount', ''),
					open_sessions: param<string[]>('openSessions', []),
				};
			},
			getBrief: () => ({ job: param<string>('job') }),
			reserveAction: () => ({
				job: param<string>('job'),
				target: param<string>('target'),
				gesture: param<string>('gesture'),
				...json('reserveFields', 'Criteria'),
			}),
			recordAction: () => ({
				token: param<string>('token'),
				status: param<string>('actionStatus'),
				...param<IDataObject>('recordFields', {}),
			}),
			finishJob: () => ({
				job: param<string>('job'),
				status: param<string>('jobStatus'),
				summary: param<string>('summary', ''),
			}),
			getPublicationsDue: () => ({ account: param<string>('agentAccount', '') }),
			recordPublication: () => ({
				variant: param<string>('variant'),
				status: param<string>('publicationStatus'),
				...json('publicationFields', 'Checklist'),
			}),
			reportIncident: () => ({
				type: param<string>('incidentType'),
				...param<IDataObject>('incidentFields', {}),
			}),
		};
		const build = params[operation as AgentOperation];
		if (build) {
			let call;
			try {
				call = agentCall(operation as AgentOperation, build());
			} catch (error) {
				throw new NodeOperationError(ctx.getNode(), (error as Error).message, { itemIndex: i });
			}
			// Un refus motivé arrive en 200 ({ refused: true, code, message }) : rendu tel quel.
			return await kom360Request(ctx, call.method, call.path, {
				qs: call.qs,
				body: call.body,
				...(call.method === 'GET'
					? {}
					: {
							idempotencyKey: param<string>('idempotencyKey', '') || defaultIdempotencyKey(ctx, i),
						}),
			});
		}
	}

	if (resource === 'post') {
		switch (operation) {
			case 'getAll': {
				const filters = clean(param<IDataObject>('postFilters', {}));
				if (Array.isArray(filters.status)) filters.status = filters.status.join(',');
				for (const k of ['from', 'to'])
					if (typeof filters[k] === 'string') filters[k] = toIso(filters[k] as string);
				return await list(ctx, i, `/v1/organisations/${await org()}/posts`, 'posts', filters);
			}
			case 'get':
				return await kom360Request(
					ctx,
					'GET',
					`/v1/organisations/${await org()}/posts/${encodeURIComponent(param<string>('postId'))}`,
				);
			case 'create': {
				const variants = parseJsonParameter(ctx, param('variants'), 'Variants', i);
				if (!Array.isArray(variants)) {
					throw new NodeOperationError(ctx.getNode(), 'Variants must be a JSON array', {
						itemIndex: i,
					});
				}
				return await kom360Request(ctx, 'POST', `/v1/organisations/${await org()}/posts`, {
					body: {
						title: param<string>('title'),
						...clean(param<IDataObject>('postFields', {})),
						variants,
					},
					idempotencyKey: param<string>('idempotencyKey', '') || defaultIdempotencyKey(ctx, i),
				});
			}
		}
	}

	if (resource === 'task') {
		const base = `/v1/organisations/${await org()}/tasks`;
		if (operation === 'getAll')
			return await list(ctx, i, base, 'tasks', clean(param<IDataObject>('taskFilters', {})));
		if (operation === 'getDue')
			return await dueOccurrences(ctx, await org(), param<string>('dueAccount', ''));
		if (operation === 'getOccurrences') {
			return await kom360Request(ctx, 'GET', `${base}/occurrences`, {
				qs: { from: toIso(param<string>('from')), to: toIso(param<string>('to')) },
			});
		}
	}

	if (resource === 'socialAccount' && operation === 'getAll') {
		return await list(
			ctx,
			i,
			`/v1/organisations/${await org()}/social-accounts`,
			'social_accounts',
			{},
		);
	}

	if (resource === 'journal') {
		const filters = clean(param<IDataObject>('journalFilters', {}));
		for (const k of ['from', 'to'])
			if (typeof filters[k] === 'string') filters[k] = toIso(filters[k] as string);
		const path = operation === 'getJobs' ? 'jobs' : 'actions';
		return await list(ctx, i, `/v1/organisations/${await org()}/${path}`, path, filters);
	}

	throw new NodeOperationError(ctx.getNode(), `Unknown operation ${resource}/${operation}`, {
		itemIndex: i,
	});
}

/** n8n rend parfois une date sans fuseau : l'API veut de l'ISO 8601. */
function toIso(value: string): string {
	const d = new Date(value);
	return Number.isNaN(d.getTime()) ? value : d.toISOString();
}
