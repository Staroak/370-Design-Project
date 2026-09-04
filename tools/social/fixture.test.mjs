// Unit tests for the deterministic fixture provider.
// Run with: node --test "tools/social/**/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateFixture } from './fixtures/generate.mjs';
import { createFixtureProvider } from './lib/provider-fixture.mjs';
import { createXProvider } from './lib/provider-x.mjs';

test('generateFixture is deterministic and has expected account/post coverage', () => {
  const first = generateFixture();
  const second = generateFixture();
  assert.equal(JSON.stringify(first.accounts), JSON.stringify(second.accounts));
  assert.equal(JSON.stringify(first.posts), JSON.stringify(second.posts));
  assert.equal(first.accounts.length, 53);

  const accounts = new Map(first.accounts.map((a) => [a.id, a]));
  const playerIds = first.accounts.filter((a) => a.owner_type === 'player').map((a) => a.id);
  for (const id of playerIds) {
    const posts = first.posts.filter((p) => p.author_id === id);
    assert.ok(posts.length >= 3, accounts.get(id).username);
    assert.ok(posts.some((p) => Date.parse(p.created_at) < Date.parse('2026-08-22T00:00:00Z') || Date.parse(p.created_at) > Date.parse('2026-09-06T23:59:59Z')), accounts.get(id).username);
  }
});

test('fixture metrics are monotonic as asOf advances', async () => {
  const { posts } = generateFixture();
  const post = posts.find((p) => p.author_id === '9000000001');
  const created = Date.parse(post.created_at);
  let previous = -1;
  for (const hours of [1, 6, 24, 72]) {
    const provider = createFixtureProvider({ asOf: new Date(created + hours * 3600000) });
    const result = await provider.lookupTweets([post.id]);
    const impressions = result.data[0].public_metrics.impression_count;
    assert.ok(impressions >= previous);
    previous = impressions;
  }
});

test('userTimeline respects start/end and usage counts returned rows', async () => {
  const provider = createFixtureProvider({ asOf: new Date('2026-09-01T00:00:00Z') });
  const users = await provider.resolveUsers(['mtbtournaments']);
  assert.equal(users.data.length, 1);
  const pages = [];
  for await (const page of provider.userTimeline(users.data[0].id, { startTime: new Date('2026-08-29T00:00:00Z'), endTime: new Date('2026-08-29T23:59:59Z') })) {
    pages.push(page);
  }
  const tweets = pages.flatMap((p) => p.data);
  assert.ok(tweets.length > 0);
  assert.ok(tweets.every((t) => Date.parse(t.created_at) >= Date.parse('2026-08-29T00:00:00Z') && Date.parse(t.created_at) <= Date.parse('2026-08-29T23:59:59Z')));
  assert.equal(provider.usage.postReads, tweets.length);
  assert.equal(provider.usage.userReads, 1 + pages.reduce((sum, p) => sum + (p.includes?.users?.length ?? 0), 0));
});

test('x provider dry-run records a plan without network', async () => {
  const provider = createXProvider({ dryRun: true, bearerToken: 'test' });
  await provider.resolveUsers(['mtbtournaments', 'kjtodo']);
  for await (const _page of provider.searchRecent('conversation_id:123', { startTime: new Date('2026-08-30T00:00:00Z'), endTime: new Date('2026-08-31T00:00:00Z') })) {
    break;
  }
  assert.deepEqual(provider.plan().map((p) => p.endpoint), ['/users/by', '/tweets/search/recent']);
});

