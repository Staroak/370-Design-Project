import test from 'node:test';
import assert from 'node:assert/strict';
import { readWorkbook } from './xlsx-lite.mjs';
import {
  DEFAULT_XLSX,
  buildDataset,
  checkSheetValue,
  computeResults,
  emitSql,
  extractTeams,
  findPossibleDuplicate,
  normalizeIgn,
  resolvePlayers,
} from './import_effloresce.mjs';

test('xlsx-lite reads workbook names, shared strings, hyperlinks, and Unicode', () => {
  const wb = readWorkbook(DEFAULT_XLSX);
  assert.deepEqual(wb.sheetNames, ['Groups', 'Brackets', 'standings', 'Teams', 'secret sheet']);
  assert.equal(wb.sheet('Teams').value('B3'), 'Player');
  assert.equal(wb.sheet('Teams').hyperlink('B4'), 'https://x.com/kjtodo');
  assert.equal(wb.sheet('Groups').value('C2'), 'Group A');

  let cyrillicIgn = null;
  for (let row = 1; row <= 20; row += 1) {
    for (const col of ['B', 'C', 'D', 'E', 'G', 'H', 'I', 'J', 'L', 'M', 'N', 'O', 'Q', 'R', 'S', 'T']) {
      const value = wb.sheet('Teams').value(`${col}${row}`);
      if (typeof value === 'string' && value.startsWith('Китти')) cyrillicIgn = value;
    }
  }
  assert.equal(cyrillicIgn, 'Китти#isa');
});

test('importer extracts teams, players, standings, seeds, and series results', () => {
  const wb = readWorkbook(DEFAULT_XLSX);
  const { teams, players } = extractTeams(wb);
  const result = computeResults(wb);

  assert.equal(teams.length, 8);
  assert.equal(players.length, 40);
  for (const team of teams) {
    assert.deepEqual(new Set(team.players.map((p) => p.tier)), new Set(['PRO', 'Immortal/Radiant', 'Ascendant', 'Diamond', 'Plat and Below']));
  }
  assert.equal(normalizeIgn('ansoni#8888 '), 'ansoni#8888');
  assert.equal(normalizeIgn('playin with toes #toes'), 'playin with toes#toes');
  assert.equal(players.find((p) => p.handle === 'Battison').ign, 'Battison#TBD');

  assert.deepEqual(result.groupStandings.A.map((r) => [r.team, r.wins, r.roundDiff]), [
    ['Team Frausto', 3, 24],
    ['Team Jade', 2, 7],
    ['Team Todo', 1, -2],
    ['Team Sierra', 0, -29],
  ]);
  assert.deepEqual(result.groupStandings.B.map((r) => [r.team, r.wins, r.roundDiff]), [
    ['Team Amrenoodle', 3, 9],
    ['Team Dinghy', 1, 1],
    ['Team Meilizzz', 1, -3],
    ['Team Koow', 1, -7],
  ]);
  assert.deepEqual(result.seeds.map((s) => [s.seed, s.team]), [
    [1, 'Team Frausto'],
    [2, 'Team Amrenoodle'],
    [3, 'Team Jade'],
    [4, 'Team Dinghy'],
    [5, 'Team Todo'],
    [6, 'Team Meilizzz'],
    [7, 'Team Koow'],
    [8, 'Team Sierra'],
  ]);

  assert.equal(result.matches.length, 20);
  assert.equal(result.matches.reduce((sum, match) => sum + match.maps.length, 0), 30);
  assert.deepEqual(result.matches.filter((m) => m.stageNo > 1).map((m) => [m.winner, m.loser, m.finalScore]), [
    ['Team Frausto', 'Team Sierra', '2-0'],
    ['Team Amrenoodle', 'Team Koow', '2-1'],
    ['Team Meilizzz', 'Team Jade', '2-0'],
    ['Team Todo', 'Team Dinghy', '2-1'],
    ['Team Amrenoodle', 'Team Frausto', '2-1'],
    ['Team Meilizzz', 'Team Todo', '2-0'],
    ['Team Amrenoodle', 'Team Meilizzz', '2-0'],
    ['Team Frausto', 'Team Todo', '1-0'],
  ]);
});

test('SQL emission is deterministic and has expected insert counts', () => {
  const dataset = buildDataset(DEFAULT_XLSX);
  const first = emitSql(dataset);
  const second = emitSql(dataset);

  assert.equal(first, second);
  assert.equal((first.match(/INSERT INTO `Match`/g) ?? []).length, 20);
  assert.equal((first.match(/INSERT INTO MatchMap /g) ?? []).length, 30);
  assert.equal((first.match(/\(@m, \d+, @c_[a-z0-9_]+, \d+\)/g) ?? []).length, 60);
  // A trailing comment must never swallow the statement terminator.
  assert.ok(first.includes('AS teams_with_logo; -- expect 8'));
  for (const line of first.split('\n')) {
    assert.ok(!/--[^\n]*;\s*$/.test(line) || /;\s*--/.test(line), `semicolon hidden inside a comment: ${line}`);
  }
});

test('duplicate detection ignores a shared Riot tag unless the name is close too', () => {
  const existing = ['juicebox#kitty', 'Coach Lobster#Coach', 'Rerolla#NA1', 'playn with toes#toes'];
  assert.equal(findPossibleDuplicate('cat squishy#kitty', existing), null);
  assert.equal(findPossibleDuplicate('slayerkey com#coach', existing), null);
  assert.equal(findPossibleDuplicate('Windbeater#NA1', existing), null);
  assert.equal(findPossibleDuplicate('playin with toez#toes', existing), 'playn with toes#toes');
  assert.equal(findPossibleDuplicate('Rerolla#NA2', existing), 'Rerolla#NA1');
  const { warnings } = resolvePlayers(extractTeams(readWorkbook(DEFAULT_XLSX)).players);
  assert.deepEqual(warnings, []);
});

test('known sheet bugs are allowlisted and other mismatches fail', () => {
  const notes = [];
  checkSheetValue('standings!F6', -16, -29, notes);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].cell, 'standings!F6');

  assert.throws(
    () => checkSheetValue('standings!F6', -15, -29, []),
    /standings!F6 mismatch/,
  );
});
