import test from 'node:test';
import assert from 'node:assert/strict';
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};

const {
  detailsRows,
  DETAILS_COLUMNS,
  saveDetails,
  scheduleRowsFor,
  TOURNAMENT_SCHEDULE_COLUMNS,
  teamRowsFor,
  entrantRowsFor,
  scheduleRows,
  teamRows,
  TEAM_COLUMNS,
  playerRows,
  playerColumns,
  teamOptions,
  saveSchedule,
  saveTeams,
  savePlayers,
  eventTeamColumns,
  eventTeamRows,
  saveEventTeams,
} = await import('./site-admin.js');
const { TEAMS, MATCHES, PLAYERS, TEAM_META, PLAYER_PROFILES, matchesFor, tournament, setPlayerAvatar, playerAvatar, playerIdByIgn, createTournament, teamLogo } = await import('./data.js');

const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function diff(row, field, value) {
  return {
    updated: [{ rid: String(row.id), before: row, after: { ...row, [field]: value }, changes: { [field]: [row[field], value] } }],
    added: [],
    removed: [],
  };
}

test('scheduleRows includes every match with full session names', () => {
  const rows = scheduleRows();
  assert.equal(rows.length, MATCHES.length);
  const ids = new Set(MATCHES.filter((m) => m.t === 'CC').map((m) => m.id));
  const sessions = rows.filter((row) => ids.has(row.id)).map((row) => row.session);
  for (const label of ['GRAND FINAL', 'SEMIFINAL 1', 'QUARTERFINAL 1']) assert.ok(sessions.includes(label));
  for (const row of rows) assert.equal(typeof row.id, 'number');
});

test('teamRows counts every team and rostered player', () => {
  const rows = teamRows();
  assert.equal(rows.length, Object.keys(TEAMS).length);
  assert.equal(rows.reduce((sum, row) => sum + row.players, 0), Object.values(PLAYERS).filter((p) => p[1] > 0).length);
});

test('playerRows distinguishes solo competitors from team players', () => {
  const rows = playerRows();
  const solo = rows.find((row) => row.id === 47);
  assert.equal(solo.teamId, 0);
  assert.deepEqual(teamOptions()[0], { value: 0, label: 'Solo competitor' });
  assert.equal(solo.jersey, null);
  const player = rows.find((row) => row.id === 1);
  assert.equal(player.jersey, 1);
  assert.equal(player.teamId, 1);
});

test('saveTeams renames a team and reports duplicate names', () => {
  const result = saveTeams(diff(teamRows().find((row) => row.id === 1), 'name', 'QA Renamed Team'));
  assert.equal(result.ok, true);
  assert.equal(TEAMS[1], 'QA Renamed Team');
  const duplicate = saveTeams(diff(teamRows().find((row) => row.id === 2), 'name', 'QA Renamed Team'));
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.errors['2'], /already in use/);
  assert.ok(Array.isArray(duplicate.rows));
});

test('savePlayers rejects invalid jerseys and saves IGN changes', () => {
  const row = playerRows().find((entry) => entry.id === 1);
  const invalid = savePlayers(diff(row, 'jersey', 0));
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors['1']);
  const result = savePlayers(diff(row, 'ign', 'QA Player#one'));
  assert.equal(result.ok, true);
  assert.equal(PLAYERS[1][0], 'QA Player#one');
});

test('player rows carry photos and savePlayers stores them', () => {
  const row = playerRows().find((entry) => entry.id === 1);
  const result = savePlayers(diff(row, 'avatar', PHOTO));
  assert.equal(result.ok, true);
  assert.equal(result.rows.find((entry) => entry.id === 1).avatar, PHOTO);
  assert.equal(playerAvatar(1), PHOTO);
  assert.equal(JSON.parse(storage.get('star-tournaments-demo-v2')).playerAvatars['1'], PHOTO);
  const invalid = savePlayers(diff(row, 'avatar', 'not an image'));
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors['1']);
  const cleared = savePlayers(diff(result.rows.find((entry) => entry.id === 1), 'avatar', ''));
  assert.equal(cleared.ok, true);
  assert.equal(playerAvatar(1), '');
  assert.equal(cleared.rows.find((entry) => entry.id === 1).avatar, '');
  const setItem = globalThis.localStorage.setItem;
  try {
    globalThis.localStorage.setItem = () => { throw new Error('quota exceeded'); };
    assert.equal(setPlayerAvatar(1, PHOTO).error, 'browser storage is full, remove a photo and try again');
    assert.equal(playerAvatar(1), '');
    globalThis.localStorage.setItem = setItem;
    assert.equal(setPlayerAvatar(1, PHOTO).ok, true);
    globalThis.localStorage.setItem = () => { throw new Error('quota exceeded'); };
    assert.equal(setPlayerAvatar(1, '').ok, false);
    assert.equal(playerAvatar(1), PHOTO);
  } finally {
    globalThis.localStorage.setItem = setItem;
    setPlayerAvatar(1, '');
  }
});

