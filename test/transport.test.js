// Le transport contre un faux contexte n8n : pagination, idempotence, erreurs lisibles.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const t = require('../dist/nodes/Kom360/shared/transport.js');

function fakeCtx(handler) {
	const calls = [];
	return {
		calls,
		getNode: () => ({
			id: 'node-1',
			name: 'Kom360',
			type: 'n8n-nodes-kom360.kom360',
			typeVersion: 1,
			parameters: {},
		}),
		getExecutionId: () => 'exec-9',
		getCredentials: async () => ({ apiKey: 'k360_exemple', baseUrl: 'https://api.example.org/' }),
		helpers: {
			httpRequestWithAuthentication: async (cred, options) => {
				calls.push({ cred, options });
				return handler(options, calls.length);
			},
		},
	};
}

test("toutes les pages d'une liste, offset par offset, jusqu'à total", async () => {
	const rows = Array.from({ length: 1203 }, (_, i) => ({ id: i }));
	const ctx = fakeCtx((o) => ({
		statusCode: 200,
		body: {
			posts: rows.slice(o.qs.offset, o.qs.offset + o.qs.limit),
			total: rows.length,
			limit: o.qs.limit,
			offset: o.qs.offset,
		},
	}));
	const all = await t.kom360RequestAll(ctx, '/v1/organisations/o/posts', 'posts', {
		status: 'approved',
	});
	assert.equal(all.length, 1203);
	assert.deepEqual(
		ctx.calls.map((c) => c.options.qs.offset),
		[0, 500, 1000],
	);
	assert.equal(ctx.calls[0].options.url, 'https://api.example.org/v1/organisations/o/posts');
	assert.equal(ctx.calls[0].options.qs.status, 'approved');
	assert.equal(ctx.calls[0].cred, 'kom360Api');
});

test('une limite arrête la pagination', async () => {
	const ctx = fakeCtx((o) => ({
		statusCode: 200,
		body: { tasks: Array.from({ length: o.qs.limit }, () => ({})), total: 900 },
	}));
	const some = await t.kom360RequestAll(ctx, '/x', 'tasks', {}, 7);
	assert.equal(some.length, 7);
	assert.equal(ctx.calls.length, 1);
	assert.equal(ctx.calls[0].options.qs.limit, 7);
});

test("une écriture porte Idempotency-Key ; sans clé, elle est refusée avant l'appel", async () => {
	const ctx = fakeCtx(() => ({ statusCode: 201, body: { id: 'p1' } }));
	await t.kom360Request(ctx, 'POST', '/v1/x', { body: { a: 1 }, idempotencyKey: 'k-1' });
	assert.equal(ctx.calls[0].options.headers['Idempotency-Key'], 'k-1');
	await assert.rejects(
		() => t.kom360Request(ctx, 'POST', '/v1/x', { body: {} }),
		/Idempotency-Key/,
	);
	assert.equal(ctx.calls.length, 1);
	assert.equal(t.defaultIdempotencyKey(ctx, 3), 'n8n-exec-9-node-1-3');
});

test('une erreur { error: { code, message } } devient une erreur lisible', async () => {
	const ctx = fakeCtx(() => ({
		statusCode: 403,
		body: {
			error: {
				code: 'key.right_missing',
				message: 'Droit manquant',
				details: { required_right: 'posts' },
			},
		},
	}));
	await assert.rejects(
		() => t.kom360Request(ctx, 'GET', '/v1/x'),
		(err) =>
			err.message === 'key.right_missing: Droit manquant' &&
			err.httpCode === '403' &&
			/posts/.test(err.description),
	);
});

test('tâches dues : fenêtre de 2 jours avant à 30 jours après, états due et late seulement', async () => {
	const ctx = fakeCtx(() => ({
		statusCode: 200,
		body: {
			occurrences: [
				{ task_id: 'a', state: 'due' },
				{ task_id: 'b', state: 'upcoming' },
				{ task_id: 'c', state: 'late' },
				{ task_id: 'd', state: 'done' },
			],
		},
	}));
	const now = Date.parse('2026-12-11T12:00:00Z');
	const due = await t.dueOccurrences(ctx, 'org-1', 'acc-1', now);
	assert.deepEqual(
		due.map((o) => o.task_id),
		['a', 'c'],
	);
	assert.equal(
		ctx.calls[0].options.url,
		'https://api.example.org/v1/organisations/org-1/tasks/occurrences',
	);
	assert.deepEqual(ctx.calls[0].options.qs, {
		from: '2026-12-09T12:00:00.000Z',
		to: '2027-01-10T12:00:00.000Z',
		account: 'acc-1',
	});
});
