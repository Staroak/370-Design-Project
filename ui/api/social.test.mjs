import test from 'node:test';
import assert from 'node:assert/strict';
import { createPool } from '../../tools/social/lib/db.mjs';
import { createRouter } from './router.mjs';
import { closeApiPool, registerSocialRoutes, setPoolFactory } from './social.mjs';

function fakeRes() {
  return {
    statusCode: null,
    headers: null,
    body: '',
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers;
    },
    end(chunk = '') {
      this.body += chunk;
    },
    json() {
      return JSON.parse(this.body);
    },
  };
}

function router() {
  return registerSocialRoutes(createRouter());
}

test('router validates bad tournament_id before hitting the database', async () => {
  const res = fakeRes();
  const handled = await router().handle({ method: 'GET', url: '/api/social/posts?tournament_id=abc' }, res);
  assert.equal(handled, true);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.json(), { error: 'tournament_id must be a positive integer' });
});

test('router validates bad sort before hitting the database', async () => {
  const res = fakeRes();
  const handled = await router().handle({ method: 'GET', url: '/api/social/posts?tournament_id=1&sort=bad' }, res);
  assert.equal(handled, true);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(res.json(), { error: 'invalid sort' });
});

test('unknown route falls through and non-GET on known route returns 405', async () => {
  const unknown = fakeRes();
  assert.equal(await router().handle({ method: 'GET', url: '/api/nope' }, unknown), false);

  const post = fakeRes();
  assert.equal(await router().handle({ method: 'POST', url: '/api/social/tournaments' }, post), true);
  assert.equal(post.statusCode, 405);
  assert.deepEqual(post.json(), { error: 'method not allowed' });
});

test('social API integration against MySQL views', async (t) => {
  const pool = createPool();
  try {
    await pool.query('SELECT 1');
  } catch {
    await pool.end().catch(() => {});
    t.skip('mysql not reachable');
    return;
  }

  setPoolFactory(() => pool);
  const r = router();
  try {
    const healthRes = fakeRes();
    await r.handle({ method: 'GET', url: '/api/health' }, healthRes);
    assert.equal(healthRes.statusCode, 200);
    assert.equal(healthRes.json().db, true);

    const tournamentsRes = fakeRes();
    await r.handle({ method: 'GET', url: '/api/social/tournaments' }, tournamentsRes);
    const tournamentRows = tournamentsRes.json().tournaments;
    assert.ok(tournamentRows.length >= 1);
    const event = tournamentRows.find((row) => row.tournament === 'MTB VAL Draft: Effloresce');
    assert.ok(event);

    const summaryRes = fakeRes();
    await r.handle({ method: 'GET', url: `/api/social/summary?tournament_id=${event.tournament_id}` }, summaryRes);
    assert.ok(Number.isFinite(Number(summaryRes.json().summary.impressions_total)));

    const postsRes = fakeRes();
    await r.handle({ method: 'GET', url: `/api/social/posts?tournament_id=${event.tournament_id}&limit=2` }, postsRes);
    const posts = postsRes.json().posts;
    assert.ok(posts.length > 0);
    assert.ok(posts.every((post) => Array.isArray(post.series)));

    const runsRes = fakeRes();
    await r.handle({ method: 'GET', url: `/api/social/runs?tournament_id=${event.tournament_id}&limit=2` }, runsRes);
    assert.ok(Array.isArray(runsRes.json().runs));
  } finally {
    await closeApiPool();
    setPoolFactory(null);
  }
});
