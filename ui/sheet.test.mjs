import test from 'node:test';
import assert from 'node:assert/strict';
import { mountSheet, hasUnsavedSheetEdits, unmountSheets } from './sheet.js';

test('file drops are guarded while mounted and read-only photos explain where to edit', () => {
  const previous = { document: globalThis.document, window: globalThis.window };
  const docListeners = new Map();
  const rootListeners = new Map();
  globalThis.document = {
    activeElement: null,
    addEventListener: (type, listener) => docListeners.set(type, listener),
    removeEventListener: (type, listener) => { if (docListeners.get(type) === listener) docListeners.delete(type); },
  };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const host = {
    addEventListener: (type, listener) => rootListeners.set(type, listener),
    classList: { contains: () => false }, contains: () => false, querySelectorAll: () => [],
    querySelector(selector) { return selector === '.sheet-scroll' ? null : this; },
  };
  try {
    const sheet = mountSheet(host, {
      columns: [{ key: 'leaderPhoto', type: 'image', readOnly: true, derived: true }],
      rows: [{ id: 1, leaderPhoto: '' }],
    });
    sheet.renderStatus = () => {};
    for (const type of ['dragover', 'drop']) {
      let prevented = false;
      docListeners.get(type)({ dataTransfer: { types: ['Files'] }, preventDefault() { prevented = true; } });
      assert.equal(prevented, true);
      docListeners.get(type)({ dataTransfer: { types: ['text/plain'] }, preventDefault() { assert.fail('text drags remain native'); } });
      rootListeners.get(type)({ dataTransfer: { types: ['text/plain'] }, preventDefault() { assert.fail('text drags remain native'); } });
    }
    const td = { dataset: { c: '0' }, parentElement: { dataset: { r: '0' } }, classList: { add() { assert.fail('read-only cells must not highlight'); } } };
    const event = { target: { closest: () => td }, dataTransfer: { types: ['Files'], files: [] }, preventDefault() {} };
    rootListeners.get('dragover')(event);
    rootListeners.get('drop')(event);
    assert.deepEqual(sheet.message, { kind: 'err', text: 'Change the leader photo on the Players tab.' });
    sheet.columns[0].key = 'photo';
    rootListeners.get('drop')(event);
    assert.equal(sheet.message.text, 'That photo is filled in for you.');
    sheet.destroy();
    assert.equal(docListeners.size, 0);
  } finally {
    unmountSheets();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

test('explicit save validates the whole sheet, preserves history and reports failures', async () => {
  const previous = { document: globalThis.document, window: globalThis.window };
  const listeners = { addEventListener() {}, removeEventListener() {} };
  globalThis.document = { ...listeners, activeElement: null };
  globalThis.window = { ...listeners };
  // Rendering is stubbed here; the browser QA script exercises the real DOM.
  const host = {
    ...listeners, classList: { contains: () => false },
    contains: () => false, querySelectorAll: () => [],
    querySelector(selector) { return selector === '.sheet-scroll' ? null : this; },
  };
  const columns = [{ key: 'name', label: 'Name', required: true }];
  const mount = (options = {}) => {
    const sheet = mountSheet(host, { columns, allowAdd: true, allowDelete: true, ...options });
    for (const method of ['render', 'renderStatus', 'focusGrid', 'paintSelection', 'scrollActive']) sheet[method] = () => {};
    return sheet;
  };
  let stored = [{ id: 1, name: 'Original' }];
  let nextId = 2;
  const submitted = [];
  const onSave = (diff) => {
    submitted.push(diff);
    for (const { rid } of diff.removed) stored = stored.filter((row) => String(row.id) !== rid);
    for (const { rid, after } of diff.updated) stored = stored.map((row) => String(row.id) === rid ? { ...after, id: row.id } : row);
    for (const { row } of diff.added) stored.push({ ...row, id: nextId++ });
    return { ok: true, rows: stored };
  };
  try {
    const sheet = mount({ rows: stored, onSave });
    assert.match(sheet.html(), /placeholder="Search rows"/);
    assert.doesNotMatch(sheet.html(), /sheet-tools|sheet-hint/);
    assert.match(sheet.statusHtml(), /Press SAVE CHANGES when you are done/);
    assert.match(sheet.statusHtml(), /data-save disabled>SAVE CHANGES/);
    assert.match(sheet.statusHtml(), /data-discard disabled/);
    assert.equal(sheet.errors.size, 0, 'empty tail rows do not need validation');
    assert.equal(hasUnsavedSheetEdits(), false);
    sheet.active = sheet.anchor = { r: 0, c: 0 };
    sheet.clearRange();
    assert.equal(sheet.isDirty(), true);
    assert.equal(hasUnsavedSheetEdits(), true);
    assert.equal(submitted.length, 0, 'checking navigation does not save');
    assert.match(sheet.statusHtml(), /Not saved yet · 1 cell changed/);
    assert.match(sheet.statusHtml(), /data-save>SAVE CHANGES/);
    assert.match(sheet.statusHtml(), /1 cell needs a fix/);
    assert.match(sheet.statusHtml(), /sheet-status-mid err/);
    let warned = false;
    sheet.onBeforeUnload({ preventDefault() { warned = true; } });
    assert.equal(warned, true);
    await sheet.save();
    assert.equal(submitted.length, 0);
    assert.equal(sheet.message.text, 'Fix 1 cell before saving: required');
    assert.match(sheet.statusHtml(), /data-jump-error>Show me/);

    sheet.pasteText('Fixed');
    const diff = sheet.diff();
    const historyLength = sheet.undoStack.length;
    await sheet.save();
    assert.deepEqual(submitted, [diff]);
    assert.equal(diff.updated.length, 1);
    assert.equal(sheet.message.text, 'Saved · 1 cell changed');
    assert.equal(sheet.isDirty(), false);
    assert.equal(hasUnsavedSheetEdits(), false);
    assert.equal(sheet.undoStack.length, historyLength);
    assert.equal(sheet.rows.filter((row) => sheet.isPhantom(row)).length, 5);
    sheet.onBeforeUnload({ preventDefault() { assert.fail('clean sheets do not warn'); } });
    await sheet.save();
    assert.equal(sheet.message.text, 'Nothing to save');
    assert.equal(submitted.length, 1);

    sheet.pasteText('Another change');
    sheet.discard();
    assert.equal(sheet.rows[0].name, 'Fixed');
    assert.equal(sheet.message.text, 'Changes discarded');
    assert.equal(sheet.isDirty(), false);

    sheet.active = sheet.anchor = { r: 1, c: 0 };
    sheet.pasteText('Added');
    const addedRid = sheet.rows[1]._rid;
    sheet.pasteText('Renamed');
    sheet.undoOnce();
    await sheet.save();
    assert.equal(sheet.message.text, 'Saved · 1 new row');
    assert.equal(sheet.redoStack.length, 1);
    assert.ok(!sheet.undoStack[0].some((row) => row._rid === addedRid || row._rid === '2'));
    assert.equal(sheet.redoStack[0].find((row) => row.name === 'Renamed')._rid, '2');
    sheet.redoOnce();
    assert.match(sheet.statusHtml(), /Not saved yet · 1 cell changed/);
    await sheet.save();
    sheet.undoOnce();
    assert.equal(sheet.rows[1].name, 'Added');
    assert.match(sheet.statusHtml(), /Not saved yet/);
    await sheet.save();
    assert.equal(sheet.redoStack.length, 1, 'saving keeps redo available');
    sheet.undoOnce();
    assert.equal(sheet.diff().removed[0].rid, '2');
    await sheet.save();
    assert.equal(sheet.message.text, 'Saved · 1 row removed');

    sheet.active = sheet.anchor = { r: 0, c: 0 };
    sheet.pasteText('Retry');
    sheet.opts.onSave = () => { throw new Error('Connection lost'); };
    await sheet.save();
    assert.equal(sheet.baseMap.get('1').name, 'Fixed');
    assert.equal(sheet.rows[0].name, 'Retry');
    assert.equal(sheet.message.text, '1 row was not saved: connection lost');
    assert.equal(sheet.isDirty(), true);
    assert.match(sheet.statusHtml(), /data-jump-error>Show me/);
    sheet.active = sheet.anchor = { r: 1, c: 0 };
    assert.equal(sheet.jumpToFirstError(), true);
    assert.deepEqual(sheet.active, { r: 0, c: 0 });
    sheet.opts.onSave = onSave;
    await sheet.save();
    assert.equal(sheet.isDirty(), false);

    sheet.deleteSelectedRows();
    assert.match(sheet.statusHtml(), /Not saved yet · 1 row removed/);
    assert.equal(stored.length, 1, 'deletion waits for explicit save');
    sheet.opts.onSave = () => ({ ok: false, errors: { 1: 'Cannot remove' } });
    await sheet.save();
    assert.equal(sheet.baseline.length, 1, 'failed removal keeps the baseline');
    assert.equal(sheet.diff().removed.length, 1, 'failed removal stays pending');
    sheet.discard();

    const partial = mount({ rows: [{ id: 10, name: 'Before' }, { id: 11, name: 'Other' }], onSave: () => ({ ok: false, errors: { 11: 'Try again' } }) });
    partial.active = partial.anchor = { r: 0, c: 0 };
    partial.pasteText('After\nRetry');
    await partial.save();
    assert.equal(partial.baseMap.get('10').name, 'After');
    assert.equal(partial.baseMap.get('11').name, 'Other');
    assert.equal(partial.diff().updated.length, 1);
    partial.discard();

    const readOnly = mount({ readOnly: true, onSave });
    assert.match(readOnly.statusHtml(), /Read only/);
    assert.deepEqual([...readOnly.statusHtml().matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((match) => match[1]), ['EXPORT CSV']);
    await readOnly.save();

    let finish;
    sheet.opts.onSave = () => new Promise((resolve) => { finish = resolve; });
    sheet.active = sheet.anchor = { r: 0, c: 0 };
    sheet.pasteText('Pending');
    const pending = sheet.onKey({ key: 's', ctrlKey: true, preventDefault() {} });
    assert.equal(sheet.saving, true);
    assert.match(sheet.statusHtml(), /data-save disabled>SAVING/);
    await sheet.save();
    sheet.rows = sheet.baseline.map((row) => ({ ...row }));
    assert.equal(sheet.isDirty(), false);
    assert.equal(hasUnsavedSheetEdits(), true, 'a pending save guards navigation even without a diff');
    finish({ ok: true });
    await pending;
    assert.equal(hasUnsavedSheetEdits(), false);
    sheet.pasteText('Unsaved on exit');
    sheet.opts.onSave = () => assert.fail('unmounting must not save');
    sheet.destroy();
    assert.equal(sheet.isDirty(), true);
    assert.equal(hasUnsavedSheetEdits(), false);
  } finally {
    unmountSheets();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});
