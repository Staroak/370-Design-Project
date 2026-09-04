// Deterministically generates fixture social data for Effloresce.
// Run with: node tools/social/fixtures/generate.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = fileURLToPath(new URL('./effloresce/', import.meta.url));
const SEED_SQL = fileURLToPath(new URL('../../../sql/21_seed_effloresce.sql', import.meta.url));
const ORG = { id: '9000000001', username: 'mtbtournaments', name: 'MTB Tournaments', owner_type: 'org' };
const TRACK_FROM = Date.parse('2026-08-22T00:00:00Z');
const TRACK_UNTIL = Date.parse('2026-09-06T23:59:59Z');

export function generateFixture() {
  const players = parsePlayerAccounts(readFileSync(SEED_SQL, 'utf8'));
  const rand = mulberry32(370);
  const accounts = [
    account(ORG.id, ORG.username, ORG.name, 'org', rand, 18000),
    ...players.map((p, i) => account(String(9000000100 + i), p.handle, p.name, 'player', rand, 550 + tierBoost(i))),
    ...Array.from({ length: 12 }, (_, i) => account(String(9000000200 + i), `valfan${String(i + 1).padStart(2, '0')}`, `VAL Fan ${i + 1}`, 'external', rand, 140 + i * 31)),
  ];

  const byHandle = new Map(accounts.map((a) => [a.username, a]));
  const posts = [];
  const orgPosts = makeOrgPosts(rand);
  posts.push(...orgPosts);

  for (const player of accounts.filter((a) => a.owner_type === 'player')) {
    const count = 2 + Math.floor(rand() * 7);
    for (let i = 0; i < count; i += 1) {
      const tagged = rand() < 0.35;
      const created = between(rand, '2026-08-22T09:00:00Z', '2026-09-05T22:00:00Z');
      const hashtags = tagged && rand() < 0.55 ? ['MTBVAL'] : [];
      const mentions = tagged && hashtags.length === 0 ? [{ username: 'MTBTournaments', id: ORG.id }] : [];
      posts.push(tweet({
        id: snowflake(created, posts.length),
        author_id: player.id,
        created_at: created.toISOString(),
        text: playerText(player.username, tagged, rand),
        hashtags,
        mentions,
        conversation_id: snowflake(created, posts.length),
        has_media: rand() < 0.18,
        base: playerMetrics(rand, player.followers_base),
      }));
    }
    const outsideCount = 1 + Math.floor(rand() * 2);
    for (let i = 0; i < outsideCount; i += 1) {
      const before = rand() < 0.5;
      const created = before
        ? between(rand, '2026-08-15T12:00:00Z', '2026-08-21T22:00:00Z')
        : between(rand, '2026-09-07T08:00:00Z', '2026-09-10T22:00:00Z');
      posts.push(tweet({
        id: snowflake(created, posts.length),
        author_id: player.id,
        created_at: created.toISOString(),
        text: `Queue notes from @${player.username}.`,
        hashtags: [],
        mentions: [],
        conversation_id: snowflake(created, posts.length),
        has_media: false,
        base: playerMetrics(rand, player.followers_base),
      }));
    }
  }

  const externalAccounts = accounts.filter((a) => a.owner_type === 'external');
  for (let i = 0; i < 40; i += 1) {
    const orgPost = orgPosts[Math.floor(rand() * orgPosts.length)];
    const external = externalAccounts[i % externalAccounts.length];
    const created = new Date(Math.min(Date.parse(orgPost.created_at) + (1 + Math.floor(rand() * 36)) * 3600000, TRACK_UNTIL - 3600000));
    const type = rand() < 0.65 ? 'replied_to' : 'quoted';
    const tagged = rand() < 0.25;
    posts.push(tweet({
      id: snowflake(created, posts.length + 5000),
      author_id: external.id,
      created_at: created.toISOString(),
      text: tagged ? 'This Effloresce update is wild @MTBTournaments' : 'Watching this Effloresce thread closely.',
      hashtags: [],
      mentions: tagged ? [{ username: 'MTBTournaments', id: ORG.id }] : [],
      referenced: [{ type, id: orgPost.id }],
      conversation_id: orgPost.id,
      has_media: false,
      base: externalMetrics(rand),
    }));
  }

  posts.sort((a, b) => {
    const byTime = Date.parse(a.created_at) - Date.parse(b.created_at);
    if (byTime !== 0) return byTime;
    return BigInt(a.id) < BigInt(b.id) ? -1 : 1;
  });
  return { accounts, posts };
}

