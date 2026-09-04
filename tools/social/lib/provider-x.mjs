// X API v2 provider for the social collector.
// Live use requires env tokens; dry-run records a plan and performs no network.
import { getEnv, ownedHandles } from './env.mjs';

const BASE = 'https://api.x.com/2';
const TWEET_FIELDS = 'created_at,public_metrics,entities,referenced_tweets,conversation_id,lang,attachments,in_reply_to_user_id';
const USER_FIELDS = 'public_metrics,name,username';

export class XProvider {
  name = 'x_api';
  usage = { requests: 0, postReads: 0, userReads: 0, ownedReads: 0 };

  constructor({ dryRun = false, bearerToken = getEnv('X_BEARER_TOKEN'), asOf = new Date(), ownedAccountIds = new Set() } = {}) {
    this.dryRun = dryRun;
    this.bearerToken = bearerToken;
    this.asOf = new Date(asOf);
    this._plan = [];
    this.ownedAccountIds = new Set([...ownedAccountIds].map(String));
    this.ownedHandles = ownedHandles();
    this.ownerMode = Boolean(getEnv('X_CLIENT_ID') && getEnv('X_CLIENT_SECRET') && getEnv('X_REFRESH_TOKEN'));
    if (!this.dryRun && !this.bearerToken) throw new Error('X_BEARER_TOKEN is required for provider x');
  }

  plan() {
    return [...this._plan];
  }

  async resolveUsers(handles) {
    const usernames = handles.map((h) => String(h).replace(/^@/, '').toLowerCase()).filter(Boolean);
    const params = { usernames: usernames.join(','), 'user.fields': USER_FIELDS };
    if (this.dryRun) return this._record('/users/by', params, usernames.length, { data: [] });
    const body = await this._get('/users/by', params);
    this.usage.userReads += body.data?.length ?? 0;
    return body;
  }

  userTimeline(userId, { startTime, endTime }) {
    const owned = this.ownerMode && this.ownedAccountIds.has(String(userId)) && withinOwnerMetricWindow(startTime, this.asOf);
    return this._paged(`/users/${userId}/tweets`, timelineParams(startTime, endTime, owned), true);
  }

  mentions(userId, { startTime, endTime }) {
    return this._paged(`/users/${userId}/mentions`, timelineParams(startTime, endTime), true);
  }

  quoteTweets(tweetId) {
    return this._paged(`/tweets/${tweetId}/quote_tweets`, timelineParams(), true);
  }

  searchRecent(query, { startTime, endTime }) {
    return this._paged('/tweets/search/recent', { ...timelineParams(startTime, endTime), query }, true);
  }

  async lookupTweets(ids, { owned = false } = {}) {
    const params = {
      ids: ids.join(','),
      'tweet.fields': owned && this.ownerMode ? `${TWEET_FIELDS},non_public_metrics,organic_metrics` : TWEET_FIELDS,
    };
    if (this.dryRun) return this._record('/tweets', params, ids.length, { data: [] });
    const body = await this._get('/tweets', params);
    this._countTweets(body.data ?? []);
    return body;
  }

  async *_paged(endpoint, baseParams, countTweets) {
    let token = null;
    do {
      const params = token ? { ...baseParams, pagination_token: token } : baseParams;
      if (this.dryRun) {
        this._record(endpoint, params, 100, null);
        yield { data: [], includes: {}, meta: {} };
        return;
      }
      const body = await this._get(endpoint, params);
      if (countTweets) this._countTweets(body.data ?? []);
      this.usage.userReads += body.includes?.users?.length ?? 0;
      yield body;
      token = body.meta?.next_token ?? null;
    } while (token);
  }

  _record(endpoint, params, estimatedReads, response) {
    this._plan.push({ endpoint, params, estimatedReads });
    if (response) return response;
    return undefined;
  }

  _countTweets(tweets) {
    for (const tweet of tweets) {
      if (this.ownerMode && (this.ownedAccountIds.has(String(tweet.author_id)) || this.ownedHandles.has(String(tweet.author_username ?? '').toLowerCase()))) this.usage.ownedReads += 1;
      else this.usage.postReads += 1;
    }
  }

  async _get(endpoint, params) {
    this.usage.requests += 1;
    // verify against docs.x.com before first live run
    const url = new URL(`${BASE}${endpoint}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    }
    return this._fetchWithRetry(url, { headers: { Authorization: `Bearer ${await this._bearer()}` } });
  }

  async _bearer() {
    if (!this.ownerMode) return this.bearerToken;
    if (this.userAccessToken) return this.userAccessToken;
    const clientId = getEnv('X_CLIENT_ID');
    const clientSecret = getEnv('X_CLIENT_SECRET');
    const refreshToken = getEnv('X_REFRESH_TOKEN');
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken });
    const res = await fetch(`${BASE}/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body,
    });
    if (!res.ok) throw new Error(`X OAuth refresh failed: ${res.status} ${(await res.text()).slice(0, 500)}`);
    const json = await res.json();
    this.userAccessToken = json.access_token;
    return this.userAccessToken;
  }

  async _fetchWithRetry(url, options) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const res = await fetch(url, options);
      if (res.ok) return res.json();
      const body = await res.text();
      if (res.status === 429 && attempt === 0) {
        const reset = Number(res.headers.get('x-rate-limit-reset') ?? 0) * 1000;
        const wait = Math.min(15 * 60 * 1000, Math.max(1000, reset - Date.now()));
        await sleep(wait);
        continue;
      }
      if (res.status >= 500 && attempt < 2) {
        await sleep(attempt === 0 ? 2000 : 8000);
        continue;
      }
      throw new Error(`X API ${res.status}: ${body.slice(0, 500)}`);
    }
    throw new Error('X API retry limit reached');
  }
}

export function createXProvider(options = {}) {
  return new XProvider(options);
}

function timelineParams(startTime, endTime, ownerMetrics = false) {
  return {
    max_results: 100,
    start_time: startTime ? new Date(startTime).toISOString() : undefined,
    end_time: endTime ? new Date(endTime).toISOString() : undefined,
    'tweet.fields': ownerMetrics ? `${TWEET_FIELDS},non_public_metrics,organic_metrics` : TWEET_FIELDS,
    expansions: 'author_id',
    'user.fields': USER_FIELDS,
  };
}

function withinOwnerMetricWindow(startTime, asOf) {
  if (!startTime) return true;
  return asOf - new Date(startTime) <= 30 * 86400000;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
