import test from 'node:test';
import assert from 'node:assert/strict';

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};

const d = await import('./data.js');

test('the public field resolves for registered and for completed tournaments', () => {
  assert.deepEqual(d.fieldTeamIds('SS'), d.tournament('SS').field);
  assert.equal(d.tournament('CC').field, undefined);
  const recorded = [...new Set(d.matchesFor('CC').flatMap((m) => m.sides.map(([id]) => id)))];
  assert.equal(recorded.length, 8);
  assert.deepEqual(d.fieldTeamIds('CC'), recorded);
  const { code } = d.createTournament({ name: 'Spec Empty Public Field' });
  assert.deepEqual(d.fieldTeamIds(code), []);
});

test('a tournament can be created with only a name', () => {
  const result = d.createTournament({ name: 'Spec Only Name' });
  assert.equal(result.ok, true);
  assert.ok(result.code);
  const t = d.tournament(result.code);
  assert.deepEqual(t.field, []);
  for (const key of ['prize', 'dates', 'month']) assert.equal(t[key], '');
  assert.equal(t.note, 'No teams registered yet');
  assert.equal(d.datesLabel(t), 'DATES TBD');
  assert.equal(d.prizeLabel(t), 'PRIZE POOL TBD');
  assert.equal(d.prizeAmount(t), '–');
  assert.equal(d.matchesFor(result.code).length, 3);
});

test('creating rejects a duplicate name and a prize under 500', () => {
  assert.equal(d.createTournament({ name: 'Spec Duplicate' }).ok, true);
  assert.equal(d.createTournament({ name: ' spec duplicate ' }).error, 'a tournament with that name already exists');
  for (const prize of ['499', '500.5', 'invalid', ',']) {
    assert.equal(d.createTournament({ name: 'Spec Bad Prize', prize }).error, 'prize pool must be at least 500, or leave it blank');
  }
  for (const fields of [{ name: '<name>' }, { name: 'Spec Dates', dates: '<date>' }]) {
    assert.equal(d.createTournament(fields).error, 'text cannot contain < or >');
  }
  for (const teams of [[1, 1], [999], [1, 2, 3, 4, 5], 'invalid']) {
    assert.equal(d.createTournament({ name: 'Spec Invalid Teams', teams }).error, 'those teams are not valid');
  }
  const { code } = d.createTournament({ name: 'Spec Optional Fields', prize: ' 2, 500 ', dates: 'OCT 10–11 2026', teams: [1] });
  const t = d.tournament(code);
  assert.equal(d.prizeLabel(t), '2,500 POOL');
  assert.equal(d.prizeAmount(t), '2,500');
  assert.equal(d.datesLabel(t), 'OCT 10–11 2026');
  assert.equal(t.month, 'OCT 2026');
  assert.equal(t.note, '1 of 4 teams registered');
});

test('teams register and unregister, up to the bracket capacity', () => {
  const { code } = d.createTournament({ name: 'Spec Registration' });
  const t = d.tournament(code);
  assert.equal(d.eventCapacity(code), 4);
  assert.equal(d.eventCapacity('CC'), 8);
  assert.equal(d.eventCapacity('TF'), 0);
  assert.equal(d.eventCapacity('missing'), 0);
  assert.equal(t.note, 'No teams registered yet');
  for (const id of [1, 2, 3, 4]) {
    assert.deepEqual(d.registerTeam(code, id), { ok: true });
    assert.equal(t.note, id === 4 ? '4 teams registered' : `${id} of 4 teams registered`);
  }
  assert.equal(d.registerTeam(code, 5).error, 'this bracket holds 4 teams');
  assert.equal(d.registerTeam(code, 1).error, 'that team is already registered');
  assert.equal(d.registerTeam(code, 999).error, 'team not found');
  assert.deepEqual(d.unregisterTeam(code, 2), { ok: true });
  assert.deepEqual(t.field, [1, 3, 4]);
  assert.equal(t.note, '3 of 4 teams registered');
  assert.equal(d.unregisterTeam(code, 2).error, 'that team is not registered');
  for (const event of ['CC', 'TF', 'missing']) {
    assert.equal(d.registerTeam(event, 1).error, 'teams cannot be changed on this tournament');
    assert.equal(d.unregisterTeam(event, 1).error, 'teams cannot be changed on this tournament');
  }
});

