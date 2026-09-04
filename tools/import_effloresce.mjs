import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readWorkbook } from './xlsx-lite.mjs';

export const EVENT_YEAR = 2026;
export const TOURNAMENT_NAME = 'MTB VAL Draft: Effloresce';
export const FORMAT = 'Group Stage + Single Elimination';
export const PRIZE_POOL = '0.00';
export const ORG_NAME = 'MTB Events';
export const GAME_TITLE = 'Valorant';
export const TOURNAMENT_START = '2026-08-29';
export const TOURNAMENT_END = '2026-08-30';
export const TRACK_FROM = '2026-08-22 00:00:00';
export const TRACK_UNTIL = '2026-09-06 23:59:59';
export const DEFAULT_XLSX = 'mock-data/MTB VAL DRAFT_ effloresce.xlsx';
export const DEFAULT_OUT = 'sql/21_seed_effloresce.sql';
export const MISSING_IGN_SUFFIX = '#TBD';

export const SCHEDULE = {
  groups: {
    1: '2026-08-29 13:00:00',
    2: '2026-08-29 14:00:00',
    3: '2026-08-29 15:00:00',
  },
  playoffs: '2026-08-29 17:00:00',
  semis: '2026-08-30 13:00:00',
  finals: '2026-08-30 15:00:00',
  thirdPlace: '2026-08-30 15:00:00',
};

export const STAGES = [
  { stageNo: 1, name: 'Groups', kind: 'group', bestOf: 1 },
  { stageNo: 2, name: 'Playoffs', kind: 'bracket', bestOf: 3 },
  { stageNo: 3, name: 'Semi Finals', kind: 'bracket', bestOf: 3 },
  { stageNo: 4, name: 'Finals', kind: 'bracket', bestOf: 3 },
  { stageNo: 5, name: 'Third Place', kind: 'bracket', bestOf: 3 },
];

export const TEAM_ALIASES = {
  todo: 'Team Todo',
  jade: 'Team Jade',
  delulujade: 'Team Jade',
  sierra: 'Team Sierra',
  frausto: 'Team Frausto',
  dinghy: 'Team Dinghy',
  koow: 'Team Koow',
  amrenoodle: 'Team Amrenoodle',
  meilizzz: 'Team Meilizzz',
};

export const TIER_MAP = {
  PRO: 'PRO',
  'Immo/Radiant': 'Immortal/Radiant',
  Ascendant: 'Ascendant',
  Diamond: 'Diamond',
  'Plat and Below': 'Plat and Below',
};

export const PLAYER_ALIASES = {
  'playin with toes#toes': 'playn with toes#toes',
};

export const KNOWN_SHEET_BUGS = [
  {
    cell: 'standings!F6',
    sheet: -16,
    correct: -29,
    why: 'formula sums I24 (a map score) instead of J24 (round diff)',
  },
  {
    cell: 'standings!T7',
    sheet: -3,
    correct: -13,
    why: 'hardcoded value',
  },
];

const EXPECTED_GROUPS = {
  A: [
    ['Team Frausto', 3, 24],
    ['Team Jade', 2, 7],
    ['Team Todo', 1, -2],
    ['Team Sierra', 0, -29],
  ],
  B: [
    ['Team Amrenoodle', 3, 9],
    ['Team Dinghy', 1, 1],
    ['Team Meilizzz', 1, -3],
    ['Team Koow', 1, -7],
  ],
};

const EXPECTED_SEEDS = [
  'Team Frausto',
  'Team Amrenoodle',
  'Team Jade',
  'Team Dinghy',
  'Team Todo',
  'Team Meilizzz',
  'Team Koow',
  'Team Sierra',
];

export function normalizeIgn(value) {
  return String(value ?? '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\s*#\s*/g, '#');
}

export function normalizeTeamName(value) {
  const key = String(value ?? '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/^team\s+/, '');
  const team = TEAM_ALIASES[key];
  if (!team) throw new Error(`unknown team string: ${value}`);
  return team;
}

export function normalizeTier(value) {
  const tier = TIER_MAP[String(value ?? '').trim()];
  if (!tier) throw new Error(`unknown rank tier: ${value}`);
  return tier;
}

export function socialHandleFromUrl(url) {
  const last = String(url).trim().replace(/\/+$/, '').split('/').pop().split('?')[0];
  return last.replace(/^@/, '').toLowerCase();
}

export function parseExistingPlayerIgns(sqlPath = 'sql/02_insert_data.sql') {
  const sql = fs.readFileSync(sqlPath, 'utf8');
  const out = [];
  const blockRe = /INSERT\s+INTO\s+Players\b[\s\S]*?\bVALUES\s*([\s\S]*?);/gi;
  let block;
  while ((block = blockRe.exec(sql))) {
    const tupleRe = /\(\s*'((?:''|[^'])*)'/g;
    let tuple;
    while ((tuple = tupleRe.exec(block[1]))) out.push(tuple[1].replace(/''/g, "'"));
  }
  return out;
}

