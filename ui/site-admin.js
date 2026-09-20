// Tournament and people sheet adapters.

import {
  TOURNAMENTS,
  TEAMS,
  TEAM_META,
  PLAYERS,
  createTeam,
  createPlayer,
  saveEventEdit,
  saveMatchTime,
  saveTeamEdit,
  savePlayerEdit,
  playerAvatar,
  setPlayerAvatar,
  teamAvatar,
  teamLogo,
  setTeamLogo,
  teamSocials,
  playerSocials,
  playerProfile,
  fieldTeamIds,
  tournament,
  matchesFor,
  registerTeam,
  unregisterTeam,
} from './data.js';

const noAngles = (value) => (/[<>]/.test(String(value ?? '')) ? 'no < or > characters' : null);
const PROFILE_FIELDS = ['rank', 'quote', 'bio'];

function sideName(side) {
  return typeof side === 'number' ? TEAMS[side] : side;
}

function matchLabel(m) {
  const t = tournament(m.t);
  if (t.format === 'series') return { long: `GAME ${m.round}`, short: `G${m.round}` };
  if (t.format === 'points') return { long: `LOBBY ${m.round}`, short: `L${m.round}` };
  const maxR = Math.max(...matchesFor(m.t).map((x) => x.round));
  if (m.round === maxR) return { long: 'GRAND FINAL', short: 'F' };
  if (m.round === maxR - 1) return { long: `SEMIFINAL ${m.slot}`, short: `SF${m.slot}` };
  return { long: `QUARTERFINAL ${m.slot}`, short: `QF${m.slot}` };
}

function competitors(m) {
  if (m.sides) return `${sideName(m.sides[0][0])} vs ${sideName(m.sides[1][0])}`;
  if (m.solo) return `${sideName(m.solo[0][0])} vs ${sideName(m.solo[1][0])}`;
  if (m.lobby) return '8 player lobby';
  return m.hint || 'TBD vs TBD';
}

export function sessionLabel(m) {
  return matchLabel(m).long;
}

export function scheduleRows() {
  return TOURNAMENTS.flatMap((t) => matchesFor(t.code).map((m) => ({
    id: m.id,
    event: t.name,
    session: sessionLabel(m),
    competitors: competitors(m),
    time: m.time || '',
  })));
}

export function teamRows() {
  return Object.entries(TEAMS).map(([id, name]) => {
    const teamId = Number(id);
    const meta = TEAM_META[teamId] || {};
    return {
      id: teamId,
      logo: teamLogo(teamId),
      leaderPhoto: teamAvatar(teamId),
      name,
      captain: meta.captain || '',
      founded: meta.founded || '',
      region: meta.region || '',
      ...teamSocials(teamId),
      players: Object.values(PLAYERS).filter((p) => p[1] === teamId).length,
    };
  });
}

export function playerRows() {
  return Object.entries(PLAYERS).map(([id, p]) => ({ id: Number(id), avatar: playerAvatar(Number(id)), ign: p[0], teamId: p[1], jersey: p[1] === 0 ? null : p[2], ...playerSocials(id), ...playerProfile(id) }));
}

export function teamOptions() {
  return [{ value: 0, label: 'Solo competitor' }, ...Object.entries(TEAMS).map(([id, name]) => ({ value: Number(id), label: name }))];
}

export const SCHEDULE_COLUMNS = [
  { key: 'event', label: 'Event', type: 'text', width: 240, readOnly: true, derived: true },
  { key: 'session', label: 'Session', type: 'text', width: 160, readOnly: true, derived: true },
  { key: 'competitors', label: 'Who plays', type: 'text', width: 320, readOnly: true, derived: true },
  { key: 'time', label: 'Time', type: 'text', width: 170, required: true, validate: noAngles },
];

export const TEAM_COLUMNS = [
  { key: 'logo', label: 'Logo', type: 'image', width: 92 },
  { key: 'leaderPhoto', label: 'Leader', type: 'image', width: 92, readOnly: true, derived: true },
  { key: 'name', label: 'Name', type: 'text', width: 230, required: true, unique: true, validate: noAngles },
  { key: 'captain', label: 'Captain', type: 'text', width: 180, required: true, validate: noAngles },
  { key: 'founded', label: 'Founded', type: 'text', width: 150, required: true, validate: noAngles },
  { key: 'region', label: 'Region', type: 'text', width: 110, required: true, validate: noAngles },
  { key: 'twitch', label: 'Twitch', type: 'link', width: 200, validate: noAngles },
  { key: 'instagram', label: 'Instagram', type: 'link', width: 200, validate: noAngles },
  { key: 'twitter', label: 'X', type: 'link', width: 200, validate: noAngles },
  { key: 'players', label: 'Players', type: 'number', width: 100, readOnly: true, derived: true },
];