export function writeFixture() {
  const { accounts, posts } = generateFixture();
  mkdirSync(OUT_DIR, { recursive: true });
  writeJson(`${OUT_DIR}accounts.json`, accounts);
  writeJson(`${OUT_DIR}posts.json`, posts);
  const playerPosts = posts.filter((p) => accounts.find((a) => a.id === p.author_id)?.owner_type === 'player');
  const externalPosts = posts.filter((p) => accounts.find((a) => a.id === p.author_id)?.owner_type === 'external');
  writeFileSync(`${OUT_DIR}README.md`, [
    '# Effloresce social fixture',
    '',
    'Deterministic recorded data for `MTB VAL Draft: Effloresce`.',
    '',
    `- Accounts: ${accounts.length} total, 1 org, 40 players, 12 external repliers.`,
    `- Posts: ${posts.length} total, ${posts.filter((p) => p.author_id === ORG.id).length} org, ${playerPosts.length} player, ${externalPosts.length} external.`,
    '- Window: 2026-08-22T00:00:00Z through 2026-09-06T23:59:59Z.',
    '- Metrics are base values; provider-fixture derives visible snapshots from post age and as-of time.',
    '',
  ].join('\n'), 'utf8');
  return { accounts, posts };
}

function parsePlayerAccounts(sql) {
  const re = /INSERT INTO SocialAccount .*?SELECT 'x', '([^']+)', 'https:\/\/x\.com\/[^']+', '([^']+)', 'player'/g;
  const out = [];
  let match;
  while ((match = re.exec(sql))) out.push({ handle: match[1], name: match[2] });
  if (out.length !== 40) throw new Error(`expected 40 player SocialAccount rows, found ${out.length}`);
  return out;
}

function makeOrgPosts(rand) {
  const specs = [
    ['2026-08-22T16:00:00Z', 'Effloresce signups are locked. Full draft reveal soon. #MTBVAL'],
    ['2026-08-23T18:00:00Z', 'Eight captains, forty players, one Effloresce bracket. #MTBVAL'],
    ['2026-08-24T17:30:00Z', 'Draft prep is underway with updated tiers and team sheets.'],
    ['2026-08-25T20:00:00Z', 'Schedule notes for Effloresce weekend are live. #MTBVAL'],
    ['2026-08-26T19:15:00Z', 'Team graphics are queued for the MTB VAL Draft.'],
    ['2026-08-27T21:00:00Z', 'Two days until Effloresce groups. Tag us in your clips.'],
    ['2026-08-28T18:45:00Z', 'Tomorrow: groups at 1 PM, playoffs at 5 PM. #MTBVAL'],
    ['2026-08-29T12:30:00Z', 'Effloresce starts in thirty minutes. #MTBVAL'],
    ['2026-08-29T13:20:00Z', 'Group A opens fast with Team Frausto and Team Jade setting the pace.'],
    ['2026-08-29T14:10:00Z', 'Round two is live. Team Amrenoodle forces overtime. #MTBVAL'],
    ['2026-08-29T15:05:00Z', 'Final group round now. Playoff seeds are moving every map.'],
    ['2026-08-29T17:10:00Z', 'Playoffs are live: four best-of-three series begin. #MTBVAL'],
    ['2026-08-29T18:20:00Z', 'Team Todo survives the quarterfinal in three maps.'],
    ['2026-08-29T19:00:00Z', 'Semifinals are set for Sunday. Effloresce keeps delivering.'],
    ['2026-08-30T12:45:00Z', 'Championship Sunday starts soon. #MTBVAL'],
    ['2026-08-30T13:35:00Z', 'Team Amrenoodle takes map one in the first semifinal.'],
    ['2026-08-30T14:20:00Z', 'Team Meilizzz moves to finals with a clean semifinal.'],
    ['2026-08-30T15:05:00Z', 'Grand finals loading: Team Amrenoodle vs Team Meilizzz. #MTBVAL'],
    ['2026-08-30T16:00:00Z', 'Team Amrenoodle are your Effloresce champions. #MTBVAL'],
    ['2026-08-31T18:00:00Z', 'Final standings and VOD links are posted for Effloresce.'],
    ['2026-09-01T17:00:00Z', 'Top clips from the MTB VAL Draft are now in review. #MTBVAL'],
    ['2026-09-02T19:00:00Z', 'Thank you to every player and viewer who made Effloresce happen.'],
    ['2026-09-04T18:30:00Z', 'Post-event stat pack is being finalized. #MTBVAL'],
    ['2026-09-05T20:00:00Z', 'Effloresce archive closes tomorrow. Keep sending clips.'],
  ];
  return specs.map(([iso, text], i) => {
    const created = new Date(iso);
    const id = snowflake(created, i);
    return tweet({
      id,
      author_id: ORG.id,
      created_at: iso,
      text,
      hashtags: text.includes('#MTBVAL') ? ['MTBVAL'] : [],
      mentions: [],
      conversation_id: id,
      has_media: i % 3 === 0,
      base: orgMetrics(rand),
    });
  });
}

