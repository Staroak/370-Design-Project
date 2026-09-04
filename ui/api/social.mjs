// Read-only social-tracking API handlers.

import { createPool as defaultCreatePool } from '../../tools/social/lib/db.mjs';
import { apiError } from './router.mjs';

const ORG_ID = 1;
const ATTRIBUTIONS = new Set(['org', 'hashtag', 'mention', 'window', 'conversation', 'manual', 'tagged', 'all']);
const SORTS = new Set(['impressions', 'growth', 'recent', 'engagements']);
const OWNERS = new Set(['org', 'player', 'external', 'creator', 'team', 'sponsor', 'all']);

let poolFactory = defaultCreatePool;
let poolPromise = null;
let schedulerStatus = () => ({ enabled: false, interval_minutes: null, next_run_at: null, last_run_at: null });

export function setSchedulerStatus(fn) {
  schedulerStatus = typeof fn === 'function' ? fn : schedulerStatus;
}

export function setPoolFactory(fn) {
  poolFactory = fn || defaultCreatePool;
  poolPromise = null;
}

export async function closeApiPool() {
  if (!poolPromise) return;
  const pool = await poolPromise.catch(() => null);
  poolPromise = null;
  if (pool?.end) await pool.end();
}

function sanitizeDbMessage(err) {
  let message = String(err?.message || 'connection failed');
  const secrets = [
    process.env.MYSQL_PASSWORD,
    process.env.MYSQL_USER,
  ].filter(Boolean);
  for (const secret of secrets) message = message.replaceAll(secret, '[redacted]');
  return message;
}

async function getPool() {
  if (!poolPromise) {
    poolPromise = (async () => {
      const pool = poolFactory();
      try {
        await pool.query('SELECT 1');
        return pool;
      } catch (err) {
        await pool.end?.().catch(() => {});
        poolPromise = null;
        throw apiError(503, 'database unavailable', sanitizeDbMessage(err));
      }
    })();
  }
  return poolPromise;
}

async function withDb(fn) {
  const pool = await getPool();
  return fn(pool);
}

function positiveInt(value, name) {
  if (!/^[1-9]\d*$/.test(String(value || ''))) throw apiError(400, `${name} must be a positive integer`);
  return Number(value);
}

function limitParam(query, fallback = 50) {
  const raw = query.get('limit');
  if (raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 100) throw apiError(400, 'limit must be between 1 and 100');
  return n;
}

function enumParam(query, name, allowed, fallback) {
  const value = query.get(name) || fallback;
  if (!allowed.has(value)) throw apiError(400, `invalid ${name}`);
  return value;
}

async function assertConfiguredTournament(pool, tournamentId) {
  const [rows] = await pool.execute(
    `SELECT t.tournament_id
     FROM Tournament t
     JOIN TournamentSocialConfig tsc ON tsc.tournament_id = t.tournament_id
     WHERE t.tournament_id = ? AND t.org_id = ?`,
    [tournamentId, ORG_ID],
  );
  if (!rows.length) throw apiError(404, 'tournament not found');
}

function ownerClause(owner, alias, values) {
  if (owner === 'all') return '';
  values.push(owner);
  return ` AND ${alias}.owner_type = ?`;
}

function attributionClause(attribution, alias, values) {
  if (attribution === 'all') return '';
  if (attribution === 'tagged') return ` AND ${alias}.attribution IN ('hashtag','mention')`;
  values.push(attribution);
  return ` AND ${alias}.attribution = ?`;
}

function orderBy(sort) {
  return {
    impressions: 'COALESCE(vpl.impressions, 0) DESC, vpl.posted_at DESC',
    engagements: 'COALESCE(vpl.engagements, 0) DESC, vpl.posted_at DESC',
    growth: '(vpl.impressions_delta IS NULL) ASC, vpl.impressions_delta DESC, COALESCE(vpl.impressions, 0) DESC',
    recent: 'vpl.posted_at DESC, vpl.social_post_id DESC',
  }[sort];
}

function compactSeries(rows) {
  const byPost = new Map();
  for (const row of rows) {
    const list = byPost.get(row.social_post_id) || [];
    list.push([row.captured_at, row.impressions, row.engagements]);
    byPost.set(row.social_post_id, list);
  }
  return byPost;
}

async function loadSnapshots(pool, postIds, { cap = 60 } = {}) {
  if (!postIds.length) return new Map();
  const marks = postIds.map(() => '?').join(',');
  const [rows] = await pool.execute(
    `SELECT pms.social_post_id, pms.captured_at, pms.impressions,
            pms.likes + pms.reposts + pms.replies + pms.quotes + pms.bookmarks AS engagements
     FROM PostMetricSnapshot pms
     JOIN SocialPost sp ON sp.social_post_id = pms.social_post_id
     JOIN Tournament t ON t.tournament_id = sp.tournament_id
     WHERE pms.social_post_id IN (${marks})
       AND t.org_id = ?
     ORDER BY pms.social_post_id ASC, pms.captured_at ASC`,
    [...postIds, ORG_ID],
  );
  const grouped = compactSeries(rows);
  if (cap) {
    for (const [key, list] of grouped.entries()) grouped.set(key, list.slice(-cap));
  }
  return grouped;
}

export async function health() {
  let db = false;
  try {
    const pool = await getPool();
    await pool.query('SELECT 1');
    db = true;
  } catch {
    db = false;
  }
  return { ok: true, db, now: new Date().toISOString() };
}