export function extractTeams(wb) {
  const sheet = wb.sheet('Teams');
  const teams = [];
  const byName = new Map();
  const blocks = ['B', 'G', 'L', 'Q'];
  const bands = [
    { titleRow: 2, headerRow: 3, rows: [4, 5, 6, 7, 8] },
    { titleRow: 10, headerRow: 11, rows: [12, 13, 14, 15, 16] },
  ];
  let hyperlinkCount = 0;

  for (const band of bands) {
    for (const start of blocks) {
      const cols = blockCols(start);
      const headers = cols.map((col) => sheet.value(`${col}${band.headerRow}`));
      assertDeepEqual(headers, ['Player', 'Tier', 'Tracker', 'IGN'], `bad Teams headers at ${start}${band.headerRow}`);
      const teamName = normalizeTeamName(sheet.value(`${start}${band.titleRow}`));
      const players = [];
      for (const row of band.rows) {
        const handle = text(sheet.value(`${cols[0]}${row}`));
        const tier = normalizeTier(sheet.value(`${cols[1]}${row}`));
        const tracker = nullableText(sheet.value(`${cols[2]}${row}`));
        const rawIgn = nullableText(sheet.value(`${cols[3]}${row}`));
        const ign = rawIgn ? normalizeIgn(rawIgn) : normalizeIgn(`${handle}${MISSING_IGN_SUFFIX}`);
        const xUrl = sheet.hyperlink(`${cols[0]}${row}`);
        if (!xUrl) throw new Error(`missing X hyperlink at Teams!${cols[0]}${row}`);
        if (!/^https:\/\/(x|twitter)\.com\//.test(xUrl)) throw new Error(`bad X hyperlink at Teams!${cols[0]}${row}: ${xUrl}`);
        hyperlinkCount += 1;
        players.push({
          handle,
          tier,
          tracker,
          ign,
          sourceIgn: rawIgn,
          missingIgn: !rawIgn,
          xUrl,
          xHandle: socialHandleFromUrl(xUrl),
          row,
        });
      }
      if (byName.has(teamName)) throw new Error(`duplicate team block for ${teamName}`);
      const team = { name: teamName, key: teamKey(teamName), players };
      teams.push(team);
      byName.set(teamName, team);
    }
  }

  if (hyperlinkCount !== 40) throw new Error(`expected 40 player hyperlinks, found ${hyperlinkCount}`);
  for (const team of teams) {
    const tiers = new Set(team.players.map((p) => p.tier));
    if (tiers.size !== 5) throw new Error(`${team.name} does not have exactly five rank tiers`);
  }
  return { teams, players: teams.flatMap((team) => team.players.map((player) => ({ ...player, team: team.name, teamKey: team.key }))) };
}

export function extractGroups(wb) {
  const sheet = wb.sheet('Groups');
  if (sheet.value('C2') !== 'Group A' || sheet.value('G2') !== 'Group B') {
    throw new Error('Groups sheet labels changed');
  }
  return {
    A: [3, 4, 5, 6].map((row) => normalizeTeamName(sheet.value(`D${row}`))),
    B: [3, 4, 5, 6].map((row) => normalizeTeamName(sheet.value(`H${row}`))),
  };
}

export function extractLogos(wb) {
  const sheet = wb.sheet('standings');
  const logos = new Map();
  for (let row = 4; row <= 12; row += 1) {
    const rawTeam = sheet.value(`D${row}`);
    if (!rawTeam) continue;
    const team = normalizeTeamName(rawTeam);
    const formula = sheet.formula(`C${row}`) ?? '';
    const match = /^IMAGE\("([^"]+)"\)$/.exec(formula);
    if (!match) throw new Error(`missing logo IMAGE formula at standings!C${row}`);
    logos.set(team, match[1]);
  }
  if (logos.size !== 8) throw new Error(`expected 8 logos, found ${logos.size}`);
  return logos;
}

