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
		description: 'Read the tasks due, the posts and the journal, and submit posts in Kom360',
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
					{ name: 'Journal', value: 'journal' },
					{ name: 'Organisation', value: 'organisation' },
					{ name: 'Post', value: 'post' },
					{ name: 'Social Account', value: 'socialAccount' },
					{ name: 'Task', value: 'task' },
				],
				default: 'task',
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