test('team and player social links round trip through the sheets', async () => {
  const keys = ['twitch', 'instagram', 'twitter'];
  for (const columns of [TEAM_COLUMNS, playerColumns()]) {
    for (const key of keys) {
      const column = columns.find((entry) => entry.key === key);
      assert.equal(column.type, 'link');
      assert.ok(!column.required);
      assert.equal(column.validate(''), null);
      assert.ok(column.validate('<link>'));
    }
  }
  assert.equal(teamRows().find((row) => row.id === 1).twitch, 'twitch.tv/tripletsahurs');
  assert.equal(playerRows().find((row) => row.id === 42).twitch, 'twitch.tv/jarebeartv');
  for (const [rows, save, id, storedKey, getter] of [
    [teamRows, saveTeams, 1, 'teamEdits', 'teamSocials'],
    [playerRows, savePlayers, 42, 'playerEdits', 'playerSocials'],
  ]) {
    for (const key of keys) {
      const original = rows().find((row) => row.id === id);
      const changed = save(diff(original, key, '  example.com/changed  '));
      assert.equal(changed.ok, true);
      assert.equal(changed.rows.find((row) => row.id === id)[key], 'example.com/changed');
      assert.equal(rows().find((row) => row.id === id)[key], 'example.com/changed');
      assert.equal(JSON.parse(storage.get('star-tournaments-demo-v2'))[storedKey][id][key], 'example.com/changed');
      const reloaded = await import(`./data.js?social-${storedKey}-${key}`);
      assert.equal(reloaded[getter](id)[key], 'example.com/changed');
      const invalid = save(diff(rows().find((row) => row.id === id), key, '<link>'));
      assert.equal(invalid.ok, false);
      assert.ok(invalid.errors[String(id)]);
      const cleared = save(diff(rows().find((row) => row.id === id), key, ''));
      assert.equal(cleared.ok, true);
      assert.equal(cleared.rows.find((row) => row.id === id)[key], '');
      const clearedReload = await import(`./data.js?social-cleared-${storedKey}-${key}`);
      assert.equal(clearedReload[getter](id)[key], '');
      if (getter === 'playerSocials') assert.ok(!Object.hasOwn(clearedReload.PLAYER_SOCIALS[id], key));
      assert.equal(save(diff(rows().find((row) => row.id === id), key, original[key])).ok, true);
    }
  }
  const team = { name: 'Social Team', captain: 'Captain', founded: 'SEP 19 2026', region: 'NA', twitch: 'twitch.tv/newteam' };
  const player = { ign: 'Social Player', teamId: 0, twitter: 'twitter.com/newplayer' };
  const add = (row) => ({ updated: [], added: [{ rid: 'new-social', row }], removed: [] });
  for (const [save, row] of [[saveTeams, team], [savePlayers, player]]) {
    const invalid = save(add({ ...row, instagram: '<bad>' }));
    assert.equal(invalid.ok, false);
    assert.ok(invalid.errors['new-social']);
    assert.equal(save(add(row)).ok, true);
  }
  const teamId = teamRows().find((row) => row.name === team.name).id;
  const pid = playerRows().find((row) => row.ign === player.ign).id;
  const reloaded = await import('./data.js?social-created');
  assert.equal(reloaded.teamSocials(teamId).twitch, team.twitch);
  assert.equal(reloaded.playerSocials(pid).twitter, player.twitter);
  assert.deepEqual(reloaded.playerSocials(-1), { twitch: '', instagram: '', twitter: '' });
  assert.deepEqual(reloaded.teamSocials(-1), { twitch: '', instagram: '', twitter: '' });
  assert.equal(reloaded.hasSocials(reloaded.playerSocials(-1)), false);
});