export function extractMatches(wb) {
  const sheet = wb.sheet('standings');
  if (sheet.value('B18') !== 'Round 1' || sheet.value('B27') !== 'Round 1') {
    throw new Error('standings group round headers changed');
  }
  const matches = [];
  const groupRounds = [
    { round: 1, teamCol: 'C', scoreCol: 'D' },
    { round: 2, teamCol: 'H', scoreCol: 'I' },
    { round: 3, teamCol: 'M', scoreCol: 'N' },
  ];
  for (const spec of groupRounds) {
    for (const [i, rows] of [[0, [20, 21]], [1, [23, 24]]]) {
      matches.push(makeMatch({
        stageNo: 1,
        stageName: 'Groups',
        round: spec.round,
        bracketSlot: i + 1,
        groupLabel: 'A',
        scheduledTime: SCHEDULE.groups[spec.round],
        sideA: normalizeTeamName(sheet.value(`${spec.teamCol}${rows[0]}`)),
        sideB: normalizeTeamName(sheet.value(`${spec.teamCol}${rows[1]}`)),
        maps: readMaps(sheet, rows, [spec.scoreCol]),
      }));
    }
    for (const [i, rows] of [[0, [29, 30]], [1, [32, 33]]]) {
      matches.push(makeMatch({
        stageNo: 1,
        stageName: 'Groups',
        round: spec.round,
        bracketSlot: i + 3,
        groupLabel: 'B',
        scheduledTime: SCHEDULE.groups[spec.round],
        sideA: normalizeTeamName(sheet.value(`${spec.teamCol}${rows[0]}`)),
        sideB: normalizeTeamName(sheet.value(`${spec.teamCol}${rows[1]}`)),
        maps: readMaps(sheet, rows, [spec.scoreCol]),
      }));
    }
  }

  const qfRows = [[39, 40], [42, 43], [45, 46], [48, 49]];
  for (let i = 0; i < qfRows.length; i += 1) {
    const rows = qfRows[i];
    matches.push(makeMatch({
      stageNo: 2,
      stageName: 'Playoffs',
      round: 1,
      bracketSlot: i + 1,
      groupLabel: null,
      scheduledTime: SCHEDULE.playoffs,
      sideA: normalizeTeamName(sheet.value(`C${rows[0]}`)),
      sideB: normalizeTeamName(sheet.value(`C${rows[1]}`)),
      maps: readMaps(sheet, rows, ['D', 'G', 'J']),
    }));
  }

  const sfRows = [[39, 40], [42, 43]];
  for (let i = 0; i < sfRows.length; i += 1) {
    const rows = sfRows[i];
    matches.push(makeMatch({
      stageNo: 3,
      stageName: 'Semi Finals',
      round: 1,
      bracketSlot: i + 1,
      groupLabel: null,
      scheduledTime: SCHEDULE.semis,
      sideA: normalizeTeamName(sheet.value(`M${rows[0]}`)),
      sideB: normalizeTeamName(sheet.value(`M${rows[1]}`)),
      maps: readMaps(sheet, rows, ['N', 'Q', 'T']),
    }));
  }

  matches.push(makeMatch({
    stageNo: 4,
    stageName: 'Finals',
    round: 1,
    bracketSlot: 1,
    groupLabel: null,
    scheduledTime: SCHEDULE.finals,
    sideA: normalizeTeamName(sheet.value('C56')),
    sideB: normalizeTeamName(sheet.value('C57')),
    maps: readMaps(sheet, [56, 57], ['D', 'G', 'J']),
  }));

  matches.push(makeMatch({
    stageNo: 5,
    stageName: 'Third Place',
    round: 1,
    bracketSlot: 1,
    groupLabel: null,
    scheduledTime: SCHEDULE.thirdPlace,
    sideA: normalizeTeamName(sheet.value('W11')),
    sideB: normalizeTeamName(sheet.value('W12')),
    maps: readMaps(sheet, [11, 12], ['Z']),
  }));

  return matches;
}

export function computeResults(wb) {
  const groups = extractGroups(wb);
  const matches = extractMatches(wb);
  const groupStandings = {};
  for (const [groupLabel, teams] of Object.entries(groups)) {
    const rows = new Map(teams.map((team) => [team, { team, wins: 0, losses: 0, roundDiff: 0 }]));
    for (const match of matches.filter((m) => m.stageNo === 1 && m.groupLabel === groupLabel)) {
      for (const side of [match.sideA, match.sideB]) rows.get(side).roundDiff += match.roundDiff[side];
      rows.get(match.winner).wins += 1;
      rows.get(match.loser).losses += 1;
    }
    groupStandings[groupLabel] = [...rows.values()].sort(standingsSort);
  }
  const seeds = [...groupStandings.A, ...groupStandings.B].sort(standingsSort).map((row, i) => ({
    seed: i + 1,
    team: row.team,
    wins: row.wins,
    roundDiff: row.roundDiff,
  }));
  return { groups, groupStandings, seeds, matches };
}

export function checkSheetValue(cell, sheetValue, computedValue, notes = []) {
  if (Object.is(sheetValue, computedValue)) return notes;
  const known = KNOWN_SHEET_BUGS.find((bug) => bug.cell === cell && Object.is(bug.sheet, sheetValue));
  if (known) {
    if (!Object.is(computedValue, known.correct)) {
      throw new Error(`${cell} known bug expected computed ${known.correct}, got ${computedValue}`);
    }
    notes.push(known);
    return notes;
  }
  throw new Error(`${cell} mismatch: sheet ${sheetValue}, computed ${computedValue}`);
}

