// MySQL access for the social collector.
// Uses mysql2/promise and parameterized writes only.
import mysql from 'mysql2/promise';
import { mysqlConfig } from './env.mjs';
import { normalizeHandle, resnapshotDue } from './ingest.mjs';

export function createPool() {
  return mysql.createPool({
    ...mysqlConfig(),
    charset: 'utf8mb4',
    namedPlaceholders: false,
    decimalNumbers: true,
    dateStrings: true,
    waitForConnections: true,
    connectionLimit: 4,
  });
}

export async function loadTournamentContext(pool, tournamentRef) {
  const isId = /^\d+$/.test(String(tournamentRef));
  const [tournaments] = await pool.execute(
    `SELECT tournament_id, org_id, name
     FROM Tournament
     WHERE ${isId ? 'tournament_id = ?' : 'name = ?'}`,
    [isId ? Number(tournamentRef) : tournamentRef],
  );
  if (tournaments.length !== 1) throw new Error(`tournament not found: ${tournamentRef}`);
  const tournament = tournaments[0];

  const [configs] = await pool.execute(
    `SELECT tournament_id, track_from, track_until, resnapshot_days, is_active
     FROM TournamentSocialConfig
     WHERE tournament_id = ?`,
    [tournament.tournament_id],
  );
  if (configs.length !== 1) throw new Error('no TournamentSocialConfig for tournament');
  const config = configs[0];

  const [hashtags] = await pool.execute('SELECT hashtag FROM TournamentHashtag WHERE tournament_id = ?', [tournament.tournament_id]);
  const [orgAccounts] = await pool.execute(
    `SELECT social_account_id, handle, platform_user_id, display_name, owner_type
     FROM SocialAccount
     WHERE platform = 'x' AND owner_type = 'org' AND org_id = ? AND is_official = 1 AND is_active = 1`,
    [tournament.org_id],
  );
  const [participantAccounts] = await pool.execute(
    `SELECT DISTINCT sa.social_account_id, sa.handle, sa.platform_user_id, sa.display_name, sa.owner_type
     FROM SocialAccount sa
     JOIN v_public_tournament_rosters r
       ON r.player_id = sa.player_id
      AND r.tournament_id = ?
     WHERE sa.platform = 'x'
       AND sa.owner_type = 'player'
       AND sa.is_active = 1`,
    [tournament.tournament_id],
  );
  const known = await knownOrgPosts(pool, { tournamentId: tournament.tournament_id, orgAccounts });
  const trackFrom = mysqlDateToUtc(config.track_from);
  const trackUntil = mysqlDateToUtc(config.track_until);
  return {
    tournamentId: tournament.tournament_id,
    tournament,
    config,
    trackFrom,
    trackUntil,
    resnapshotDays: config.resnapshot_days,
    hashtags: new Set(hashtags.map((r) => String(r.hashtag).toLowerCase())),
    orgHandles: new Set(orgAccounts.map((a) => normalizeHandle(a.handle))),
    orgAccountIds: new Set(orgAccounts.map((a) => String(a.platform_user_id)).filter(Boolean)),
    participantAccountIds: new Set(participantAccounts.map((a) => String(a.platform_user_id)).filter(Boolean)),
    orgPostIds: known.postIds,
    orgConversationIds: known.conversationIds,
    orgAccounts,
    participantAccounts,
    allKnownAccounts: [...orgAccounts, ...participantAccounts],
  };
}

export async function beginRun(pool, { provider, job, tournamentId }) {
  const [result] = await pool.execute(
    `INSERT INTO CollectorRun (provider, job, tournament_id, status, started_at)
     VALUES (?, ?, ?, 'running', NOW())`,
    [provider, job, tournamentId],
  );
  return result.insertId;
}