test('social links escape attributes and render unsafe handles as text', async () => {
  const { socialLinks } = await import('./ui-kit.js');
  assert.equal(socialLinks({}), '');
  const html = socialLinks({ twitch: 'twitch.tv/test?a=1&b=2', instagram: 'https://instagram.com/test', twitter: 'HTTP://x.com/test' }, { label: 'Team "one"', size: 12 });
  assert.match(html, /href="https:\/\/twitch.tv\/test\?a=1&amp;b=2"/);
  assert.match(html, /href="https:\/\/instagram.com\/test"/);
  assert.match(html, /href="HTTP:\/\/x.com\/test"/);
  assert.match(html, /aria-label="Team &quot;one&quot;"/);
  assert.equal((html.match(/rel="noopener noreferrer"/g) || []).length, 3);
  for (const value of ['bad link', 'bad"link', "bad'link", 'bad\nlink']) {
    assert.doesNotMatch(socialLinks({ twitch: value }), /<a\b/);
  }
  assert.match(socialLinks({ twitch: '<bad "link">' }), /&lt;bad &quot;link&quot;&gt;/);
  assert.doesNotMatch(socialLinks({ twitch: 'javascript:alert(1)' }), /href="javascript:/);
});

test('team rows carry the leader photo as a derived column', () => {
  const team = teamRows()[0];
  assert.equal(saveTeams(diff(team, 'captain', PLAYERS[1][0])).ok, true);
  const pid = playerIdByIgn(TEAM_META[1].captain);
  assert.ok(pid);
  assert.equal(setPlayerAvatar(pid, PHOTO).ok, true);
  assert.equal(teamRows()[0].leaderPhoto, PHOTO);
  assert.deepEqual(TEAM_COLUMNS[1], { key: 'leaderPhoto', label: 'Leader', type: 'image', width: 92, readOnly: true, derived: true });
  assert.equal(setPlayerAvatar(pid, '').ok, true);
  assert.equal(saveTeams(diff(teamRows()[0], 'captain', team.captain)).ok, true);
});

test('saveSchedule saves a time and rejects an empty time', () => {
  const row = scheduleRows()[0];
  const result = saveSchedule(diff(row, 'time', '9:30 PM PT'));
  assert.equal(result.ok, true);
  assert.equal(MATCHES.find((m) => m.id === row.id).time, '9:30 PM PT');
  assert.equal(saveSchedule(diff(scheduleRows().find((entry) => entry.id === row.id), 'time', '')).ok, false);
});

const added = (row) => ({ updated: [], added: [{ rid: 'new-1', row }], removed: [] });

test('saveTeams creates a team and rejects a duplicate name', () => {
  const before = teamRows().length;
  const row = { name: 'QA Created Team', captain: 'qa_captain', founded: 'SEP 19 2026', region: 'NA', isNew: true };
  assert.equal(saveTeams(added(row)).ok, true);
  const id = Number(Object.keys(TEAMS).find((key) => TEAMS[key] === row.name));
  assert.ok(id > 8);
  assert.equal(teamRows().length, before + 1);
  assert.ok(teamOptions().some((option) => option.value === id && option.label === row.name));
  const duplicate = saveTeams(added(row));
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.errors['new-1'], /already in use/);
  assert.match(saveTeams(added({ ...row, name: row.name.toLowerCase() })).errors['new-1'], /already in use/);
});

test('savePlayers creates team and solo players and rejects occupied jerseys and unknown teams', () => {
  assert.equal(savePlayers(added({ ign: 'QA Player#new', teamId: 2, jersey: 42 })).ok, true);
  assert.ok(Object.values(PLAYERS).some((p) => p[0] === 'QA Player#new' && p[1] === 2 && p[2] === 42));
  const duplicate = savePlayers(added({ ign: 'QA Player#duplicate', teamId: 2, jersey: 42 }));
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.errors['new-1'], /already taken/);
  assert.equal(savePlayers(added({ ign: 'QA Solo#new', teamId: 0, jersey: null })).ok, true);
  assert.deepEqual(Object.values(PLAYERS).find((p) => p[0] === 'QA Solo#new'), ['QA Solo#new', 0, 0]);
  assert.match(savePlayers(added({ ign: 'QA Player#missing', teamId: 999, jersey: 42 })).errors['new-1'], /team not found/);
  assert.match(savePlayers(added({ ign: 'qa player#NEW', teamId: 0 })).errors['new-1'], /ign already in use/);
  for (const jersey of [0, 100, 1.5]) {
    assert.match(savePlayers(added({ ign: 'QA Player#badjersey', teamId: 2, jersey })).errors['new-1'], /jersey must be 1 to 99/);
  }
});