export function runChecks(wb, result) {
  const notes = [];
  assertExpectedGroups(result.groupStandings);
  assertDeepEqual(result.seeds.map((s) => s.team), EXPECTED_SEEDS, 'computed seed order mismatch');
  checkGroupTable(wb, result, notes);
  checkSeedTable(wb, result);
  checkSemiSummary(wb, result, notes);
  checkBracketSheet(wb, result);
  checkExpectedSeries(result.matches);
  const totals = summarizeResult(result);
  assertDeepEqual(totals, { matches: 20, maps: 30, mapScoreRows: 60 }, 'match totals mismatch');
  return notes;
}

export function resolvePlayers(players, existingIgns = parseExistingPlayerIgns()) {
  const existingByNorm = new Map(existingIgns.map((ign) => [normalizeIgn(ign).toLowerCase(), ign]));
  const resolved = [];
  const warnings = [];
  for (const player of players) {
    const norm = normalizeIgn(player.ign);
    const alias = PLAYER_ALIASES[norm.toLowerCase()];
    const exact = existingByNorm.get(norm.toLowerCase());
    let dbIgn = alias ?? exact ?? norm;
    let reused = Boolean(alias || exact);
    let possibleDuplicate = null;
    if (!reused) {
      possibleDuplicate = findPossibleDuplicate(norm, existingIgns);
      if (possibleDuplicate) warnings.push(`WARNING possible duplicate: ${norm} ~ ${possibleDuplicate}`);
    }
    resolved.push({ ...player, ign: norm, dbIgn, reused, possibleDuplicate });
  }
  return { players: resolved, warnings };
}

export function buildDataset(filePath = DEFAULT_XLSX, existingIgns = parseExistingPlayerIgns()) {
  const wb = readWorkbook(filePath);
  const roster = extractTeams(wb);
  const logos = extractLogos(wb);
  for (const team of roster.teams) team.logoUrl = logos.get(team.name);
  const result = computeResults(wb);
  const knownBugNotes = runChecks(wb, result);
  const resolved = resolvePlayers(roster.players, existingIgns);
  const newPlayers = resolved.players.filter((p) => !p.reused);
  const reusedPlayers = resolved.players.filter((p) => p.reused);
  return {
    filePath,
    sourceHash: sha256(filePath),
    teams: roster.teams,
    players: resolved.players,
    newPlayers,
    reusedPlayers,
    warnings: resolved.warnings,
    knownBugNotes,
    groups: result.groups,
    groupStandings: result.groupStandings,
    seeds: result.seeds,
    matches: result.matches,
  };
}

