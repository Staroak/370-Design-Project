// Unit tests for pure social ingest helpers.
// Run with: node --test "tools/social/**/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classify,
  estimateCost,
  formatDateTime,
  normalizeHandle,
  normalizeHashtag,
  postTypeOf,
  resnapshotDue,
  sinceFor,
  toPostSnapshotRow,
  toSocialPostRow,
} from './lib/ingest.mjs';

test('normalizes handles and hashtags', () => {
  assert.equal(normalizeHandle('@MTBTournaments'), 'mtbtournaments');
  assert.equal(normalizeHandle('https://x.com/kjtodo?s=21'), 'kjtodo');
  assert.equal(normalizeHandle('x.com/KJtodo/'), 'kjtodo');
  assert.equal(normalizeHandle('https://twitter.com/Foo/status/1'), 'foo');
  assert.equal(normalizeHashtag('#MTBVAL'), 'mtbval');
});

test('postTypeOf reads referenced tweet type precedence', () => {
  assert.equal(postTypeOf({ referenced_tweets: [{ type: 'retweeted', id: '1' }] }), 'repost');
  assert.equal(postTypeOf({ referenced_tweets: [{ type: 'quoted', id: '1' }] }), 'quote');
  assert.equal(postTypeOf({ referenced_tweets: [{ type: 'replied_to', id: '1' }] }), 'reply');
  assert.equal(postTypeOf({}), 'post');
});

test('classify applies each rule and precedence', () => {
  const ctx = {
    tournamentId: 7,
    trackFrom: new Date('2026-08-22T00:00:00Z'),
    trackUntil: new Date('2026-09-06T23:59:59Z'),
    hashtags: new Set(['mtbval']),
    orgHandles: new Set(['mtbtournaments']),
    orgAccountIds: new Set(['org']),
    participantAccountIds: new Set(['player']),
    orgPostIds: new Set(['post1']),
    orgConversationIds: new Set(['conv1']),
  };
  const base = { id: 'x', author_id: 'external', created_at: '2026-08-30T12:00:00Z', entities: {}, referenced_tweets: [] };
  assert.deepEqual(classify({ ...base, created_at: '2026-08-01T00:00:00Z', author_id: 'org', entities: { hashtags: [{ tag: 'MTBVAL' }] } }, ctx), { tournamentId: null, attribution: null });
  assert.equal(classify({ ...base, author_id: 'org', entities: { hashtags: [{ tag: 'MTBVAL' }] } }, ctx).attribution, 'org');
  assert.equal(classify({ ...base, entities: { hashtags: [{ tag: 'MTBVAL' }], mentions: [{ username: 'MTBTournaments' }] }, conversation_id: 'conv1' }, ctx).attribution, 'hashtag');
  assert.equal(classify({ ...base, entities: { mentions: [{ username: 'MTBTournaments' }] }, conversation_id: 'conv1' }, ctx).attribution, 'mention');
  assert.equal(classify({ ...base, conversation_id: 'conv1', author_id: 'player' }, ctx).attribution, 'conversation');
  assert.equal(classify({ ...base, referenced_tweets: [{ type: 'quoted', id: 'post1' }] }, ctx).attribution, 'conversation');
  assert.equal(classify({ ...base, author_id: 'player' }, ctx).attribution, 'window');
  assert.deepEqual(classify(base, ctx), { tournamentId: null, attribution: null });
});

test('estimateCost matches X pay-per-use pricing', () => {
  assert.equal(estimateCost({ postReads: 1330, userReads: 410, ownedReads: 0 }), 10.75);
});

test('resnapshotDue follows post-age cadence', () => {
  assert.equal(resnapshotDue('2026-08-30T10:00:00Z', null, '2026-08-30T11:00:00Z', 7), true);
  assert.equal(resnapshotDue('2026-08-30T10:00:00Z', '2026-08-30T10:30:00Z', '2026-08-30T11:00:00Z', 7), false);
  assert.equal(resnapshotDue('2026-08-30T10:00:00Z', '2026-08-30T10:00:00Z', '2026-08-30T11:00:00Z', 7), true);
  assert.equal(resnapshotDue('2026-08-30T00:00:00Z', '2026-08-30T04:00:00Z', '2026-08-30T12:00:00Z', 7), true);
  assert.equal(resnapshotDue('2026-08-29T00:00:00Z', '2026-08-30T00:00:00Z', '2026-08-31T00:00:00Z', 7), true);
  assert.equal(resnapshotDue('2026-08-20T00:00:00Z', '2026-08-21T00:00:00Z', '2026-08-30T00:00:00Z', 7), false);
});

test('sinceFor applies high-water overlap and clamps to trackFrom', () => {
  const trackFrom = new Date('2026-08-22T00:00:00Z');
  assert.equal(sinceFor({ trackFrom, highWater: null }).toISOString(), '2026-08-22T00:00:00.000Z');
  assert.equal(sinceFor({ trackFrom, highWater: new Date('2026-08-30T12:00:00Z') }).toISOString(), '2026-08-30T06:00:00.000Z');
  assert.equal(sinceFor({ trackFrom, highWater: new Date('2026-08-22T04:00:00Z') }).toISOString(), '2026-08-22T00:00:00.000Z');
});

test('row mapping produces SocialPost and snapshot shapes', () => {
  const tweet = {
    id: '123',
    author_id: 'u1',
    author_username: 'KJtodo',
    created_at: '2026-08-30T12:34:56Z',
    text: 'gg @MTBTournaments',
    lang: 'en',
    conversation_id: '100',
    referenced_tweets: [{ type: 'replied_to', id: '99' }, { type: 'quoted', id: '77' }],
    entities: { mentions: [{ username: 'MTBTournaments' }], hashtags: [] },
    attachments: { media_keys: ['m1'] },
    public_metrics: { impression_count: 10, like_count: 2, retweet_count: 1, reply_count: 3, quote_count: 4, bookmark_count: 5 },
    non_public_metrics: { url_link_clicks: 6, user_profile_clicks: 7 },
  };
  const post = toSocialPostRow(tweet, 12, { tournamentId: 7, attribution: 'mention' }, new Set(['mtbtournaments']));
  assert.equal(post.social_account_id, 12);
  assert.equal(post.platform_post_id, '123');
  assert.equal(post.post_type, 'quote');
  assert.equal(post.in_reply_to_post_id, '99');
  assert.equal(post.quoted_post_id, '77');
  assert.equal(post.posted_at, '2026-08-30 12:34:56');
  assert.equal(post.url, 'https://x.com/kjtodo/status/123');
  assert.equal(post.has_media, 1);
  assert.equal(post.mentions_org, 1);

  assert.equal(formatDateTime(new Date('2026-08-30T12:34:56Z')), '2026-08-30 12:34:56');
  const snap = toPostSnapshotRow(tweet, { socialPostId: 1, capturedAt: new Date('2026-08-31T00:00:00Z'), source: 'owner', collectorRunId: 2 });
  assert.equal(snap.url_clicks, 6);
  assert.equal(snap.profile_clicks, 7);
  const publicSnap = toPostSnapshotRow({ ...tweet, non_public_metrics: undefined }, { socialPostId: 1, capturedAt: new Date('2026-08-31T00:00:00Z'), source: 'public', collectorRunId: 2 });
  assert.equal(publicSnap.url_clicks, null);
  assert.equal(publicSnap.profile_clicks, null);
});
