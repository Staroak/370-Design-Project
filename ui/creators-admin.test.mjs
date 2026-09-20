import test from 'node:test';
import assert from 'node:assert/strict';
import { CREATORS, CREATOR_ASSIGNMENTS } from './data.js';
import { registryRows, assignmentRowsFor, assignmentColumnsFor, assignmentRowRuleFor, saveAssignmentsFor } from './creators-admin.js';

const added = (row) => ({ updated: [], added: [{ rid: 'new-1', row }], removed: [] });

test('registry and tournament bookings return the expected rows and columns', () => {
  assert.equal(registryRows().length, CREATORS.length);
  assert.ok(assignmentRowsFor('CC').length > 0);
  assert.ok(assignmentRowsFor('CC').every((row) => row.code === 'CC'));
  assert.ok(assignmentColumnsFor('CC').every((column) => column.key !== 'code'));
  const row = { creatorId: 44 };
  assert.equal(assignmentRowRuleFor('SS')(row, [row]), null);
  assert.deepEqual(assignmentRowRuleFor('SS')(row, [row, { creatorId: 44 }]), { field: 'creatorId', message: 'already booked for this event' });
});

test('tournament bookings add, reject duplicates, update and remove within their event', () => {
  const otherBookings = CREATOR_ASSIGNMENTS.filter((entry) => entry.code !== 'SS').map((entry) => ({ ...entry }));
  const row = { creatorId: 44, role: 'host', rate: 120 };
  const result = saveAssignmentsFor('SS', added(row));
  assert.equal(result.ok, true);
  assert.ok(result.rows.every((entry) => entry.code === 'SS'));
  assert.ok(CREATOR_ASSIGNMENTS.some((entry) => entry.creatorId === 44 && entry.code === 'SS'));
  const duplicate = saveAssignmentsFor('SS', added({ ...row, code: 'CC' }));
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.errors['new-1'], /already/);
  const before = assignmentRowsFor('SS').find((entry) => entry.creatorId === 44);
  const update = { updated: [{ rid: before.id, before, after: { ...before, code: 'CC', rate: 150 } }], added: [], removed: [] };
  assert.equal(saveAssignmentsFor('SS', update).ok, true);
  assert.equal(assignmentRowsFor('SS').find((entry) => entry.creatorId === 44).rate, 150);
  const invalid = saveAssignmentsFor('SS', { ...update, updated: [{ ...update.updated[0], before: { ...before, rate: 150 }, after: { ...before, rate: -1 } }] });
  assert.equal(invalid.ok, false);
  assert.equal(assignmentRowsFor('SS').find((entry) => entry.creatorId === 44).rate, 150);
  assert.equal(saveAssignmentsFor('SS', { updated: [], added: [], removed: [{ rid: before.id, row: { ...before, code: 'CC' } }] }).ok, true);
  assert.ok(!CREATOR_ASSIGNMENTS.some((entry) => entry.creatorId === 44 && entry.code === 'SS'));
  assert.deepEqual(CREATOR_ASSIGNMENTS.filter((entry) => entry.code !== 'SS'), otherBookings);
});
