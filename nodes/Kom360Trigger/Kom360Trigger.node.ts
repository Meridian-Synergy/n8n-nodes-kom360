import type {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';
import { dueOccurrences, kom360RequestAll, organisationId } from '../Kom360/shared/transport';
import { selectNew, type SeenMap } from './dedupe';

export class Kom360Trigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Kom360 Trigger',
		name: 'kom360Trigger',
		icon: { light: 'file:../../icons/kom360.svg', dark: 'file:../../icons/kom360.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["event"]}}',
		description: 'Starts the workflow when Kom360 has a new task due or a newly approved post',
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
						description: 'A task occurrence becomes due (key right "read")',
					},
					{
						name: 'Post Approved',
						value: 'postApproved',
						description: 'A post variant is approved and waits to be published (key right "read")',
					},
				],
				default: 'taskDue',
			},
			{
				displayName: 'Account',
				name: 'account',
				type: 'string',
				default: '',
				description: 'Social account ID. Empty: every account.',
			},
		],
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const event = this.getNodeParameter('event') as string;
		const account = (this.getNodeParameter('account', '') as string).trim();
		let candidates: Array<{ key: string; json: IDataObject }> = [];

		const org = await organisationId(this);

		if (event === 'taskDue') {
			candidates = (await dueOccurrences(this, org, account)).map((o) => ({
				key: `${o.task_id}@${o.due_at}`,
				json: o,
			}));
		} else {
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