export function emitSql(dataset) {
  const lines = [];
  const teamVars = new Map(dataset.teams.map((team) => [team.name, team.key]));
  const tiers = [...new Set(dataset.players.map((p) => p.tier))].sort((a, b) => tierOrder(a) - tierOrder(b));

  line(lines, '-- =====================================================================');
  line(lines, '-- 21_seed_effloresce.sql    Effloresce tournament seed');
  line(lines, '--');
  line(lines, `-- GENERATED by tools/import_effloresce.mjs from ${dataset.filePath} (sha256 ${dataset.sourceHash}).`);
  line(lines, '-- Do not hand-edit; re-run the importer.');
  line(lines, '-- =====================================================================');
  line(lines);
  line(lines, 'USE design_project_370;');
  line(lines);
  line(lines, 'SET NAMES utf8mb4;');
  line(lines);
  line(lines, `CALL sp_assert((SELECT COUNT(*) FROM Tournament WHERE name = '${sql(TOURNAMENT_NAME)}') = 0, 'effloresce already loaded');`);
  line(lines);
  line(lines, `SET @org := (SELECT org_id FROM Organization WHERE org_name = '${sql(ORG_NAME)}');`);
  line(lines, `SET @game := (SELECT game_id FROM Game WHERE title = '${sql(GAME_TITLE)}');`);
  line(lines);
  line(lines, '-- ======================== TOURNAMENT / STAGES =======================');
  line(lines, 'INSERT INTO Tournament (org_id, game_id, name, start_date, end_date, format, status, prize_pool) VALUES');
  line(lines, `    (@org, @game, '${sql(TOURNAMENT_NAME)}', '${TOURNAMENT_START}', '${TOURNAMENT_END}', '${sql(FORMAT)}', 'completed', ${PRIZE_POOL});`);
  line(lines, 'SET @t := LAST_INSERT_ID();');
  line(lines);
  for (const stage of STAGES) {
    line(lines, 'INSERT INTO Stage (tournament_id, stage_no, name, kind, best_of) VALUES');
    line(lines, `    (@t, ${stage.stageNo}, '${sql(stage.name)}', '${stage.kind}', ${stage.bestOf});`);
    line(lines, `SET @s${stage.stageNo} := LAST_INSERT_ID();`);
  }
  line(lines);
  line(lines, '-- =========================== TEAMS / ENTRIES ========================');
  for (const team of dataset.teams) {
    line(lines, `INSERT INTO Teams (team_name, region, founded_date, game_id, esports_org_id, logo_url) VALUES ('${sql(team.name)}', 'NA', '2026-08-29', @game, NULL, '${sql(team.logoUrl)}');`);
    line(lines, `SET @tm_${team.key} := LAST_INSERT_ID();`);
    line(lines, `INSERT INTO Competitor (competitor_type, team_id) VALUES ('team', @tm_${team.key});`);
    line(lines, `SET @c_${team.key} := LAST_INSERT_ID();`);
  }
  line(lines);
  line(lines, 'INSERT INTO Registration (competitor_id, tournament_id, registration_date, seed) VALUES');
  dataset.seeds.forEach((seed, i) => {
    const comma = i === 0 ? '    ' : '  , ';
    line(lines, `${comma}(@c_${teamVars.get(seed.team)}, @t, '2026-08-22', ${seed.seed})${i === dataset.seeds.length - 1 ? ';' : ''}`);
  });
  line(lines);
  line(lines, '-- =========================== RANK TIERS =============================');
  for (const tier of tiers) line(lines, `SET @tier_${tierVar(tier)} := (SELECT rank_tier_id FROM RankTier WHERE game_id = @game AND tier_name = '${sql(tier)}');`);
  line(lines);
  line(lines, '-- ============================== PLAYERS =============================');
  for (const player of dataset.newPlayers) {
    if (player.missingIgn) line(lines, `-- Missing IGN in source sheet; generated ${sql(player.ign)} from display handle.`);
    if (player.possibleDuplicate) line(lines, `-- WARNING possible duplicate of '${sql(player.possibleDuplicate)}'`);
    line(lines, `INSERT INTO Players (ign, display_name, tracker_url) SELECT '${sql(player.dbIgn)}', '${sql(player.handle)}', NULL FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM Players WHERE ign = '${sql(player.dbIgn)}');`);
  }
  for (const player of dataset.reusedPlayers) {
    line(lines, `UPDATE Players SET display_name = COALESCE(display_name, '${sql(player.handle)}') WHERE ign = '${sql(player.dbIgn)}';`);
  }
  line(lines);
  line(lines, '-- ======================== ROSTERS / SOCIALS =========================');
  for (const player of dataset.players) {
    line(lines, `INSERT INTO Roster (player_id, team_id, join_date, leave_date, salary, jersey_number, rank_tier_id) SELECT player_id, @tm_${player.teamKey}, '2026-08-29', '2026-08-30', NULL, ${player.rowInTeam ?? jerseyNumber(player)}, @tier_${tierVar(player.tier)} FROM Players WHERE ign = '${sql(player.dbIgn)}';`);
  }
  line(lines);
  for (const player of dataset.players) {
    line(lines, `INSERT INTO SocialAccount (platform, handle, profile_url, display_name, owner_type, player_id) SELECT 'x', '${sql(player.xHandle)}', '${sql(player.xUrl)}', '${sql(player.handle)}', 'player', player_id FROM Players WHERE ign = '${sql(player.dbIgn)}' AND NOT EXISTS (SELECT 1 FROM SocialAccount WHERE platform = 'x' AND handle = '${sql(player.xHandle)}');`);
  }
  line(lines);
  line(lines, 'INSERT INTO TournamentSocialConfig (tournament_id, track_from, track_until, resnapshot_days, is_active) VALUES');
  line(lines, `    (@t, '${TRACK_FROM}', '${TRACK_UNTIL}', 7, 1);`);
  line(lines);
  line(lines, '-- =============================== MATCHES ============================');
  for (const match of dataset.matches) emitMatch(lines, match, teamVars);
  line(lines);
  line(lines, '-- =============================== VERIFY =============================');
  line(lines, "SELECT 'effloresce seed applied' AS status");
  line(lines, `     , (SELECT COUNT(*) FROM Tournament WHERE name = '${sql(TOURNAMENT_NAME)}') AS tournament_rows          -- expect 1`);
  line(lines, '     , (SELECT COUNT(*) FROM Stage WHERE tournament_id = @t) AS stages                  -- expect 5');
  line(lines, '     , (SELECT COUNT(*) FROM Registration WHERE tournament_id = @t) AS registrations     -- expect 8');
  line(lines, '     , (SELECT COUNT(*) FROM `Match` WHERE tournament_id = @t) AS matches                -- expect 20');
  line(lines, '     , (SELECT COUNT(*) FROM MatchMap mm JOIN `Match` m ON m.match_id = mm.match_id WHERE m.tournament_id = @t) AS maps -- expect 30');
  line(lines, '     , (SELECT COUNT(*) FROM MatchMapScore mms JOIN `Match` m ON m.match_id = mms.match_id WHERE m.tournament_id = @t) AS map_scores -- expect 60');
  line(lines, `     , (SELECT COUNT(*) FROM Roster r JOIN Teams tm ON tm.team_id = r.team_id WHERE tm.team_name IN (${dataset.teams.map((t) => `'${sql(t.name)}'`).join(', ')})) AS roster_rows -- expect 40`);
  line(lines, `     , (SELECT COUNT(*) FROM SocialAccount sa JOIN Players p ON p.player_id = sa.player_id WHERE sa.platform = 'x' AND p.ign IN (${dataset.players.map((p) => `'${sql(p.dbIgn)}'`).join(', ')})) AS player_x_accounts -- expect 40`);
  line(lines, `     , (SELECT COUNT(*) FROM Teams WHERE team_name IN (${dataset.teams.map((t) => `'${sql(t.name)}'`).join(', ')}) AND logo_url IS NOT NULL) AS teams_with_logo; -- expect 8`);
  line(lines);
  line(lines, 'SELECT group_label, standing, competitor, wins, round_diff');
  line(lines, 'FROM v_public_group_standings');
  line(lines, 'WHERE tournament_id = @t');
  line(lines, 'ORDER BY group_label, standing;');
  line(lines);
  line(lines, 'SELECT * FROM v_map_integrity WHERE tournament_id = @t; -- expect exactly the Third Place row');
  line(lines);
  return lines.join('\n');
}

