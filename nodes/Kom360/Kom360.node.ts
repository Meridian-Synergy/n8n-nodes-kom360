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
	kom360RequestAll,
	mcpCall,
	organisationId,
	parseJsonParameter,
} from './shared/transport';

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
const GESTURES = [
	'follow',
	'like_post',
	'like_comment',
	'comment',
	'reply',
	'share',
	'publish',
	'dm_reply',
];
const ACTIVITY_TYPES = ['engagement', 'scouting', 'replies', 'publish', 'audit', 'fast_watch'];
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
			displayOptions: { show: { resource: [resource], operation: [operation], returnAll: [false] } },
		},
	];
}

const idempotencyField = (resource: string, operation: string): INodeProperties => ({
	displayName: 'Idempotency Key',
	name: 'idempotencyKey',
	type: 'string',
	default: '',
	description:
		'Unique value per gesture, required by Kom360 on every write. Leave empty to use one derived from the execution, the node and the item (a retry of the same execution replays the same answer).',
	displayOptions: show(resource, [operation]),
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
			'Read the tasks due and the brief, reserve and record gestures, submit posts and record publications in Kom360',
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
					{ name: 'Agent Job', value: 'agent', description: 'The agent loop, through the Kom360 MCP server' },
					{ name: 'Journal', value: 'journal' },
					{ name: 'Organisation', value: 'organisation' },
					{ name: 'Post', value: 'post' },
					{ name: 'Task', value: 'task' },
				],
				default: 'agent',
			},

			// ----- Agent Job (MCP) -----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['agent'] } },
				options: [
					{ name: 'Finish Job', value: 'finishJob', description: 'Close a job (finish_job)', action: 'Finish a job' },
					{ name: 'Get Brief', value: 'getBrief', description: 'Rules, remaining caps, targets and posts of a job (get_brief)', action: 'Get the brief of a job' },
					{ name: 'Get Status', value: 'getStatus', description: 'Organisation, instance, key rights, accounts (get_status)', action: 'Get the status' },
					{ name: 'Get Tasks Due', value: 'getTasksDue', description: 'What Kom360 asks for now (get_tasks_due)', action: 'Get the tasks due' },
					{ name: 'Record Gesture', value: 'recordAction', description: 'Record the outcome of a reserved gesture in the journal (record_action)', action: 'Record a gesture in the journal' },
					{ name: 'Reserve Gesture', value: 'reserveAction', description: 'Ask permission for one gesture (reserve_action)', action: 'Reserve a gesture' },
					{ name: 'Start Job', value: 'startJob', description: 'Open the job of a task or of a time window (start_job)', action: 'Start a job' },
				],
				default: 'getTasksDue',
			},
			{
				displayName: 'Account',
				name: 'account',
				type: 'string',
				default: '',
				description: 'Social account ID or handle. Empty: every account.',
				displayOptions: show('agent', ['getTasksDue']),
			},
			{
				displayName: 'Task ID',
				name: 'taskId',
				type: 'string',
				default: '',
				description: 'Task to run, from Get Tasks Due. Empty: give an activity type and an account.',
				displayOptions: show('agent', ['startJob']),
			},
			{
				displayName: 'Activity Type',
				name: 'activityType',
				type: 'options',
				options: [{ name: '(From the Task)', value: '' }, ...toOptions(ACTIVITY_TYPES)],
				default: '',
				displayOptions: show('agent', ['startJob']),
			},
			{
				displayName: 'Account',
				name: 'jobAccount',
				type: 'string',
				default: '',
				description: 'Social account ID or handle, required without a task',
				displayOptions: show('agent', ['startJob']),
			},
			{
				displayName: 'Open Sessions',
				name: 'openSessions',
				type: 'multiOptions',
				options: toOptions(NETWORKS),
				default: [],
				description:
					'Networks with a session really open in the browser this workflow drives. An account task needs its network.',
				displayOptions: show('agent', ['startJob']),
			},
			{
				displayName: 'Job ID',
				name: 'job',
				type: 'string',
				required: true,
				default: '',
				description: 'Job ID returned by Start Job',
				displayOptions: show('agent', ['getBrief', 'reserveAction', 'finishJob']),
			},
			{
				displayName: 'Target',
				name: 'target',
				type: 'string',
				required: true,
				default: '',
				description: 'Target ID, readable ID such as ig-073, or handle shown on the network',
				displayOptions: show('agent', ['reserveAction']),
			},
			{
				displayName: 'Gesture',
				name: 'gesture',
				type: 'options',
				required: true,
				options: toOptions(GESTURES),
				default: 'like_post',
				displayOptions: show('agent', ['reserveAction']),
			},
			{
				displayName: 'Additional Fields',
				name: 'reserveFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: show('agent', ['reserveAction']),
				options: [
					{
						displayName: 'Criteria (JSON)',
						name: 'criteria',
						type: 'json',
						default: '{}',
						description:
							'Criteria you checked, for example {"language": "fr"} (required for a comment or a reply)',
					},
					{ displayName: 'Post Published At', name: 'post_published_at', type: 'dateTime', default: '' },
					{ displayName: 'Reservation ID', name: 'reservation', type: 'string', default: '', description: 'Assisted mode: the reservation a person confirmed in the App' },
					{ displayName: 'Text', name: 'text', type: 'string', typeOptions: { rows: 3 }, default: '', description: 'Planned text of a comment or a reply' },
					{ displayName: 'URL', name: 'url', type: 'string', default: '', description: 'URL of the post the gesture is about' },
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
				displayOptions: show('agent', ['recordAction']),
			},
			{
				displayName: 'Status',
				name: 'actionStatus',
				type: 'options',
				options: toOptions(['done', 'skipped', 'failed', 'failed_silent']),
				default: 'done',
				displayOptions: show('agent', ['recordAction']),
			},
			{
				displayName: 'Additional Fields',
				name: 'recordFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: show('agent', ['recordAction']),
				options: [
					{ displayName: 'Evidence', name: 'evidence', type: 'string', default: '', description: 'What was observed, for example the button state after the click' },
					{ displayName: 'Text', name: 'text', type: 'string', typeOptions: { rows: 3 }, default: '', description: 'Text posted, for a comment or a reply' },
				],
			},
			{
				displayName: 'Status',
				name: 'jobStatus',
				type: 'options',
				options: toOptions(['done', 'skipped', 'failed']),
				default: 'done',
				displayOptions: show('agent', ['finishJob']),
			},
			{
				displayName: 'Summary',
				name: 'summary',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
				displayOptions: show('agent', ['finishJob']),
			},

			// ----- Organisation -----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['organisation'] } },
				options: [{ name: 'Get', value: 'get', description: 'The organisation of the key', action: 'Get the organisation' }],
				default: 'get',
			},

			// ----- Post -----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['post'] } },
				options: [
					{ name: 'Create', value: 'create', description: 'Submit a post with one variant per social account', action: 'Create a post' },
					{ name: 'Get', value: 'get', description: 'A post with its variants, versions and memos', action: 'Get a post' },
					{ name: 'Get Many', value: 'getAll', description: 'List posts, filtered on their variants', action: 'Get many posts' },
					{ name: 'Get Publications Due', value: 'getPublicationsDue', description: 'Variants to publish now (get_publications_due)', action: 'Get the publications due' },
					{ name: 'Record Publication', value: 'recordPublication', description: 'Mark a variant published, failed or scheduled (record_publication)', action: 'Record a publication' },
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
					{ displayName: 'From', name: 'from', type: 'dateTime', default: '', description: 'Variants scheduled from this time' },
					{ displayName: 'Network', name: 'network', type: 'options', options: toOptions(NETWORKS), default: 'instagram' },
					{ displayName: 'Search', name: 'q', type: 'string', default: '', description: 'Text searched in title, slug and text' },
					{ displayName: 'Status', name: 'status', type: 'multiOptions', options: toOptions(VARIANT_STATUSES), default: [], description: 'A post is returned if one of its variants has one of these statuses' },
					{ displayName: 'To', name: 'to', type: 'dateTime', default: '', description: 'Variants scheduled before this time' },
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
					{ displayName: 'Priority', name: 'priority', type: 'number', typeOptions: { minValue: 1, maxValue: 100 }, default: 20 },
					{ displayName: 'Slug', name: 'slug', type: 'string', default: '' },
					{ displayName: 'Source URL', name: 'source_url', type: 'string', default: '' },
					{ displayName: 'Type', name: 'type', type: 'options', options: toOptions(['feature', 'tender', 'welcome', 'topic', 'share', 'joker']), default: 'topic' },
				],
			},
			idempotencyField('post', 'create'),
			{
				displayName: 'Account',
				name: 'dueAccount',
				type: 'string',
				default: '',
				description: 'Social account ID or handle. Empty: every account.',
				displayOptions: show('post', ['getPublicationsDue']),
			},
			{
				displayName: 'Variant ID',
				name: 'variant',
				type: 'string',
				required: true,
				default: '',
				displayOptions: show('post', ['recordPublication']),
			},
			{
				displayName: 'Status',
				name: 'publicationStatus',
				type: 'options',
				options: toOptions(['published', 'failed', 'scheduled']),
				default: 'published',
				displayOptions: show('post', ['recordPublication']),
			},
			{
				displayName: 'Public URL',
				name: 'publicationUrl',
				type: 'string',
				default: '',
				description: 'Required when the status is published',
				displayOptions: show('post', ['recordPublication']),
			},
			{
				displayName: 'Additional Fields',
				name: 'publicationFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: show('post', ['recordPublication']),
				options: [
					{ displayName: 'Detail', name: 'detail', type: 'string', default: '', description: 'What went wrong, for the status failed' },
					{ displayName: 'Published At', name: 'published_at', type: 'dateTime', default: '' },
					{ displayName: 'Scheduled At', name: 'scheduled_at', type: 'dateTime', default: '', description: 'Time programmed on the network, for the status scheduled' },
				],
			},

			// ----- Task -----
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['task'] } },
				options: [
					{ name: 'Get Many', value: 'getAll', description: 'List the AI tasks', action: 'Get many tasks' },
					{ name: 'Get Occurrences', value: 'getOccurrences', description: 'Occurrences of the tasks over a period (up to 93 days)', action: 'Get task occurrences' },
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
					{ displayName: 'Status', name: 'status', type: 'options', options: toOptions(['proposed', 'active', 'paused', 'done', 'cancelled']), default: 'active' },
					{ displayName: 'Type', name: 'type', type: 'options', options: toOptions(TASK_TYPES), default: 'engagement' },
				],
			},
			...paging('task', 'getAll'),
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
					{ name: 'Get Gestures', value: 'getActions', description: 'Gestures recorded in the journal', action: 'Get gestures from the journal' },
					{ name: 'Get Jobs', value: 'getJobs', description: 'Jobs run by the AI instances', action: 'Get jobs from the journal' },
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

	if (resource === 'agent') {
		switch (operation) {
			case 'getStatus':
				return await mcpCall(ctx, 'get_status');
			case 'getTasksDue':
				return await mcpCall(ctx, 'get_tasks_due', clean({ account: param<string>('account', '') }));
			case 'startJob':
				return await mcpCall(
					ctx,
					'start_job',
					clean({
						task_id: param<string>('taskId', ''),
						type: param<string>('activityType', ''),
						account: param<string>('jobAccount', ''),
						open_sessions: param<string[]>('openSessions', []),
					}),
				);
			case 'getBrief':
				return await mcpCall(ctx, 'get_brief', { job: param<string>('job') });
			case 'reserveAction': {
				const fields = clean(param<IDataObject>('reserveFields', {}));
				if (fields.criteria !== undefined) {
					fields.criteria = parseJsonParameter(ctx, fields.criteria, 'Criteria', i) as IDataObject;
					if (Object.keys(fields.criteria).length === 0) delete fields.criteria;
				}
				return await mcpCall(ctx, 'reserve_action', {
					job: param<string>('job'),
					target: param<string>('target'),
					gesture: param<string>('gesture'),
					...fields,
				});
			}
			case 'recordAction':
				return await mcpCall(ctx, 'record_action', {
					token: param<string>('token'),
					status: param<string>('actionStatus'),
					...clean(param<IDataObject>('recordFields', {})),
				});
			case 'finishJob':
				return await mcpCall(
					ctx,
					'finish_job',
					clean({ job: param<string>('job'), status: param<string>('jobStatus'), summary: param<string>('summary', '') }),
				);
		}
	}

	if (resource === 'organisation' && operation === 'get') {
		const res = await kom360Request(ctx, 'GET', '/v1/organisations');
		return ((res.organisations as IDataObject[] | undefined) ?? [])[0] ?? {};
	}

	if (resource === 'post') {
		switch (operation) {
			case 'getAll': {
				const filters = clean(param<IDataObject>('postFilters', {}));
				if (Array.isArray(filters.status)) filters.status = filters.status.join(',');
				for (const k of ['from', 'to']) if (typeof filters[k] === 'string') filters[k] = toIso(filters[k] as string);
				return await list(ctx, i, `/v1/organisations/${await org()}/posts`, 'posts', filters);
			}
			case 'get':
				return await kom360Request(ctx, 'GET', `/v1/organisations/${await org()}/posts/${encodeURIComponent(param<string>('postId'))}`);
			case 'create': {
				const variants = parseJsonParameter(ctx, param('variants'), 'Variants', i);
				if (!Array.isArray(variants)) {
					throw new NodeOperationError(ctx.getNode(), 'Variants must be a JSON array', { itemIndex: i });
				}
				return await kom360Request(ctx, 'POST', `/v1/organisations/${await org()}/posts`, {
					body: { title: param<string>('title'), ...clean(param<IDataObject>('postFields', {})), variants },
					idempotencyKey: param<string>('idempotencyKey', '') || defaultIdempotencyKey(ctx, i),
				});
			}
			case 'getPublicationsDue':
				return await mcpCall(ctx, 'get_publications_due', clean({ account: param<string>('dueAccount', '') }));
			case 'recordPublication':
				return await mcpCall(ctx, 'record_publication', {
					variant: param<string>('variant'),
					status: param<string>('publicationStatus'),
					...clean({ url: param<string>('publicationUrl', '') }),
					...clean(param<IDataObject>('publicationFields', {})),
				});
		}
	}

	if (resource === 'task') {
		const base = `/v1/organisations/${await org()}/tasks`;
		if (operation === 'getAll') return await list(ctx, i, base, 'tasks', clean(param<IDataObject>('taskFilters', {})));
		if (operation === 'getOccurrences') {
			return await kom360Request(ctx, 'GET', `${base}/occurrences`, {
				qs: { from: toIso(param<string>('from')), to: toIso(param<string>('to')) },
			});
		}
	}

	if (resource === 'journal') {
		const filters = clean(param<IDataObject>('journalFilters', {}));
		for (const k of ['from', 'to']) if (typeof filters[k] === 'string') filters[k] = toIso(filters[k] as string);
		const path = operation === 'getJobs' ? 'jobs' : 'actions';
		return await list(ctx, i, `/v1/organisations/${await org()}/${path}`, path, filters);
	}

	throw new NodeOperationError(ctx.getNode(), `Unknown operation ${resource}/${operation}`, { itemIndex: i });
}

/** n8n rend parfois une date sans fuseau : l'API veut de l'ISO 8601. */
function toIso(value: string): string {
	const d = new Date(value);
	return Number.isNaN(d.getTime()) ? value : d.toISOString();
}
