import test from 'node:test';
import assert from 'node:assert/strict';

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};

const d = await import('./data.js');

const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const VALORANT_RANKS = ['Diamond 2', 'Diamond 3', 'Ascendant 1', 'Ascendant 2', 'Ascendant 3', 'Immortal 1', 'Immortal 2', 'Immortal 3', 'Radiant'];
const TFT_RANKS = ['Master', 'Grandmaster', 'Challenger'];
const ROCKET_LEAGUE_RANKS = ['Grand Champion 2', 'Grand Champion 3', 'Supersonic Legend'];

test('every player has a rank, a quote and a short description', () => {
  const ids = Object.keys(d.PLAYERS).map(Number);
  for (const id of ids) {
    assert.ok(d.PLAYER_PROFILES[id], `player ${id} has no seeded profile`);
    const profile = d.playerProfile(id);
    for (const key of ['rank', 'quote', 'bio']) {
      assert.equal(typeof profile[key], 'string');
      assert.ok(profile[key].trim(), `player ${id} has an empty ${key}`);
    }
    assert.ok(profile.quote.length <= 90, `player ${id} quote is ${profile.quote.length} characters`);
    assert.ok(profile.bio.length <= 140, `player ${id} bio is ${profile.bio.length} characters`);
    const ranks = id <= 46 ? VALORANT_RANKS : id <= 54 ? TFT_RANKS : ROCKET_LEAGUE_RANKS;
    assert.ok(ranks.includes(profile.rank), `player ${id} has rank ${profile.rank}`);
  }
  const quotes = new Set(ids.map((id) => d.playerProfile(id).quote));
  const bios = new Set(ids.map((id) => d.playerProfile(id).bio));
  assert.equal(quotes.size, ids.length);
  assert.equal(bios.size, ids.length);
  assert.deepEqual(d.playerProfile(9999), { rank: '', quote: '', bio: '' });
});

test('team logos store, clear and reject junk', () => {
  assert.equal(d.teamLogo(1), '');
  assert.deepEqual(d.setTeamLogo(1, LOGO), { ok: true });
  assert.equal(d.teamLogo(1), LOGO);
  assert.equal(JSON.parse(storage.get('star-tournaments-demo-v2')).teamLogos['1'], LOGO);
  assert.deepEqual(d.setTeamLogo(1, ''), { ok: true });
  assert.equal(d.teamLogo(1), '');
  const junk = d.setTeamLogo(1, 'not-an-image');
  assert.equal(junk.ok, false);
  assert.ok(junk.error && typeof junk.error === 'string');
  assert.equal(d.teamLogo(1), '');
  const missing = d.setTeamLogo(999, LOGO);
  assert.equal(missing.ok, false);
  assert.equal(missing.error, 'team not found');
});

test('a profile edit survives a reload and a blank clears the field', async () => {
  const seeded = d.playerProfile(5);
  assert.equal(d.savePlayerEdit(5, { ...d.playerProfile(5), ign: d.PLAYERS[5][0], jersey: d.PLAYERS[5][2], quote: '  I said it once and I will say it again.  ' }).ok, true);
  assert.equal(d.playerProfile(5).quote, 'I said it once and I will say it again.');
  assert.equal(d.playerProfile(5).rank, seeded.rank);
  assert.equal(JSON.parse(storage.get('star-tournaments-demo-v2')).playerEdits['5'].quote, 'I said it once and I will say it again.');
  const reloaded = await import('./data.js?profile-reload');
  assert.equal(reloaded.playerProfile(5).quote, 'I said it once and I will say it again.');
  assert.equal(reloaded.playerProfile(5).bio, seeded.bio);
  assert.equal(d.savePlayerEdit(5, { ...d.playerProfile(5), ign: d.PLAYERS[5][0], jersey: d.PLAYERS[5][2], bio: '' }).ok, true);
  assert.equal(d.playerProfile(5).bio, '');
  const cleared = await import('./data.js?profile-cleared');
  assert.equal(cleared.playerProfile(5).bio, '');
  assert.equal(cleared.playerProfile(5).rank, seeded.rank);
  assert.equal(d.savePlayerEdit(5, { ...seeded, ign: d.PLAYERS[5][0], jersey: d.PLAYERS[5][2] }).ok, true);
  assert.deepEqual(d.playerProfile(5), seeded);
});