export function summaryText(dataset) {
  return [
    `Effloresce workbook: ${dataset.filePath}`,
    `sha256: ${dataset.sourceHash}`,
    `teams: ${dataset.teams.length}`,
    `roster rows: ${dataset.players.length}`,
    `players: ${dataset.players.length} sheet rows, ${dataset.newPlayers.length} new, ${dataset.reusedPlayers.length} reused, ${dataset.players.filter((p) => p.missingIgn).length} missing IGN suffix`,
    `player x accounts: ${dataset.players.length}`,
    `logos: ${dataset.teams.filter((t) => t.logoUrl).length}`,
    `matches: ${dataset.matches.length}`,
    `maps: ${dataset.matches.reduce((sum, m) => sum + m.maps.length, 0)}`,
    `map score rows: ${dataset.matches.reduce((sum, m) => sum + m.maps.length * 2, 0)}`,
    'known sheet bugs:',
    ...dataset.knownBugNotes.map((bug) => `- ${bug.cell} sheet=${bug.sheet} correct=${bug.correct} (${bug.why})`),
    `warnings: ${dataset.warnings.length}`,
  ].join('\n');
}

export function main(argv = process.argv.slice(2)) {
  const outIndex = argv.indexOf('--out');
  const outPath = outIndex >= 0 ? argv[outIndex + 1] : DEFAULT_OUT;
  if (outIndex >= 0 && !outPath) throw new Error('--out requires a path');
  const check = argv.includes('--check');
  const dataset = buildDataset(DEFAULT_XLSX);
  for (const warning of dataset.warnings) console.error(warning);
  console.log(summaryText(dataset));
  if (!check) {
    fs.writeFileSync(outPath, `${emitSql(dataset)}\n`, 'utf8');
    console.log(`wrote ${outPath}`);
  }
}

function emitMatch(lines, match, teamVars) {
  const winnerKey = teamVars.get(match.winner);
  const loserKey = teamVars.get(match.loser);
  line(lines, `-- ${match.stageName} round ${match.round} slot ${match.bracketSlot}: ${match.sideA} vs ${match.sideB}`);
  line(lines, 'INSERT INTO `Match` (tournament_id, stage_id, round, bracket_slot, group_label, scheduled_time, final_score) VALUES');
  line(lines, `    (@t, @s${match.stageNo}, ${match.round}, ${match.bracketSlot}, ${match.groupLabel ? `'${match.groupLabel}'` : 'NULL'}, '${match.scheduledTime}', '${match.finalScore}');`);
  line(lines, 'SET @m := LAST_INSERT_ID();');
  line(lines, 'INSERT INTO MatchParticipant (match_id, competitor_id, placement, points) VALUES');
  line(lines, `    (@m, @c_${winnerKey}, 1, ${match.mapsWon[match.winner]})`);
  line(lines, `  , (@m, @c_${loserKey}, 2, ${match.mapsWon[match.loser]});`);
  for (const map of match.maps) {
    line(lines, `INSERT INTO MatchMap (match_id, map_no) VALUES (@m, ${map.mapNo});`);
    line(lines, 'INSERT INTO MatchMapScore (match_id, map_no, competitor_id, rounds_won) VALUES');
    line(lines, `    (@m, ${map.mapNo}, @c_${teamVars.get(match.sideA)}, ${map.a})`);
    line(lines, `  , (@m, ${map.mapNo}, @c_${teamVars.get(match.sideB)}, ${map.b});`);
  }
}

