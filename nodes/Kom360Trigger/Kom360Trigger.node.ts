import type {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';
import { kom360RequestAll, mcpCall, organisationId } from '../Kom360/shared/transport';
import { selectNew, type SeenMap } from './dedupe';

export class Kom360Trigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Kom360 Trigger',
		name: 'kom360Trigger',
		icon: { light: 'file:../../icons/kom360.svg', dark: 'file:../../icons/kom360.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["event"]}}',
		description: 'Starts the workflow when Kom360 has a new task due or a post to publish',
		defaults: { name: 'Kom360 Trigger' },
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'kom360Api', required: true }],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				options: [
					{
						name: 'New Task Due',
						value: 'taskDue',
						description:
							'A task occurrence becomes due for this instance (get_tasks_due, key right "gestures")',
					},
					{
						name: 'Post Approved',
						value: 'postApproved',
						description:
							'A post variant is approved and waits to be published (REST, key right "read")',
					},
					{
						name: 'Publication Due',
						value: 'publicationDue',
						description:
							'A variant is due for publication now (get_publications_due, key right "posts")',
					},
				],
				default: 'taskDue',
			},
			{
				displayName: 'Account',
				name: 'account',
				type: 'string',
				default: '',
				description: 'Social account ID (or handle, except for Post Approved). Empty: every account.',
			},
		],
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const event = this.getNodeParameter('event') as string;
		const account = (this.getNodeParameter('account', '') as string).trim();
		const args: IDataObject = account ? { account } : {};
		let candidates: Array<{ key: string; json: IDataObject }> = [];

		if (event === 'taskDue') {
			const res = await mcpCall(this, 'get_tasks_due', args);
			candidates = ((res.due as IDataObject[] | undefined) ?? []).map((d) => {
				const task = d.task as IDataObject;
				const occurrence = d.occurrence as IDataObject;
				return { key: `${task.id}@${occurrence.due_at}`, json: d };
			});
		} else if (event === 'publicationDue') {
			const res = await mcpCall(this, 'get_publications_due', args);
			candidates = ((res.due as IDataObject[] | undefined) ?? []).map((d) => ({
				key: `${d.variant_id}@v${d.version}@${d.scheduled_at}`,
				json: d,
			}));
		} else {
			const org = await organisationId(this);
			const posts = await kom360RequestAll(this, `/v1/organisations/${org}/posts`, 'posts', {
				status: 'approved',
				...(account ? { account } : {}),
			});
			for (const post of posts) {
				const { variants, ...rest } = post;
				for (const v of (variants as IDataObject[] | undefined) ?? []) {
					if (v.status !== 'approved') continue;
					if (account && v.social_account_id !== account) continue;
					candidates.push({ key: `${v.id}@${v.approved_at}`, json: { post: rest, variant: v } });
				}
			}
		}

		const isManual = this.getMode() === 'manual';
		const staticData = this.getWorkflowStaticData('node') as { seen?: SeenMap };
		const { fresh, seen } = selectNew(candidates, staticData.seen ?? {}, Date.now());
		// Un essai à la main montre ce qui est là, sans rien marquer comme vu.
		const emitted = isManual ? candidates : fresh;
		if (!isManual) staticData.seen = seen;
		if (emitted.length === 0) return null;
		return [emitted.map((c) => ({ json: c.json }))];
	}
}
