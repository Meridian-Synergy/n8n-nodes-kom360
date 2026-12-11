import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IPollFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

export type Kom360Context = IExecuteFunctions | IPollFunctions | ILoadOptionsFunctions;

const CREDENTIAL = 'kom360Api';

/** Plafond de `limit` de l'API (docs/API.md § 1). */
export const MAX_PAGE = 500;

type FullResponse = { statusCode: number; body: unknown; headers?: IDataObject };
type ApiErrorBody = { error?: { code?: string; message?: string; details?: unknown } };

async function baseUrl(ctx: Kom360Context): Promise<string> {
	const credentials = await ctx.getCredentials(CREDENTIAL);
	return String(credentials.baseUrl ?? 'https://api.kom360.com').replace(/\/+$/, '');
}

/** Une erreur `{ error: { code, message } }` de Kom360, lisible dans n8n. */
export function toApiError(ctx: Kom360Context, statusCode: number, body: unknown): NodeApiError {
	const err = (body as ApiErrorBody)?.error;
	const code = err?.code ?? `http_${statusCode}`;
	const message = err?.message ?? `Kom360 answered HTTP ${statusCode}`;
	return new NodeApiError(ctx.getNode(), (body ?? {}) as JsonObject, {
		httpCode: String(statusCode),
		message: `${code}: ${message}`,
		description: err?.details ? JSON.stringify(err.details) : undefined,
	});
}

export interface RequestOptions {
	qs?: IDataObject;
	body?: IDataObject;
	/** Exigé par l'API sur toute écriture `/v1` (POST, PUT, PATCH, DELETE). */
	idempotencyKey?: string;
}

/** Appel REST `/v1` avec la clé d'instance. */
export async function kom360Request(
	ctx: Kom360Context,
	method: IHttpRequestMethods,
	path: string,
	options: RequestOptions = {},
): Promise<IDataObject> {
	const headers: IDataObject = { Accept: 'application/json' };
	if (method !== 'GET') {
		if (!options.idempotencyKey) {
			throw new NodeOperationError(ctx.getNode(), 'Idempotency-Key is required for a write');
		}
		headers['Idempotency-Key'] = options.idempotencyKey;
	}
	const request: IHttpRequestOptions = {
		method,
		url: `${await baseUrl(ctx)}${path}`,
		qs: options.qs,
		body: options.body,
		headers,
		json: true,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
	};
	const res = (await ctx.helpers.httpRequestWithAuthentication.call(
		ctx,
		CREDENTIAL,
		request,
	)) as FullResponse;
	if (res.statusCode >= 400) throw toApiError(ctx, res.statusCode, res.body);
	return (res.body ?? {}) as IDataObject;
}

/** Toutes les pages d'une liste `{ <property>: [...], total, limit, offset }`. */
export async function kom360RequestAll(
	ctx: Kom360Context,
	path: string,
	property: string,
	qs: IDataObject = {},
	max = Number.POSITIVE_INFINITY,
): Promise<IDataObject[]> {
	const out: IDataObject[] = [];
	let offset = 0;
	for (;;) {
		const limit = Math.min(MAX_PAGE, max - out.length);
		if (limit <= 0) break;
		const page = await kom360Request(ctx, 'GET', path, { qs: { ...qs, limit, offset } });
		const rows = (page[property] as IDataObject[] | undefined) ?? [];
		out.push(...rows);
		offset += rows.length;
		const total = typeof page.total === 'number' ? page.total : out.length;
		if (rows.length === 0 || offset >= total) break;
	}
	return out;
}

/** L'organisation de la clé : une clé n'en ouvre qu'une (docs/API.md § 9 quater). */
export async function organisationId(ctx: Kom360Context): Promise<string> {
	const res = await kom360Request(ctx, 'GET', '/v1/organisations');
	const orgs = (res.organisations as IDataObject[] | undefined) ?? [];
	const id = orgs[0]?.id;
	if (typeof id !== 'string') {
		throw new NodeOperationError(ctx.getNode(), 'This key opens no organisation');
	}
	return id;
}

/** Clé d'idempotence stable pour un élément d'une exécution : un nouvel essai rejoue la même réponse. */
export function defaultIdempotencyKey(ctx: IExecuteFunctions, itemIndex: number): string {
	return `n8n-${ctx.getExecutionId()}-${ctx.getNode().id}-${itemIndex}`;
}

/** Lit un champ JSON d'un paramètre (texte ou objet). */
export function parseJsonParameter(
	ctx: IExecuteFunctions,
	value: unknown,
	name: string,
	itemIndex: number,
): IDataObject | IDataObject[] {
	if (typeof value !== 'string') return value as IDataObject;
	if (value.trim() === '') return {};
	try {
		return JSON.parse(value) as IDataObject;
	} catch {
		throw new NodeOperationError(ctx.getNode(), `${name} is not valid JSON`, { itemIndex });
	}
}

/**
 * Occurrences de tâches dues maintenant ou en retard (`GET …/tasks/occurrences`),
 * de 2 jours avant à 30 jours après : une ponctuelle est faisable avant son échéance.
 */
export async function dueOccurrences(
	ctx: Kom360Context,
	orgId: string,
	account = '',
	now = Date.now(),
): Promise<IDataObject[]> {
	const day = 86_400_000;
	const qs: IDataObject = {
		from: new Date(now - 2 * day).toISOString(),
		to: new Date(now + 30 * day).toISOString(),
	};
	if (account) qs.account = account;
	const res = await kom360Request(ctx, 'GET', `/v1/organisations/${orgId}/tasks/occurrences`, {
		qs,
	});
	const rows = (res.occurrences as IDataObject[] | undefined) ?? [];
	return rows.filter((o) => o.state === 'due' || o.state === 'late');
}