function makeMatch(input) {
  const mapsWon = { [input.sideA]: 0, [input.sideB]: 0 };
  const roundDiff = { [input.sideA]: 0, [input.sideB]: 0 };
  for (const map of input.maps) {
    const winner = map.a > map.b ? input.sideA : input.sideB;
    mapsWon[winner] += 1;
    roundDiff[input.sideA] += map.a - map.b;
    roundDiff[input.sideB] += map.b - map.a;
  }
  const winner = mapsWon[input.sideA] > mapsWon[input.sideB] ? input.sideA : input.sideB;
  const loser = winner === input.sideA ? input.sideB : input.sideA;
  const finalScore = input.stageNo === 1
    ? `${winner === input.sideA ? input.maps[0].a : input.maps[0].b}-${winner === input.sideA ? input.maps[0].b : input.maps[0].a}`
    : `${mapsWon[winner]}-${mapsWon[loser]}`;
  return { ...input, mapsWon, roundDiff, winner, loser, finalScore };
}

function readMaps(sheet, rows, scoreCols) {
  const maps = [];
  for (const col of scoreCols) {
    const a = sheet.value(`${col}${rows[0]}`);
    const b = sheet.value(`${col}${rows[1]}`);
    const emptyA = a === null || a === '';
    const emptyB = b === null || b === '';
    if ((emptyA && emptyB) || (Number(a) === 0 && Number(b) === 0)) continue;
    if (emptyA || emptyB) throw new Error(`partial map score at ${col}${rows[0]}:${col}${rows[1]}`);
    if (Number(a) === Number(b)) throw new Error(`tied Valorant map at ${col}${rows[0]}:${col}${rows[1]}`);
    maps.push({ mapNo: maps.length + 1, a: Number(a), b: Number(b) });
  }
  return maps;
}

function checkGroupTable(wb, result, notes) {
  const sheet = wb.sheet('standings');
  for (let row = 4; row <= 12; row += 1) {
    const rawTeam = sheet.value(`D${row}`);
    if (!rawTeam) continue;
    const team = normalizeTeamName(rawTeam);
    const computed = [...result.groupStandings.A, ...result.groupStandings.B].find((s) => s.team === team);
    checkSheetValue(`standings!E${row}`, sheet.value(`E${row}`), computed.wins, notes);
    checkSheetValue(`standings!F${row}`, sheet.value(`F${row}`), computed.roundDiff, notes);
  }
}

function checkSeedTable(wb, result) {
  const sheet = wb.sheet('standings');
  for (let row = 4; row <= 11; row += 1) {
    checkSheetValue(`standings!H${row}`, sheet.value(`H${row}`), row - 3);
    checkSheetValue(`standings!J${row}`, normalizeTeamName(sheet.value(`J${row}`)), result.seeds[row - 4].team);
  }
}

function checkSemiSummary(wb, result, notes) {
  const sheet = wb.sheet('standings');
  const semis = result.matches.filter((m) => m.stageName === 'Semi Finals');
  for (let row = 4; row <= 7; row += 1) {
    const team = normalizeTeamName(sheet.value(`R${row}`));
    const match = semis.find((m) => m.sideA === team || m.sideB === team);
    checkSheetValue(`standings!S${row}`, sheet.value(`S${row}`), match.mapsWon[team], notes);
    checkSheetValue(`standings!T${row}`, sheet.value(`T${row}`), match.roundDiff[team], notes);
  }
}

function checkBracketSheet(wb, result) {
  const sheet = wb.sheet('Brackets');
  const qf = result.matches.filter((m) => m.stageName === 'Playoffs');
  checkBracketPairs(sheet, qf, 'P', 'Q', [[5, 6], [8, 9], [11, 12], [14, 15]]);
  const sf = result.matches.filter((m) => m.stageName === 'Semi Finals');
  checkBracketPairs(sheet, sf, 'V', 'W', [[7, 8], [10, 11]]);
  checkBracketPairs(sheet, result.matches.filter((m) => m.stageName === 'Finals'), 'AA', 'AB', [[9, 10]]);
  checkBracketPairs(sheet, result.matches.filter((m) => m.stageName === 'Third Place'), 'AA', 'AB', [[12, 13]]);
}

function checkBracketPairs(sheet, matches, teamCol, scoreCol, pairs) {
  for (let i = 0; i < pairs.length; i += 1) {
    const match = matches[i];
    for (const row of pairs[i]) {
      const rawTeam = sheet.value(`${teamCol}${row}`);
      if (!rawTeam) continue;
      const team = normalizeTeamName(rawTeam);
      checkSheetValue(`Brackets!${scoreCol}${row}`, sheet.value(`${scoreCol}${row}`), match.mapsWon[team]);
    }
  }
}