export async function finishRun(pool, runId, { status, usage, estCost, postsUpserted, snapshotsWritten, errorText = null }) {
  await pool.execute(
    `UPDATE CollectorRun
     SET finished_at = NOW(), status = ?, requests_made = ?, post_reads = ?, user_reads = ?,
         owned_reads = ?, est_cost_usd = ?, posts_upserted = ?, snapshots_written = ?, error_text = ?
     WHERE collector_run_id = ?`,
    [
      status,
      usage.requests ?? 0,
      usage.postReads ?? 0,
      usage.userReads ?? 0,
      usage.ownedReads ?? 0,
      estCost,
      postsUpserted,
      snapshotsWritten,
      errorText,
      runId,
    ],
  );
}

export async function ensureExternalAccount(pool, user) {
  const handle = normalizeHandle(user.username);
  await pool.execute(
    `INSERT INTO SocialAccount (platform, handle, platform_user_id, profile_url, display_name, owner_type)
     VALUES ('x', ?, ?, ?, ?, 'external')
     ON DUPLICATE KEY UPDATE
       platform_user_id = COALESCE(platform_user_id, VALUES(platform_user_id)),
       display_name = COALESCE(display_name, VALUES(display_name))`,
    [handle, user.id ? String(user.id) : null, `https://x.com/${handle}`, user.name ?? null],
  );
  const [rows] = await pool.execute(
    `SELECT social_account_id FROM SocialAccount
     WHERE platform = 'x' AND (handle = ? OR platform_user_id = ?)
     ORDER BY handle = ? DESC
     LIMIT 1`,
    [handle, user.id ? String(user.id) : null, handle],
  );
  if (!rows.length) throw new Error(`failed to ensure external account: ${handle}`);
  return rows[0].social_account_id;
}

export async function updateAccountIdentity(pool, socialAccountId, { platform_user_id, display_name }) {
  await pool.execute(
    `UPDATE SocialAccount
     SET platform_user_id = COALESCE(platform_user_id, ?),
         display_name = COALESCE(display_name, ?)
     WHERE social_account_id = ?`,
    [platform_user_id ? String(platform_user_id) : null, display_name ?? null, socialAccountId],
  );
}

export async function upsertPost(pool, row) {
  const [existing] = await pool.execute(
    `SELECT social_post_id FROM SocialPost
     WHERE social_account_id = ? AND platform_post_id = ?`,
    [row.social_account_id, row.platform_post_id],
  );
  const existingId = existing[0]?.social_post_id ?? null;
  const values = [
    row.social_account_id,
    row.platform_post_id,
    row.tournament_id,
    row.attribution,
    row.post_type,
    row.conversation_id,
    row.in_reply_to_post_id,
    row.quoted_post_id,
    row.posted_at,
    row.post_text,
    row.url,
    row.lang,
    row.has_media,
    row.mentions_org,
    row.raw_payload,
  ];
  const [result] = await pool.execute(
    `INSERT INTO SocialPost (
       social_account_id, platform_post_id, tournament_id, attribution, post_type,
       conversation_id, in_reply_to_post_id, quoted_post_id, posted_at, post_text,
       url, lang, has_media, mentions_org, raw_payload
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       tournament_id = COALESCE(tournament_id, VALUES(tournament_id)),
       attribution = COALESCE(attribution, VALUES(attribution)),
       post_text = VALUES(post_text),
       raw_payload = VALUES(raw_payload),
       has_media = VALUES(has_media),
       mentions_org = VALUES(mentions_org)`,
    values,
  );
  if (existingId) return { socialPostId: existingId, inserted: false };
  if (result.insertId) return { socialPostId: result.insertId, inserted: true };
  const [rows] = await pool.execute(
    `SELECT social_post_id FROM SocialPost
     WHERE social_account_id = ? AND platform_post_id = ?`,
    [row.social_account_id, row.platform_post_id],
  );
  return { socialPostId: rows[0].social_post_id, inserted: false };
}