function tweet(input) {
  return {
    id: String(input.id),
    author_id: String(input.author_id),
    created_at: input.created_at,
    text: input.text,
    lang: 'en',
    hashtags: input.hashtags ?? [],
    mentions: input.mentions ?? [],
    referenced: input.referenced ?? [],
    conversation_id: String(input.conversation_id),
    has_media: Boolean(input.has_media),
    base: input.base,
  };
}

function account(id, username, name, ownerType, rand, followersBase) {
  return {
    id,
    username,
    name,
    followers_base: Math.max(20, Math.round(followersBase * (0.8 + rand() * 0.5))),
    following: 50 + Math.floor(rand() * 420),
    tweet_count: 500 + Math.floor(rand() * 9000),
    owner_type: ownerType,
  };
}

function orgMetrics(rand) {
  return metricSet(rand, 2000, 40000);
}

function playerMetrics(rand, followers) {
  const high = Math.min(15000, Math.max(500, followers * (4 + rand() * 10)));
  return metricSet(rand, 200, high);
}

function externalMetrics(rand) {
  return metricSet(rand, 60, 1800);
}

function metricSet(rand, min, max) {
  const impressions = Math.round(logRange(rand, min, max));
  return {
    impressions,
    likes: Math.round(impressions * (0.015 + rand() * 0.08)),
    reposts: Math.round(impressions * (0.002 + rand() * 0.018)),
    replies: Math.round(impressions * (0.001 + rand() * 0.012)),
    quotes: Math.round(impressions * (0.001 + rand() * 0.01)),
    bookmarks: Math.round(impressions * (0.001 + rand() * 0.015)),
  };
}

function playerText(handle, tagged, rand) {
  const base = [
    `Scrim notes are done for @${handle}.`,
    `Locked for Effloresce weekend.`,
    `Need one more clean pistol round.`,
    `Draft team vibes are good today.`,
  ][Math.floor(rand() * 4)];
  if (!tagged) return base;
  return rand() < 0.5 ? `${base} #MTBVAL` : `${base} @MTBTournaments`;
}

function tierBoost(i) {
  return [3500, 5500, 1700, 600, 1100][i % 5];
}

function between(rand, start, end) {
  const lo = Date.parse(start);
  const hi = Date.parse(end);
  return new Date(lo + Math.floor(rand() * (hi - lo)));
}

function snowflake(date, offset) {
  const base = BigInt(date.getTime() - TRACK_FROM) * 1000n;
  return String(1800000000000000000n + base + BigInt(offset));
}

function logRange(rand, min, max) {
  return Math.exp(Math.log(min) + rand() * (Math.log(max) - Math.log(min)));
}

function mulberry32(seed) {
  return function next() {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { accounts, posts } = writeFixture();
    console.log(`wrote ${accounts.length} accounts and ${posts.length} posts`);
  } catch (err) {
    console.error(err?.stack ?? err);
    process.exitCode = 1;
  }
}
