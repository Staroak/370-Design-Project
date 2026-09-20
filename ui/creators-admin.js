// Creator registry and booking sheet adapters.

import {
  CREATORS,
  CREATOR_ASSIGNMENTS,
  TOURNAMENTS,
  assignCreator,
  removeAssignment,
  removeCreator,
  saveCreator,
} from './data.js';

export const ROLES = ['streamer', 'host', 'caster', 'observer'];

const noAngles = (value) => (/[<>]/.test(String(value ?? '')) ? 'no < or > characters' : null);

function assignmentCount(creatorId) {
  return CREATOR_ASSIGNMENTS.filter((assignment) => assignment.creatorId === creatorId).length;
}

export function registryRows() {
  return CREATORS.map((creator) => ({
    id: creator.id,
    name: creator.name,
    twitch: creator.twitch,
    instagram: creator.instagram,
    twitter: creator.twitter,
    pic: creator.pic,
    events: assignmentCount(creator.id),
  }));
}

export const REGISTRY_COLUMNS = [
  { key: 'name', label: 'Name', type: 'text', width: 200, required: true, unique: true, validate: noAngles },
  { key: 'twitch', label: 'Twitch', type: 'link', width: 220, validate: noAngles },
  { key: 'instagram', label: 'Instagram', type: 'link', width: 220, validate: noAngles },
  { key: 'twitter', label: 'Twitter', type: 'link', width: 220, validate: noAngles },
  { key: 'pic', label: 'Profile pic URL', type: 'link', width: 240, validate: noAngles },
  { key: 'events', label: 'Events', type: 'number', width: 90, readOnly: true, derived: true },
];

export function registryRowRule(row) {
  if (!row.twitch && !row.instagram && !row.twitter) return { field: 'twitch', message: 'at least one link required' };
  return null;
}

export function saveRegistry(diff) {
  const errors = {};
  for (const { rid } of diff.removed) {
    const result = removeCreator(Number(rid));
    if (!result.ok) errors[rid] = result.error;
  }
  for (const { rid, after } of diff.updated) {
    const result = saveCreator(Number(rid), after);
    if (!result.ok) errors[rid] = result.error;
  }
  for (const { rid, row } of diff.added) {
    const result = saveCreator(null, row);
    if (!result.ok) errors[rid] = result.error;
  }
  return { ok: Object.keys(errors).length === 0, errors, rows: registryRows() };
}

export function assignmentRows() {
  return CREATOR_ASSIGNMENTS.map((assignment) => ({
    id: `${assignment.creatorId}:${assignment.code}`,
    creatorId: assignment.creatorId,
    code: assignment.code,
    role: assignment.role,
    rate: assignment.rate,
    status: 'Active',
  }));
}

export function assignmentColumns() {
  return [
    {
      key: 'creatorId', label: 'Creator', type: 'enum', width: 200, required: true,
      options: CREATORS.map((creator) => ({ value: creator.id, label: creator.name })),
    },
    {
      key: 'code', label: 'Event', type: 'enum', width: 250, required: true,
      options: TOURNAMENTS.map((event) => ({ value: event.code, label: event.name })),
    },
    {
      key: 'role', label: 'Role', type: 'enum', width: 130, required: true,
      options: ROLES.map((role) => ({ value: role, label: role.charAt(0).toUpperCase() + role.slice(1) })),
    },
    {
      key: 'rate', label: 'Rate', type: 'number', width: 100, required: true,
      validate: (value) => (typeof value === 'number' && value < 0 ? 'rate must be zero or more' : null),
    },
    { key: 'status', label: 'Status', type: 'text', width: 100, readOnly: true, derived: true },
  ];
}

export function assignmentRowRule(row, rows) {
  if (row.creatorId === null || row.code === null) return null;
  const twin = rows.find((other) => other !== row && other.creatorId === row.creatorId && other.code === row.code);
  return twin ? { field: 'code', message: 'already assigned to that event' } : null;
}

export function saveAssignments(diff) {
  const errors = {};
  for (const { row } of diff.removed) removeAssignment(row.creatorId, row.code);
  for (const { rid, before, after } of diff.updated) {
    removeAssignment(before.creatorId, before.code);
    const result = assignCreator({ creatorId: after.creatorId, code: after.code, role: after.role, rate: after.rate });
    if (!result.ok) {
      assignCreator({ creatorId: before.creatorId, code: before.code, role: before.role, rate: before.rate });
      errors[rid] = result.error;
    }
  }
  for (const { rid, row } of diff.added) {
    const result = assignCreator({ creatorId: row.creatorId, code: row.code, role: row.role, rate: row.rate });
    if (!result.ok) errors[rid] = result.error;
  }
  return { ok: Object.keys(errors).length === 0, errors, rows: assignmentRows() };
}

export const REGISTRY_EMPTY = 'No creators yet. Type into an empty row or paste from your sheet.';

export function assignmentRowsFor(code) {
  return assignmentRows().filter((row) => row.code === code);
}

export function assignmentColumnsFor(code) {
  return assignmentColumns().filter((column) => column.key !== 'code');
}

export function assignmentRowRuleFor(code) {
  return (row, rows) => rows.some((other) => other !== row && other.creatorId === row.creatorId)
    ? { field: 'creatorId', message: 'already booked for this event' } : null;
}

export function saveAssignmentsFor(code, diff) {
  const result = saveAssignments({
    added: diff.added.map((entry) => ({ ...entry, row: { ...entry.row, code } })),
    updated: diff.updated.map((entry) => ({ ...entry, before: { ...entry.before, code }, after: { ...entry.after, code } })),
    removed: diff.removed.map((entry) => ({ ...entry, row: { ...entry.row, code } })),
  });
  return { ...result, rows: assignmentRowsFor(code) };
}