function checkExpectedSeries(matches) {
  const expected = [
    ['Playoffs', 'Team Frausto', 'Team Sierra', '2-0', [[13, 3], [13, 5]]],
    ['Playoffs', 'Team Amrenoodle', 'Team Koow', '2-1', [[13, 8], [11, 13], [13, 10]]],
    ['Playoffs', 'Team Jade', 'Team Meilizzz', '2-0', [[13, 15], [3, 13]]],
    ['Playoffs', 'Team Dinghy', 'Team Todo', '2-1', [[16, 14], [6, 13], [10, 13]]],
    ['Semi Finals', 'Team Frausto', 'Team Amrenoodle', '2-1', [[11, 13], [13, 2], [11, 13]]],
    ['Semi Finals', 'Team Meilizzz', 'Team Todo', '2-0', [[13, 10], [13, 3]]],
    ['Finals', 'Team Amrenoodle', 'Team Meilizzz', '2-0', [[13, 7], [13, 6]]],
    ['Third Place', 'Team Frausto', 'Team Todo', '1-0', [[13, 7]]],
  ];
  const bracketMatches = matches.filter((m) => m.stageNo > 1);
  for (let i = 0; i < expected.length; i += 1) {
    const [stageName, sideA, sideB, score, maps] = expected[i];
    const match = bracketMatches[i];
    assertDeepEqual([match.stageName, match.sideA, match.sideB, match.finalScore], [stageName, sideA, sideB, score], `${stageName} expected series mismatch`);
    assertDeepEqual(match.maps.map((m) => [m.a, m.b]), maps, `${stageName} expected maps mismatch`);
  }
}

function assertExpectedGroups(groupStandings) {
  for (const [label, rows] of Object.entries(EXPECTED_GROUPS)) {
    assertDeepEqual(groupStandings[label].map((r) => [r.team, r.wins, r.roundDiff]), rows, `Group ${label} standings mismatch`);
  }
}

function summarizeResult(result) {
  return {
    matches: result.matches.length,
    maps: result.matches.reduce((sum, match) => sum + match.maps.length, 0),
    mapScoreRows: result.matches.reduce((sum, match) => sum + match.maps.length * 2, 0),
  };
}

function standingsSort(a, b) {
  return b.wins - a.wins || b.roundDiff - a.roundDiff || a.team.localeCompare(b.team);
}

// A near-miss is either a whole-string edit distance of 2 or less, or the same
// Riot tag with a similar name part. A shared tag alone is not evidence: tags
// like #NA1, #kitty or #coach are common, which is why the name part must also
// be within 3 edits.
export function findPossibleDuplicate(ign, existingIgns) {
  const norm = normalizeIgn(ign).toLowerCase();
  const [name, tag = null] = splitIgn(norm);
  for (const dbIgn of existingIgns) {
    const dbNorm = normalizeIgn(dbIgn).toLowerCase();
    const [dbName, dbTag = null] = splitIgn(dbNorm);
    if (levenshtein(norm, dbNorm) <= 2) return dbIgn;
    if (tag && dbTag && tag === dbTag && levenshtein(name, dbName) <= 3) return dbIgn;
  }
  return null;
}

function splitIgn(norm) {
  const at = norm.lastIndexOf('#');
  return at < 0 ? [norm] : [norm.slice(0, at), norm.slice(at + 1)];
}

function levenshtein(a, b) {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev.splice(0, prev.length, ...cur);
  }
  return prev[b.length];
}

function blockCols(start) {
  const starts = { B: ['B', 'C', 'D', 'E'], G: ['G', 'H', 'I', 'J'], L: ['L', 'M', 'N', 'O'], Q: ['Q', 'R', 'S', 'T'] };
  return starts[start];
}

function nullableText(value) {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

function text(value) {
  const v = nullableText(value);
  if (!v) throw new Error('expected text cell');
  return v.trim();
}

function teamKey(teamName) {
  return teamName.toLowerCase().replace(/^team\s+/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

function tierVar(tier) {
  return tier.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

function tierOrder(tier) {
  return ['PRO', 'Immortal/Radiant', 'Ascendant', 'Diamond', 'Plat and Below'].indexOf(tier);
}

function jerseyNumber(player) {
  return ((player.row - (player.row < 10 ? 4 : 12)) + 1);
}

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function sql(value) {
  return String(value).replace(/'/g, "''");
}

function line(lines, value = '') {
  lines.push(value);
}

function assertDeepEqual(actual, expected, message) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(err?.stack ?? err);
    process.exitCode = 1;
  }
}