test('details rows have the required order and derived locks', () => {
  const rows = detailsRows('CC');
  assert.deepEqual(rows.map((row) => row.id), ['name', 'prize', 'dates', 'note', 'championMeta', 'championPrize', 'game', 'format', 'status', 'champion', 'teams']);
  for (const id of ['game', 'format', 'status', 'champion', 'teams']) {
    assert.equal(rows.find((row) => row.id === id).locked, true);
  }
  assert.equal(rows.find((row) => row.id === 'championMeta').locked, false);
  assert.equal(detailsRows('FI').find((row) => row.id === 'championMeta').locked, true);
  const value = DETAILS_COLUMNS[1];
  assert.equal(value.validate('', rows[0]), 'required');
  assert.match(value.validate('<name>', rows[0]), /no < or >/);
  assert.match(value.validate('abc', rows[1]), /whole number/);
});

test('saveDetails saves a prize and reports invalid values by row id', () => {
  const row = detailsRows('CC').find((entry) => entry.id === 'prize');
  assert.equal(saveDetails('CC', diff(row, 'value', '6,000')).ok, true);
  assert.equal(tournament('CC').prize, '6,000');
  const invalid = saveDetails('CC', diff(row, 'value', 'abc'));
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.prize);
  assert.equal(tournament('CC').prize, '6,000');
});

test('tournament schedules omit the event column', () => {
  const rows = scheduleRowsFor('CC');
  assert.equal(rows.length, matchesFor('CC').length);
  assert.ok(rows.every((row) => !('event' in row)));
  assert.ok(TOURNAMENT_SCHEDULE_COLUMNS.every((column) => column.key !== 'event'));
});

test('tournament teams follow field order and solo entrants are unique', () => {
  assert.equal(teamRowsFor('CC').length, 8);
  assert.deepEqual(teamRowsFor('CC').map((row) => row.id), [...new Set(matchesFor('CC').flatMap((m) => m.sides.map(([id]) => id)))]);
  assert.deepEqual(teamRowsFor('SS').map((row) => row.id), tournament('SS').field);
  assert.equal(detailsRows('CC').find((row) => row.id === 'teams').value, teamRowsFor('CC').map((row) => row.name).join(', '));
  assert.equal(entrantRowsFor('TF').length, 8);
  assert.equal(entrantRowsFor('CC').length, 0);
  for (const code of ['TF', 'RL']) {
    const igns = matchesFor(code).flatMap((m) => (m.lobby || m.solo || []).map(([ign]) => ign));
    assert.deepEqual(entrantRowsFor(code), [...new Set(igns)].map((ign) => ({ id: ign, ign })));
  }
});

test('the tournament teams sheet registers and drops teams', () => {
  const column = eventTeamColumns()[1];
  assert.equal(column.key, 'teamId');
  assert.equal(column.required, true);
  assert.equal(column.unique, true);
  assert.ok(column.options.every((option) => option.value !== 0));
  const { code } = createTournament({ name: 'Spec Teams Sheet' });
  assert.deepEqual(eventTeamRows(code), []);
  assert.equal(saveEventTeams(code, added({ teamId: 1 })).ok, true);
  const row = eventTeamRows(code)[0];
  assert.equal(row.teamId, 1);
  assert.equal(row.captain, TEAM_META[1].captain);
  assert.equal(row.players, teamRows().find((team) => team.id === 1).players);
  assert.equal(saveEventTeams(code, { updated: [], added: [], removed: [{ rid: '1', row }] }).ok, true);
  assert.deepEqual(eventTeamRows(code), []);
  const failed = saveEventTeams(code, added({ teamId: 999 }));
  assert.equal(failed.ok, false);
  assert.equal(failed.errors['new-1'], 'team not found');
  assert.equal(saveEventTeams(code, added({ teamId: 1 })).ok, true);
  assert.equal(saveEventTeams(code, diff(eventTeamRows(code)[0], 'teamId', 2)).ok, true);
  assert.deepEqual(tournament(code).field, [2]);
  const rollback = saveEventTeams(code, diff(eventTeamRows(code)[0], 'teamId', 999));
  assert.equal(rollback.errors['2'], 'team not found');
  assert.deepEqual(tournament(code).field, [2]);
  assert.deepEqual(eventTeamRows('CC').map((team) => team.id), teamRowsFor('CC').map((team) => team.id));
});

