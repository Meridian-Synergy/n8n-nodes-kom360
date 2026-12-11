// La boucle de l'agent par le REST de Kom360 (/v1/agent) : chaque opération, sa route, son corps.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const a = require('../dist/nodes/Kom360/shared/agent.js');
const t = require('../dist/nodes/Kom360/shared/transport.js');

test('chaque opération vise sa route /v1/agent, sans aucun appel MCP', () => {
	const expected = {
		getGuide: ['GET', '/v1/agent/onboarding'],
		declareInstance: ['PUT', '/v1/agent/instance'],
		getStatus: ['GET', '/v1/agent/status'],
		getTasksDue: ['GET', '/v1/agent/tasks-due'],
		startJob: ['POST', '/v1/agent/jobs'],
		getBrief: ['GET', '/v1/agent/jobs/j-1/brief'],
		reserveAction: ['POST', '/v1/agent/jobs/j-1/reservations'],
		recordAction: ['POST', '/v1/agent/actions'],
		finishJob: ['POST', '/v1/agent/jobs/j-1/finish'],
		getPublicationsDue: ['GET', '/v1/agent/publications-due'],
		recordPublication: ['POST', '/v1/agent/variants/v-1/publication'],
		reportIncident: ['POST', '/v1/agent/incidents'],
	};
	assert.deepEqual(Object.keys(expected).sort(), [...a.AGENT_OPERATIONS].sort());
	for (const [op, [method, path]] of Object.entries(expected)) {
		const call = a.agentCall(op, { job: 'j-1', variant: 'v-1' });
		assert.equal(call.method, method, op);
		assert.equal(call.path, path, op);
		assert.ok(!/mcp/i.test(call.path), op);
	}
});

test("les corps portent les champs de l'outil MCP, sans valeur vide ; le chemin porte l'identifiant", () => {
	assert.deepEqual(
		a.agentCall('startJob', {
			task_id: '',
			type: 'engagement',
			account: 'exemple.n8n',
			open_sessions: ['instagram'],
		}).body,
		{ type: 'engagement', account: 'exemple.n8n', open_sessions: ['instagram'] },
	);
	const reserve = a.agentCall('reserveAction', {
		job: 'j 1',
		target: 'ig-073',
		gesture: 'comment',
		text: 'Bravo',
		criteria: { language: 'fr' },
		url: '',
	});
	assert.equal(reserve.path, '/v1/agent/jobs/j%201/reservations');
	assert.deepEqual(reserve.body, {
		target: 'ig-073',
		gesture: 'comment',
		text: 'Bravo',
		criteria: { language: 'fr' },
	});
	assert.equal('job' in reserve.body, false);
	assert.deepEqual(
		a.agentCall('recordPublication', {
			variant: 'v-1',
			status: 'published',
			url: 'https://example.org/p/1',
		}).body,
		{ status: 'published', url: 'https://example.org/p/1' },
	);
	assert.deepEqual(a.agentCall('getTasksDue', { account: '' }).qs, {});
	assert.throws(() => a.agentCall('getBrief', { job: ' ' }), /Job ID is required/);
	assert.throws(() => a.agentCall('recordPublication', { status: 'failed' }), /Variant ID/);
});

test('déclencheur « Publication Due » : une fois par variante et par heure prévue', () => {
	const c = a.publicationsDueCandidates({
		due: [
			{ variant_id: 'v-1', scheduled_at: '2026-12-11T09:00:00Z', text: 'Bonjour' },
			{ variant_id: 'v-2', scheduled_at: '2026-12-11T10:00:00Z' },
		],
		waiting: [{ variant_id: 'v-3' }],
	});
	assert.deepEqual(
		c.map((x) => x.key),
		['v-1@2026-12-11T09:00:00Z', 'v-2@2026-12-11T10:00:00Z'],
	);
	assert.equal(c[0].json.text, 'Bonjour');
	assert.deepEqual(a.publicationsDueCandidates({}), []);
});

test('un refus motivé (HTTP 200, refused: true) est rendu tel quel, pas levé en erreur', async () => {
	const ctx = {
		getNode: () => ({ id: 'n', name: 'Kom360', type: 'x', typeVersion: 1, parameters: {} }),
		getCredentials: async () => ({ apiKey: 'k360_exemple', baseUrl: 'https://api.example.org' }),
		helpers: {
			httpRequestWithAuthentication: async () => ({
				statusCode: 200,
				body: { granted: false, refused: true, code: 'quota_day', message: 'Plafond atteint' },
			}),
		},
	};
	const call = a.agentCall('startJob', { type: 'engagement', account: 'x' });
	const res = await t.kom360Request(ctx, call.method, call.path, {
		body: call.body,
		idempotencyKey: 'k',
	});
	assert.deepEqual(res, {
		granted: false,
		refused: true,
		code: 'quota_day',
		message: 'Plafond atteint',
	});
});
