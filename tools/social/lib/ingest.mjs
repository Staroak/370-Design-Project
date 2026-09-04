// Pure ingest helpers for social posts and snapshots.
// Run tests with: node --test "tools/social/**/*.test.mjs"
export const PRICES = { postRead: 0.005, userRead: 0.010, ownedRead: 0.001 };

export function estimateCost(usage = {}) {
  const cost = (usage.postReads ?? 0) * PRICES.postRead
    + (usage.userReads ?? 0) * PRICES.userRead
    + (usage.ownedReads ?? 0) * PRICES.ownedRead;
  return Math.round(cost * 10000) / 10000;
}

export function normalizeHandle(value) {
  let s = String(value ?? '').trim();
  s = s.replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, '');
  s = s.replace(/^(www\.)?(x|twitter)\.com\//i, '');
  s = s.replace(/^@+/, '');
  s = s.split('?')[0].split('/')[0];
  return s.toLowerCase();
}

export function normalizeHashtag(value) {
  return String(value ?? '').trim().replace(/^#+/, '').toLowerCase();
}

export function postTypeOf(tweet) {
  const refs = tweet?.referenced_tweets ?? [];
  if (refs.some((r) => r.type === 'retweeted')) return 'repost';
  if (refs.some((r) => r.type === 'quoted')) return 'quote';
  if (refs.some((r) => r.type === 'replied_to')) return 'reply';
  return 'post';
}

export function classify(tweet, ctx) {
  const created = new Date(tweet.created_at);
  if (Number.isNaN(created.valueOf()) || created < ctx.trackFrom || created > ctx.trackUntil) {
    return { tournamentId: null, attribution: null };
  }

  const authorId = String(tweet.author_id ?? '');
  if (ctx.orgAccountIds.has(authorId)) return linked(ctx, 'org');

  const hashtags = tweet.entities?.hashtags ?? [];
  if (hashtags.some((h) => ctx.hashtags.has(normalizeHashtag(h.tag)))) return linked(ctx, 'hashtag');

  const mentions = tweet.entities?.mentions ?? [];
  if (mentions.some((m) => ctx.orgHandles.has(normalizeHandle(m.username)))) return linked(ctx, 'mention');

  const refs = tweet.referenced_tweets ?? [];
  if (refs.some((r) => ctx.orgPostIds.has(String(r.id))) || ctx.orgConversationIds.has(String(tweet.conversation_id ?? ''))) {
    return linked(ctx, 'conversation');
  }

  if (ctx.participantAccountIds.has(authorId)) return linked(ctx, 'window');
  return { tournamentId: null, attribution: null };
}

function linked(ctx, attribution) {
  return { tournamentId: ctx.tournamentId, attribution };
}

export function toSocialPostRow(tweet, socialAccountId, classification, orgHandles) {
  const replied = (tweet.referenced_tweets ?? []).find((r) => r.type === 'replied_to')?.id ?? null;
  const quoted = (tweet.referenced_tweets ?? []).find((r) => r.type === 'quoted')?.id ?? null;
  const handle = normalizeHandle(tweet.author_username ?? tweet.username ?? tweet.author?.username ?? '');
  const mentionsOrg = (tweet.entities?.mentions ?? []).some((m) => orgHandles.has(normalizeHandle(m.username)));
  return {
    social_account_id: socialAccountId,
    platform_post_id: String(tweet.id),
    tournament_id: classification.tournamentId,
    attribution: classification.attribution,
    post_type: postTypeOf(tweet),
    conversation_id: tweet.conversation_id ? String(tweet.conversation_id) : null,
    in_reply_to_post_id: replied ? String(replied) : null,
    quoted_post_id: quoted ? String(quoted) : null,
    posted_at: formatDateTime(new Date(tweet.created_at)),
    post_text: tweet.text ?? null,
    url: handle ? `https://x.com/${handle}/status/${tweet.id}` : null,
    lang: tweet.lang ?? null,
    has_media: (tweet.attachments?.media_keys?.length ?? 0) > 0 ? 1 : 0,
    mentions_org: mentionsOrg ? 1 : 0,
    raw_payload: JSON.stringify(tweet),
  };
}

export function toPostSnapshotRow(tweet, { socialPostId, capturedAt, source, collectorRunId }) {
  const publicMetrics = tweet.public_metrics ?? {};
  const nonPublic = tweet.non_public_metrics ?? {};
  return {
    social_post_id: socialPostId,
    captured_at: formatDateTime(capturedAt),
    impressions: publicMetrics.impression_count ?? null,
    likes: publicMetrics.like_count ?? 0,
    reposts: publicMetrics.retweet_count ?? 0,
    replies: publicMetrics.reply_count ?? 0,
    quotes: publicMetrics.quote_count ?? 0,
    bookmarks: publicMetrics.bookmark_count ?? 0,
    url_clicks: nonPublic.url_link_clicks ?? null,
    profile_clicks: nonPublic.user_profile_clicks ?? null,
    source,
    collector_run_id: collectorRunId ?? null,
  };
}

export function toAccountSnapshotRow(user, { socialAccountId, capturedAt, collectorRunId }) {
  const metrics = user.public_metrics ?? {};
  return {
    social_account_id: socialAccountId,
    captured_at: formatDateTime(capturedAt),
    followers: metrics.followers_count ?? 0,
    following: metrics.following_count ?? 0,
    post_count: metrics.tweet_count ?? 0,
    listed: metrics.listed_count ?? null,
    collector_run_id: collectorRunId ?? null,
  };
}

export function resnapshotDue(postedAt, lastCapturedAt, asOf, resnapshotDays) {
  const posted = new Date(postedAt);
  const now = new Date(asOf);
  const ageMs = now - posted;
  if (ageMs < 0) return false;
  const ageHours = ageMs / 3600000;
  if (ageHours > resnapshotDays * 24) return false;
  if (!lastCapturedAt) return true;

  let cadenceHours = 24;
  if (ageHours < 6) cadenceHours = 1;
  else if (ageHours < 24) cadenceHours = 6;
  const last = new Date(lastCapturedAt);
  return now - last >= cadenceHours * 3600000;
}

export function sinceFor({ trackFrom, highWater, overlapHours = 6 }) {
  const from = new Date(trackFrom);
  if (!highWater) return from;
  const since = new Date(new Date(highWater).valueOf() - overlapHours * 3600000);
  return since > from ? since : from;
}

export function chunk(array, n) {
  const out = [];
  for (let i = 0; i < array.length; i += n) out.push(array.slice(i, i + n));
  return out;
}

export function formatDateTime(date) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

export function truncateToMinute(date) {
  const out = new Date(date);
  out.setUTCSeconds(0, 0);
  return out;
}