export async function insertPostSnapshot(pool, row) {
  const [result] = await pool.execute(
    `INSERT IGNORE INTO PostMetricSnapshot (
       social_post_id, captured_at, impressions, likes, reposts, replies, quotes,
       bookmarks, url_clicks, profile_clicks, source, collector_run_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      row.social_post_id,
      row.captured_at,
      row.impressions,
      row.likes,
      row.reposts,
      row.replies,
      row.quotes,
      row.bookmarks,
      row.url_clicks,
      row.profile_clicks,
      row.source,
      row.collector_run_id,
    ],
  );
  return result.affectedRows === 1;
}

export async function insertAccountSnapshot(pool, row) {
  const [result] = await pool.execute(
    `INSERT IGNORE INTO AccountMetricSnapshot (
       social_account_id, captured_at, followers, following, post_count, listed, collector_run_id
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [row.social_account_id, row.captured_at, row.followers, row.following, row.post_count, row.listed, row.collector_run_id],
  );
  return result.affectedRows === 1;
}

export async function postsDueForResnapshot(pool, ctx, asOf) {
  const [rows] = await pool.execute(
    `SELECT sp.social_post_id, sp.platform_post_id, sp.social_account_id, sp.posted_at,
            MAX(pms.captured_at) AS last_captured_at
     FROM SocialPost sp
     LEFT JOIN PostMetricSnapshot pms
       ON pms.social_post_id = sp.social_post_id
     WHERE sp.tournament_id = ?
     GROUP BY sp.social_post_id, sp.platform_post_id, sp.social_account_id, sp.posted_at`,
    [ctx.tournamentId],
  );
  return rows.filter((row) => resnapshotDue(row.posted_at, row.last_captured_at, asOf, ctx.resnapshotDays));
}

export async function postHighWaterMarks(pool, tournamentId) {
  const [rows] = await pool.execute(
    `SELECT social_account_id, MAX(posted_at) AS posted_at
     FROM SocialPost
     WHERE tournament_id = ?
     GROUP BY social_account_id`,
    [tournamentId],
  );
  return new Map(rows.map((row) => [row.social_account_id, mysqlDateToUtc(row.posted_at)]));
}

export async function mentionHighWaterMark(pool, tournamentId) {
  const [rows] = await pool.execute(
    `SELECT MAX(posted_at) AS posted_at
     FROM SocialPost
     WHERE tournament_id = ? AND mentions_org = 1`,
    [tournamentId],
  );
  return rows[0]?.posted_at ? mysqlDateToUtc(rows[0].posted_at) : null;
}

export async function knownOrgPosts(pool, ctx) {
  const orgIds = (ctx.orgAccounts ?? []).map((a) => a.social_account_id);
  if (orgIds.length === 0) return { postIds: new Set(), conversationIds: new Set(), posts: [] };
  const placeholders = orgIds.map(() => '?').join(',');
  const [rows] = await pool.execute(
    `SELECT platform_post_id, conversation_id, posted_at
     FROM SocialPost
     WHERE tournament_id = ? AND social_account_id IN (${placeholders})`,
    [ctx.tournamentId, ...orgIds],
  );
  const posts = rows.map((row) => ({
    platform_post_id: String(row.platform_post_id),
    conversation_id: row.conversation_id ? String(row.conversation_id) : null,
    posted_at: mysqlDateToUtc(row.posted_at),
  }));
  return {
    postIds: new Set(posts.map((r) => r.platform_post_id)),
    conversationIds: new Set(posts.map((r) => r.conversation_id).filter(Boolean)),
    posts,
  };
}

export async function latestRunFinishedAt(pool, { tournamentId, job }) {
  const [rows] = await pool.execute(
    `SELECT MAX(finished_at) AS finished_at
     FROM CollectorRun
     WHERE tournament_id = ? AND job = ? AND status IN ('ok','partial')`,
    [tournamentId, job],
  );
  return rows[0]?.finished_at ?? null;
}

export async function activeTournamentSocialConfigs(pool) {
  const [rows] = await pool.execute(
    `SELECT tsc.tournament_id, t.name, tsc.track_from, tsc.track_until, tsc.resnapshot_days
     FROM TournamentSocialConfig tsc
     JOIN Tournament t ON t.tournament_id = tsc.tournament_id
     WHERE tsc.is_active = 1`,
  );
  return rows;
}

export function mysqlDateToUtc(value) {
  if (value instanceof Date) return value;
  return new Date(`${String(value).replace(' ', 'T')}Z`);
}
