import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createWorker } from '../worker/index.js';
import { emptyState } from '../public/model.js';

function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../drizzle/0000_app_state.sql', import.meta.url), 'utf8'));
  const DB = { prepare(sql) { return { bind(...params) { return {
    async first() { return sqlite.prepare(sql).get(...params) || null; },
    async run() { const result = sqlite.prepare(sql).run(...params); return { meta: { changes: result.changes } }; },
  }; } }; } };
  const worker = createWorker({ '/index.html': { body: '<h1>Lớp cô Yến</h1>', type: 'text/html; charset=utf-8' } });
  const request = (method = 'GET', data, headerPatch = {}) => {
    const headers = { 'oai-authenticated-user-id': 'owner', origin: 'https://classroom.test', 'content-type': 'application/json', ...headerPatch };
    for (const [key, value] of Object.entries(headers)) if (value === null) delete headers[key];
    return new Request('https://classroom.test/api/state', { method, headers, ...(data !== undefined ? { body: typeof data === 'string' ? data : JSON.stringify(data) } : {}) });
  };
  return { sqlite, worker, env: { DB }, request };
}

test('private API requires identity and rejects cross-origin writes', async t => {
  const f = fixture(); t.after(() => f.sqlite.close());
  const anonymous = await f.worker.fetch(f.request('GET', undefined, { 'oai-authenticated-user-id': null }), f.env);
  assert.equal(anonymous.status, 401);
  const crossSite = await f.worker.fetch(f.request('PUT', { revision: 0, state: emptyState() }, { origin: 'https://elsewhere.test' }), f.env);
  assert.equal(crossSite.status, 403);
  const noOrigin = await f.worker.fetch(f.request('PUT', { revision: 0, state: emptyState() }, { origin: null }), f.env);
  assert.equal(noOrigin.status, 403);
});

test('data survives a new Worker instance and stale revisions cannot overwrite it', async t => {
  const f = fixture(); t.after(() => f.sqlite.close());
  const initial = await (await f.worker.fetch(f.request(), f.env)).json();
  assert.deepEqual(initial, { state: null, revision: 0, updatedAt: null });
  const state = emptyState(); state.settings.teacherName = 'Cô Mai';
  const saved = await f.worker.fetch(f.request('PUT', { revision: 0, state }), f.env);
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).revision, 1);
  const stale = await f.worker.fetch(f.request('PUT', { revision: 0, state: emptyState() }), f.env);
  assert.equal(stale.status, 409);
  const fresh = await (await createWorker({}).fetch(f.request(), f.env)).json();
  assert.equal(fresh.state.settings.teacherName, 'Cô Mai');
  state.settings.teacherName = 'Cô Lan';
  assert.equal((await f.worker.fetch(f.request('PUT', { revision: 1, state }), f.env)).status, 200);
  assert.equal((await f.worker.fetch(f.request('PUT', { revision: 1, state }), f.env)).status, 409);
  assert.equal((await (await f.worker.fetch(f.request(), f.env)).json()).revision, 2);
});

test('invalid data, malformed JSON and excessive payloads never reach storage', async t => {
  const f = fixture(); t.after(() => f.sqlite.close());
  for (const invalid of [{ revision: -1, state: emptyState() }, { revision: 0, state: {} }, '{bad JSON']) {
    assert.equal((await f.worker.fetch(f.request('PUT', invalid), f.env)).status, 400);
  }
  const oversized = await f.worker.fetch(f.request('PUT', ' '.repeat(2 * 1024 * 1024 + 1)), f.env);
  assert.equal(oversized.status, 413);
  assert.equal((await (await f.worker.fetch(f.request(), f.env)).json()).revision, 0);
});

test('missing storage reports failure and static assets carry security headers', async t => {
  const f = fixture(); t.after(() => f.sqlite.close());
  assert.equal((await f.worker.fetch(f.request(), {})).status, 503);
  const response = await f.worker.fetch(new Request('https://classroom.test/'), f.env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.match(response.headers.get('content-security-policy'), /script-src 'self'/);
});

test('health checks schema availability without exposing records or requiring visitor identity', async t => {
  const f = fixture(); t.after(() => f.sqlite.close());
  const request = new Request('https://classroom.test/api/health');
  const healthy = await f.worker.fetch(request, f.env);
  assert.equal(healthy.status, 200);
  assert.deepEqual(await healthy.json(), { ok: true, storage: 'ready' });
  const missing = await f.worker.fetch(request, {});
  assert.equal(missing.status, 503);
  assert.deepEqual(await missing.json(), { ok: false });
  f.sqlite.exec('DROP TABLE app_state');
  const missingSchema = await f.worker.fetch(request, f.env);
  assert.equal(missingSchema.status, 503);
  assert.deepEqual(await missingSchema.json(), { ok: false });
  assert.equal((await f.worker.fetch(new Request('https://classroom.test/api/health', { method: 'PUT' }), f.env)).status, 405);
});