test('the first round shows the seeded pairing once the field is full', () => {
  const { code } = d.createTournament({ name: 'Spec Seeded Bracket' });
  const r1 = d.matchesFor(code).filter((m) => m.round === 1).sort((a, b) => a.slot - b.slot);
  for (const id of [3, 1, 4, 2]) assert.equal(d.registerTeam(code, id).ok, true);
  assert.deepEqual(r1.map((m) => m.hint), [`${d.TEAMS[3]} vs ${d.TEAMS[2]}`, `${d.TEAMS[1]} vs ${d.TEAMS[4]}`]);
  assert.equal(d.unregisterTeam(code, 1).ok, true);
  assert.ok(r1.every((m) => !Object.hasOwn(m, 'hint')));
});

test('a team that has already played cannot be unregistered', () => {
  const id = d.matchesFor('SS').find((m) => m.round === 1 && m.sides).sides[0][0];
  const before = [...d.tournament('SS').field];
  assert.equal(d.unregisterTeam('SS', id).error, 'that team has already played, its results would be lost');
  assert.deepEqual(d.tournament('SS').field, before);
});

test('registrations, pairing hints and custom notes survive a reload', async () => {
  const { code } = d.createTournament({ name: 'Spec Persisted Field' });
  for (const id of [1, 2, 3, 4]) d.registerTeam(code, id);
  assert.deepEqual(JSON.parse(storage.get('star-tournaments-demo-v2')).eventFields[code], [1, 2, 3, 4]);
  const t = d.tournament(code);
  assert.equal(d.saveEventEdit(code, { ...t, note: 'Registration closes Friday' }).ok, true);
  d.unregisterTeam(code, 4);
  d.registerTeam(code, 5);
  assert.equal(t.note, 'Registration closes Friday');
  const reloaded = await import('./data.js?field-reload');
  assert.deepEqual(reloaded.tournament(code).field, [1, 2, 3, 5]);
  assert.equal(reloaded.tournament(code).note, 'Registration closes Friday');
  assert.equal(reloaded.matchesFor(code).find((m) => m.round === 1).hint, `${d.TEAMS[1]} vs ${d.TEAMS[5]}`);
  const first = d.matchesFor(code).find((m) => m.round === 1);
  assert.equal(d.recordResult(first.id, 1, 2, 5, 0).ok, true);
  assert.equal(t.note, 'Registration closes Friday');
});

test('every team resolves to a leader whose photo represents it', () => {
  const expected = [1, 6, 11, 21, 23, 34, 35, 42];
  for (let id = 1; id <= 8; id += 1) {
    assert.equal(d.teamLeaderId(id), expected[id - 1]);
    assert.ok(d.PLAYERS[d.teamLeaderId(id)]);
  }
  const captain = d.TEAM_META[3].captain;
  const thirdLeader = d.TEAM_META[3].leaderId;
  const leaderId = d.TEAM_META[1].leaderId;
  try {
    d.TEAM_META[3].captain = d.PLAYERS[11][0];
    d.TEAM_META[3].leaderId = 1;
    assert.equal(d.teamLeaderId(3), d.playerIdByIgn(d.TEAM_META[3].captain));
    d.TEAM_META[1].leaderId = null;
    assert.equal(d.teamLeaderId(1), 1);
    assert.equal(d.PLAYERS[d.teamLeaderId(1)][2], 1);
  } finally {
    d.TEAM_META[3].captain = captain;
    d.TEAM_META[3].leaderId = thirdLeader;
    d.TEAM_META[1].leaderId = leaderId;
  }
});