test('tournament details allow clearing optional prize and dates', () => {
  const { code } = createTournament({ name: 'Spec Optional Details', prize: '1,000', dates: 'OCT 10 2026' });
  const rows = detailsRows(code);
  for (const id of ['prize', 'dates']) {
    const row = rows.find((entry) => entry.id === id);
    assert.equal(row.check(''), null);
    assert.equal(saveDetails(code, diff(row, 'value', '')).ok, true);
    assert.equal(tournament(code)[id], '');
  }
  assert.equal(tournament(code).month, '');
  assert.equal(saveDetails(code, diff(rows[0], 'value', '')).ok, false);
  assert.equal(saveDetails(code, diff(rows[1], 'value', '0')).ok, true);
  for (const value of ['-1', '1.5', 'abc', ',']) assert.equal(saveDetails(code, diff(rows[1], 'value', value)).ok, false);
  assert.match(rows[2].check('<date>'), /no < or >/);
});

test('the players sheet round trips rank, quote and about', () => {
  const columns = playerColumns();
  const [rank, quote, about] = ['rank', 'quote', 'bio'].map((key) => columns.find((column) => column.key === key));
  assert.deepEqual([rank.label, quote.label, about.label], ['Rank', 'Quote', 'About']);
  assert.equal(columns.indexOf(rank), columns.findIndex((column) => column.key === 'twitter') + 1);
  const seeded = playerRows().find((row) => row.id === 13);
  for (const key of ['rank', 'quote', 'bio']) assert.equal(seeded[key], PLAYER_PROFILES[13][key]);
  const result = savePlayers(diff(seeded, 'rank', 'Immortal 1'));
  assert.equal(result.ok, true);
  assert.equal(result.rows.find((row) => row.id === 13).rank, 'Immortal 1');
  assert.equal(playerRows().find((row) => row.id === 13).rank, 'Immortal 1');
  assert.equal(JSON.parse(storage.get('star-tournaments-demo-v2')).playerEdits['13'].rank, 'Immortal 1');
  assert.equal(quote.validate('x'.repeat(90)), null);
  assert.equal(quote.validate('x'.repeat(91)), 'keep it under 90 characters');
  assert.equal(about.validate('x'.repeat(140)), null);
  assert.equal(about.validate('x'.repeat(141)), 'keep it under 140 characters');
  for (const column of [rank, quote, about]) {
    assert.ok(!column.required);
    assert.equal(column.validate(''), null);
    assert.match(column.validate('<rank>'), /no < or >/);
  }
  assert.equal(savePlayers(diff(playerRows().find((row) => row.id === 13), 'rank', seeded.rank)).ok, true);
});

test('the teams sheet round trips a logo', () => {
  assert.deepEqual(TEAM_COLUMNS[0], { key: 'logo', label: 'Logo', type: 'image', width: 92 });
  assert.equal(teamRows().find((row) => row.id === 2).logo, '');
  const result = saveTeams(diff(teamRows().find((row) => row.id === 2), 'logo', PHOTO));
  assert.equal(result.ok, true);
  assert.equal(result.rows.find((row) => row.id === 2).logo, PHOTO);
  assert.equal(teamRows().find((row) => row.id === 2).logo, PHOTO);
  assert.equal(teamLogo(2), PHOTO);
  assert.equal(JSON.parse(storage.get('star-tournaments-demo-v2')).teamLogos['2'], PHOTO);
  const invalid = saveTeams(diff(teamRows().find((row) => row.id === 2), 'logo', 'not an image'));
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors['2']);
  assert.equal(teamLogo(2), PHOTO);
  const cleared = saveTeams(diff(teamRows().find((row) => row.id === 2), 'logo', ''));
  assert.equal(cleared.ok, true);
  assert.equal(cleared.rows.find((row) => row.id === 2).logo, '');
  assert.equal(teamLogo(2), '');
});
