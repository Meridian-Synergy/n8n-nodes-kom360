// Tests unitaires sur le code construit (`npm run build` avant `npm test`).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { selectNew, SEEN_TTL_MS } = require('../dist/nodes/Kom360Trigger/dedupe.js');

test("une clé déjà vue n'est pas réémise", () => {
	const a = { key: 'task-1@2026-12-11T08:00:00Z' };
	const first = selectNew([a], {}, 1000);
	assert.deepEqual(first.fresh, [a]);
	const second = selectNew([a], first.seen, 2000);
	assert.deepEqual(second.fresh, []);
	assert.equal(second.seen[a.key], 2000);
});

test('une nouvelle occurrence de la même tâche est émise', () => {
	const seen = selectNew([{ key: 'task-1@J1' }], {}, 0).seen;
	const next = selectNew([{ key: 'task-1@J1' }, { key: 'task-1@J2' }], seen, 10);
	assert.deepEqual(
		next.fresh.map((c) => c.key),
		['task-1@J2'],
	);
});

test("un doublon dans la même réponse n'est émis qu'une fois", () => {
	assert.equal(selectNew([{ key: 'x' }, { key: 'x' }], {}, 0).fresh.length, 1);
});

test('la mémoire oublie une clé absente depuis plus de 7 jours', () => {
	const seen = { vieux: 0, recent: SEEN_TTL_MS };
	const out = selectNew([], seen, SEEN_TTL_MS + 1);
	assert.deepEqual(Object.keys(out.seen), ['recent']);
});