export function playerColumns() {
  return [
    { key: 'avatar', label: 'Photo', type: 'image', width: 92 },
    { key: 'ign', label: 'IGN', type: 'text', width: 250, required: true, unique: true, validate: noAngles },
    { key: 'teamId', label: 'Team', type: 'enum', width: 230, required: true, options: teamOptions(), readOnly: (row) => !row.isNew },
    { key: 'jersey', label: 'Jersey', type: 'number', width: 100, readOnly: (row) => Number(row.teamId) === 0, validate: (value, row) => (row.teamId === null || row.teamId === undefined || Number(row.teamId) === 0 || (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 99) ? null : 'jersey must be 1 to 99') },
    { key: 'twitch', label: 'Twitch', type: 'link', width: 200, validate: noAngles },
    { key: 'instagram', label: 'Instagram', type: 'link', width: 200, validate: noAngles },
    { key: 'twitter', label: 'X', type: 'link', width: 200, validate: noAngles },
    { key: 'rank', label: 'Rank', type: 'text', width: 150, validate: noAngles },
    { key: 'quote', label: 'Quote', type: 'text', width: 320, validate: (value) => noAngles(value) || (String(value ?? '').length > 90 ? 'keep it under 90 characters' : null) },
    { key: 'bio', label: 'About', type: 'text', width: 380, validate: (value) => noAngles(value) || (String(value ?? '').length > 140 ? 'keep it under 140 characters' : null) },
  ];
}

export const PLAYER_COLUMNS = playerColumns();

export function saveSchedule(diff) {
  const errors = {};
  for (const { rid, after } of diff.updated) {
    const r = saveMatchTime(Number(rid), after.time);
    if (!r.ok) errors[rid] = r.error;
  }
  return { ok: Object.keys(errors).length === 0, errors, rows: scheduleRows() };
}

export function saveTeams(diff) {
  const errors = {};
  for (const { rid, after, changes } of diff.updated) {
    const r = saveTeamEdit(Number(rid), after);
    if (!r.ok) errors[rid] = r.error;
    if (changes && Object.hasOwn(changes, 'logo')) {
      const logo = setTeamLogo(Number(rid), after.logo);
      if (!logo.ok && !errors[rid]) errors[rid] = logo.error;
    }
  }
  for (const { rid, row } of diff.added) {
    const r = createTeam(row);
    if (!r.ok) errors[rid] = r.error;
    else if (typeof row.logo === 'string' && row.logo) {
      const logo = setTeamLogo(r.id, row.logo);
      if (!logo.ok && !errors[rid]) errors[rid] = logo.error;
    }
  }
  return { ok: Object.keys(errors).length === 0, errors, rows: teamRows() };
}

export function savePlayers(diff) {
  const errors = {};
  for (const { rid, after, changes } of diff.updated) {
    const r = savePlayerEdit(Number(rid), after);
    if (!r.ok) errors[rid] = r.error;
    if (changes && Object.hasOwn(changes, 'avatar')) {
      const photo = setPlayerAvatar(Number(rid), after.avatar);
      if (!photo.ok && !errors[rid]) errors[rid] = photo.error;
    }
  }
  for (const { rid, row } of diff.added) {
    const r = createPlayer(row);
    if (!r.ok) { errors[rid] = r.error; continue; }
    if (typeof row.avatar === 'string' && row.avatar) {
      const photo = setPlayerAvatar(r.id, row.avatar);
      if (!photo.ok && !errors[rid]) errors[rid] = photo.error;
    }
    if (PROFILE_FIELDS.some((key) => typeof row[key] === 'string' && row[key].trim())) {
      const created = PLAYERS[r.id];
      const profile = savePlayerEdit(r.id, { ...row, ign: created[0], jersey: created[2] });
      if (!profile.ok && !errors[rid]) errors[rid] = profile.error;
    }
  }
  return { ok: Object.keys(errors).length === 0, errors, rows: playerRows() };
}

const required = (value) => noAngles(value) || (String(value ?? '').trim() ? null : 'required');
const wholeNumber = (value) => (/^\d[\d,]*$/.test(String(value ?? '').replace(/\s/g, '')) ? null : 'whole number like 4,000');

