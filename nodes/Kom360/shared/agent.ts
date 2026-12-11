import type { IDataObject, IHttpRequestMethods } from 'n8n-workflow';

/**
 * La boucle de l'agent par le REST de Kom360 (`/v1/agent`, docs/API.md § 12 bis
 * de kom360-api) : une route par outil MCP, sans client MCP (règle du linter
 * n8n `no-mcp-protocol-client`). Code PUR, testé seul (test/agent.test.js).
 *
 * Un refus motivé (quota, hors plage, attente d'une personne) arrive en HTTP 200
 * `{ granted: false, refused: true, code, message, ... }` : le nœud le rend tel
 * quel, le flux branche sur `refused`. Une faute d'appel est une erreur HTTP.
 */
export type AgentCall = {
	method: IHttpRequestMethods;
	path: string;
	qs?: IDataObject;
	body?: IDataObject;
};

export const AGENT_OPERATIONS = [
	'declareInstance',
	'finishJob',
	'getBrief',
	'getGuide',
	'getPublicationsDue',
	'getStatus',
	'getTasksDue',
	'recordAction',
	'recordPublication',
	'reportIncident',
	'reserveAction',
	'startJob',
] as const;
export type AgentOperation = (typeof AGENT_OPERATIONS)[number];

/** Retire les valeurs vides (champ n8n laissé vide). */
export function compact(fields: IDataObject): IDataObject {
	const out: IDataObject = {};
	for (const [k, v] of Object.entries(fields)) {
		if (v === '' || v === null || v === undefined) continue;
		if (Array.isArray(v) && v.length === 0) continue;
		out[k] = v;
	}
	return out;
}

/** Un identifiant de chemin, obligatoire, encodé. */
function segment(value: unknown, name: string): string {
	const s = String(value ?? '').trim();
	if (!s) throw new Error(`${name} is required`);
	return encodeURIComponent(s);
}

/** La requête REST d'une opération de la boucle, depuis ses paramètres (noms de l'API). */
export function agentCall(operation: AgentOperation, p: IDataObject): AgentCall {
	const A = '/v1/agent';
	switch (operation) {
		case 'getGuide':
			return { method: 'GET', path: `${A}/onboarding`, qs: compact({ lang: p.lang }) };
		case 'declareInstance':
			return {
				method: 'PUT',
				path: `${A}/instance`,
				body: compact({ vendor: p.vendor, agent: p.agent, hosting: p.hosting, machine: p.machine }),
			};
		case 'getStatus':
			return { method: 'GET', path: `${A}/status` };
		case 'getTasksDue':
			return { method: 'GET', path: `${A}/tasks-due`, qs: compact({ account: p.account }) };
		case 'startJob':
			return {
				method: 'POST',
				path: `${A}/jobs`,
				body: compact({
					task_id: p.task_id,
					type: p.type,
					account: p.account,
					open_sessions: p.open_sessions,
				}),
			};
		case 'getBrief':
			return { method: 'GET', path: `${A}/jobs/${segment(p.job, 'Job ID')}/brief` };
		case 'reserveAction':
			return {
				method: 'POST',
				path: `${A}/jobs/${segment(p.job, 'Job ID')}/reservations`,
				body: compact({
					target: p.target,
					gesture: p.gesture,
					url: p.url,
					post_published_at: p.post_published_at,
					text: p.text,
					criteria: p.criteria,
					reservation: p.reservation,
				}),
			};
		case 'recordAction':
			return {
				method: 'POST',
				path: `${A}/actions`,
				body: compact({ token: p.token, status: p.status, evidence: p.evidence, text: p.text }),
			};
		case 'finishJob':
			return {
				method: 'POST',
				path: `${A}/jobs/${segment(p.job, 'Job ID')}/finish`,
				body: compact({ status: p.status, summary: p.summary }),
			};
		case 'getPublicationsDue':
			return { method: 'GET', path: `${A}/publications-due`, qs: compact({ account: p.account }) };
		case 'recordPublication':
			return {
				method: 'POST',
				path: `${A}/variants/${segment(p.variant, 'Variant ID')}/publication`,
				body: compact({
					status: p.status,
					url: p.url,
					published_at: p.published_at,
					scheduled_at: p.scheduled_at,
					detail: p.detail,
					checklist: p.checklist,
				}),
			};
		case 'reportIncident':
			return {
				method: 'POST',
				path: `${A}/incidents`,
				body: compact({
					type: p.type,
					scope: p.scope,
					detail: p.detail,
					account: p.account,
					job: p.job,
				}),
			};
	}
}

/**
 * Les publications dues (`get_publications_due`) en éléments du déclencheur,
 * une fois chacune : clé = variante + heure prévue (reprogrammée : émise à nouveau).
 */
export function publicationsDueCandidates(
	res: IDataObject,
): Array<{ key: string; json: IDataObject }> {
	const due = (res.due as IDataObject[] | undefined) ?? [];
	return due.map((item) => ({ key: `${item.variant_id}@${item.scheduled_at}`, json: item }));
}
