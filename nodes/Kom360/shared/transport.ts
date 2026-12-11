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

type McpResult = {
	isError?: boolean;
	structuredContent?: IDataObject;
	content?: Array<{ type: string; text?: string }>;
};
type JsonRpcResponse = { result?: McpResult; error?: { code: number; message: string } };

/**
 * Un outil du serveur MCP de Kom360, par un seul `POST` JSON-RPC `tools/call`
 * (serveur sans état : ni initialisation ni session, docs/API.md § 12).
 * Un refus motivé (`refused: true`) est une réponse normale, rendue telle quelle ;
 * une faute d'appel (`isError`) devient une erreur du nœud.
 */
export async function mcpCall(
	ctx: Kom360Context,
	tool: string,
	args: IDataObject = {},
): Promise<IDataObject> {
	const request: IHttpRequestOptions = {
		method: 'POST',
		url: `${await baseUrl(ctx)}/mcp`,
		headers: { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' },
		body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } },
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
	const rpc = (typeof res.body === 'string' ? JSON.parse(res.body) : res.body) as JsonRpcResponse;
	if (rpc.error) {
		throw new NodeApiError(ctx.getNode(), rpc as unknown as JsonObject, {
			message: `MCP ${rpc.error.code}: ${rpc.error.message}`,
		});
	}
	const result = rpc.result ?? {};
	let data: IDataObject = result.structuredContent ?? {};
	if (!result.structuredContent) {
		const text = result.content?.find((c) => c.type === 'text')?.text;
		try {
			data = text ? (JSON.parse(text) as IDataObject) : {};
		} catch {
			data = { text };
		}
	}
	if (result.isError) {
		const err = (data as ApiErrorBody).error;
		throw new NodeApiError(ctx.getNode(), data as JsonObject, {
			message: `${err?.code ?? 'mcp_error'}: ${err?.message ?? `Tool ${tool} failed`}`,
		});
	}
	return data;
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