async function tournaments() {
  return withDb(async (pool) => {
    const [rows] = await pool.execute(
      `SELECT s.tournament_id, s.tournament, t.status, t.start_date, t.end_date,
              s.track_from, s.track_until, s.is_active, s.posts_total
       FROM v_admin_social_summary s
       JOIN Tournament t ON t.tournament_id = s.tournament_id
       WHERE t.org_id = ?
       ORDER BY t.start_date DESC, t.tournament_id DESC`,
      [ORG_ID],
    );
    return { tournaments: rows };
  });
}

async function summary({ query }) {
  const tournamentId = positiveInt(query.get('tournament_id'), 'tournament_id');
  return withDb(async (pool) => {
    const [rows] = await pool.execute(
      `SELECT s.*
       FROM v_admin_social_summary s
       JOIN Tournament t ON t.tournament_id = s.tournament_id
       WHERE s.tournament_id = ? AND t.org_id = ?`,
      [tournamentId, ORG_ID],
    );
    if (!rows.length) throw apiError(404, 'tournament not found');

    const [runs] = await pool.execute(
      `SELECT cr.provider, COUNT(*) AS runs
       FROM CollectorRun cr
       JOIN Tournament t ON t.tournament_id = cr.tournament_id
       WHERE cr.tournament_id = ? AND t.org_id = ?
       GROUP BY cr.provider`,
      [tournamentId, ORG_ID],
    );
    const providers = { fixture: 0, x_api: 0 };
    for (const row of runs) providers[row.provider] = Number(row.runs);
    const simulated = runs.length === 0 || runs.every((row) => row.provider === 'fixture');
    return { summary: rows[0], providers, simulated };
  });
}

async function leaderboard({ query }) {
  const tournamentId = positiveInt(query.get('tournament_id'), 'tournament_id');
  const owner = enumParam(query, 'owner', OWNERS, 'all');
  return withDb(async (pool) => {
    await assertConfiguredTournament(pool, tournamentId);
    const values = [tournamentId, ORG_ID];
    const whereOwner = ownerClause(owner, 'l', values);
    const [rows] = await pool.execute(
      `SELECT l.*
       FROM v_admin_social_leaderboard l
       JOIN Tournament t ON t.tournament_id = l.tournament_id
       WHERE l.tournament_id = ? AND t.org_id = ?
       ${whereOwner}
       ORDER BY l.impressions DESC, l.posts DESC
       LIMIT 100`,
      values,
    );
    return { rows };
  });
}

async function posts({ query }) {
  const tournamentId = positiveInt(query.get('tournament_id'), 'tournament_id');
  const attribution = enumParam(query, 'attribution', ATTRIBUTIONS, 'all');
  const sort = enumParam(query, 'sort', SORTS, 'impressions');
  const owner = enumParam(query, 'owner', OWNERS, 'all');
  const limit = limitParam(query, 50);
  return withDb(async (pool) => {
    await assertConfiguredTournament(pool, tournamentId);
    const values = [tournamentId, ORG_ID];
    const attr = attributionClause(attribution, 'vpl', values);
    const ownerFilter = ownerClause(owner, 'vpl', values);
    values.push(limit);
    const [rows] = await pool.execute(
      `SELECT vpl.*
       FROM v_admin_post_latest vpl
       JOIN Tournament t ON t.tournament_id = vpl.tournament_id
       WHERE vpl.tournament_id = ? AND t.org_id = ?
       ${attr}
       ${ownerFilter}
       ORDER BY ${orderBy(sort)}
       LIMIT ?`,
      values,
    );
    const series = await loadSnapshots(pool, rows.map((row) => row.social_post_id), { cap: 60 });
    return { posts: rows.map((row) => ({ ...row, series: series.get(row.social_post_id) || [] })) };
  });
}

async function growth({ params, query }) {
  const postId = positiveInt(params.id, 'id');
  const tournamentId = positiveInt(query.get('tournament_id'), 'tournament_id');
  return withDb(async (pool) => {
    const [rows] = await pool.execute(
      `SELECT vpl.*
       FROM v_admin_post_latest vpl
       JOIN Tournament t ON t.tournament_id = vpl.tournament_id
       WHERE vpl.social_post_id = ?
         AND vpl.tournament_id = ?
         AND t.org_id = ?`,
      [postId, tournamentId, ORG_ID],
    );
    if (!rows.length) throw apiError(404, 'post not found');
    const series = await loadSnapshots(pool, [postId], { cap: null });
    return { post: rows[0], series: series.get(postId) || [] };
  });
}

async function runs({ query }) {
  const tournamentId = positiveInt(query.get('tournament_id'), 'tournament_id');
  const limit = limitParam(query, 50);
  return withDb(async (pool) => {
    await assertConfiguredTournament(pool, tournamentId);
    const [rows] = await pool.execute(
      `SELECT r.*
       FROM v_admin_collector_runs r
       JOIN Tournament t ON t.tournament_id = r.tournament_id
       WHERE r.tournament_id = ? AND t.org_id = ?
       ORDER BY r.started_at DESC, r.collector_run_id DESC
       LIMIT ?`,
      [tournamentId, ORG_ID, limit],
    );
    return { runs: rows, scheduler: schedulerStatus() };
  });
}

export function registerSocialRoutes(router) {
  router
    .get('/api/health', health)
    .get('/api/social/tournaments', tournaments)
    .get('/api/social/summary', summary)
    .get('/api/social/leaderboard', leaderboard)
    .get('/api/social/posts', posts)
    .get('/api/social/posts/:id/growth', growth)
    .get('/api/social/runs', runs);
  return router;
}