export function detailsRows(code) {
  const t = tournament(code);
  return [
    { id: 'name', setting: 'Name', value: t.name, check: required },
    { id: 'prize', setting: 'Prize pool', value: t.prize, check: (value) => String(value ?? '').trim() ? wholeNumber(value) : null },
    { id: 'dates', setting: 'Dates', value: t.dates, check: noAngles },
    { id: 'note', setting: 'Note shown on the site', value: t.note || '' },
    { id: 'championMeta', setting: 'Champion note', value: t.championMeta || '', locked: !t.champion },
    { id: 'championPrize', setting: 'Champion prize text', value: t.championPrize || '', locked: !t.champion },
    { id: 'game', setting: 'Game', value: t.game, locked: true },
    { id: 'format', setting: 'Format', value: t.formatLabel, locked: true },
    { id: 'status', setting: 'Status', value: String(t.status || '').toUpperCase(), locked: true },
    { id: 'champion', setting: 'Champion', value: t.champion || '', locked: true },
    { id: 'teams', setting: 'Teams', value: teamRowsFor(code).map((row) => row.name).join(', '), locked: true },
  ];
}

export const DETAILS_COLUMNS = [
  { key: 'setting', label: 'Setting', type: 'text', width: 240, readOnly: true, derived: true },
  { key: 'value', label: 'Value', type: 'text', width: 560, readOnly: (row) => Boolean(row.locked), validate: (value, row) => (row.check ? row.check(value) : null) },
];

export function saveDetails(code, diff) {
  const fields = Object.fromEntries(detailsRows(code).map((row) => [row.id, row.value]));
  for (const { after } of diff.updated) fields[after.id] = after.value;
  const r = saveEventEdit(code, fields);
  const errors = {};
  if (!r.ok) for (const { rid } of diff.updated) errors[rid] = r.error;
  return { ok: r.ok, errors, rows: detailsRows(code) };
}

export function scheduleRowsFor(code) {
  return scheduleRows().filter((row) => matchesFor(code).some((m) => m.id === row.id))
    .map(({ event, ...row }) => row);
}

export const TOURNAMENT_SCHEDULE_COLUMNS = SCHEDULE_COLUMNS.filter((column) => column.key !== 'event');

export function teamRowsFor(code) {
  const rows = teamRows();
  return fieldTeamIds(code).map((id) => rows.find((row) => row.id === id)).filter(Boolean);
}

export function entrantRowsFor(code) {
  const t = tournament(code);
  const igns = matchesFor(code).flatMap((m) => (t.format === 'points' ? m.lobby || [] : t.format === 'series' ? m.solo || [] : []).map(([ign]) => ign));
  return [...new Set(igns)].map((ign) => ({ id: ign, ign }));
}

export function eventTeamColumns() {
  return [
    { key: 'leaderPhoto', label: 'Leader', type: 'image', width: 92, readOnly: true, derived: true },
    { key: 'teamId', label: 'Team', type: 'enum', width: 250, required: true, unique: true, options: teamOptions().filter((option) => option.value !== 0) },
    { key: 'captain', label: 'Leader Name', type: 'text', width: 180, readOnly: true, derived: true },
    { key: 'region', label: 'Region', type: 'text', width: 110, readOnly: true, derived: true },
    { key: 'players', label: 'Players', type: 'number', width: 100, readOnly: true, derived: true },
  ];
}

export function eventTeamRows(code) {
  return teamRowsFor(code).map(({ id, leaderPhoto, captain, region, players }) => ({ id, teamId: id, leaderPhoto, captain, region, players }));
}

export function saveEventTeams(code, diff) {
  const errors = {};
  for (const { rid, row } of diff.removed) {
    const result = unregisterTeam(code, Number(row.teamId));
    if (!result.ok) errors[rid] = result.error;
  }
  for (const { rid, before, after } of diff.updated) {
    if (Number(before.teamId) === Number(after.teamId)) continue;
    const removed = unregisterTeam(code, Number(before.teamId));
    if (!removed.ok) { errors[rid] = removed.error; continue; }
    const result = registerTeam(code, Number(after.teamId));
    if (!result.ok) {
      registerTeam(code, Number(before.teamId));
      errors[rid] = result.error;
    }
  }
  for (const { rid, row } of diff.added) {
    if (row.teamId == null || String(row.teamId).trim() === '') continue;
    const result = registerTeam(code, Number(row.teamId));
    if (!result.ok) errors[rid] = result.error;
  }
  return { ok: Object.keys(errors).length === 0, errors, rows: eventTeamRows(code) };
}

export const ENTRANT_COLUMNS = [
  { key: 'ign', label: 'IGN', type: 'text', width: 300, readOnly: true },
];
