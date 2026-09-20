import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPaste,
  cellRef,
  coerce,
  colLetter,
  compareCells,
  copyText,
  countErrors,
  diffRows,
  filterIndexes,
  formatCell,
  isRowBlank,
  matchHeaderRow,
  normalizeRange,
  parseTsv,
  sortIndexes,
  summarizeDiff,
  toCsv,
  toTsv,
  validateRows,
} from './sheet-core.js';

const COLUMNS = [
  { key: 'name', label: 'NAME', type: 'text', required: true, unique: true },
  { key: 'twitch', label: 'TWITCH', type: 'link' },
  { key: 'rate', label: 'RATE', type: 'number' },
  { key: 'seeded', label: 'SEEDED', type: 'bool' },
  { key: 'role', label: 'ROLE', type: 'enum', options: [{ value: 'caster', label: 'CASTER' }, { value: 'host', label: 'HOST' }] },
  { key: 'events', label: 'EVENTS', type: 'number', readOnly: true, derived: true },
];

const row = (rid, fields) => ({ _rid: String(rid), name: '', twitch: '', rate: null, seeded: false, role: null, events: 0, ...fields });

test('isRowBlank ignores derived values and treats false as blank', () => {
  assert.equal(isRowBlank(row('new-1', { events: 5 }), COLUMNS), true);
  assert.equal(isRowBlank(row('new-1', { name: 'a' }), COLUMNS), false);
  assert.equal(isRowBlank(row('new-1', { seeded: true }), COLUMNS), false);
});

test('column letters and cell references follow the spreadsheet convention', () => {
  assert.equal(colLetter(0), 'A');
  assert.equal(colLetter(25), 'Z');
  assert.equal(colLetter(26), 'AA');
  assert.equal(colLetter(27), 'AB');
  assert.equal(colLetter(701), 'ZZ');
  assert.equal(colLetter(702), 'AAA');
  assert.equal(cellRef(2, 7), 'C7');
});

test('tsv parsing handles CRLF, quoted cells, escaped quotes and a trailing newline', () => {
  assert.deepEqual(parseTsv('a\tb\r\nc\td\r\n'), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(parseTsv('"multi\nline"\t"say ""hi"""\tplain'), [['multi\nline', 'say "hi"', 'plain']]);
  assert.deepEqual(parseTsv('one'), [['one']]);
  assert.deepEqual(parseTsv(''), [['']]);
  assert.deepEqual(parseTsv('a\t\tc'), [['a', '', 'c']]);
});

test('tsv and csv serialization quote only what needs quoting and round-trip', () => {
  const matrix = [['plain', 'has\ttab', 'has "quote"'], ['x', 'two\nlines', '']];
  assert.deepEqual(parseTsv(toTsv(matrix)), matrix);
  assert.equal(toTsv([['a', null], [undefined, 'b']]), 'a\t\n\tb');
  assert.equal(toCsv([['a,b', 'c'], ['"q"', 'd']]), '"a,b",c\n"""q""",d');
});

test('normalizeRange orders corners', () => {
  assert.deepEqual(normalizeRange({ r: 4, c: 1 }, { r: 1, c: 3 }), { r0: 1, c0: 1, r1: 4, c1: 3 });
});

test('coerce turns typed text into stored values and keeps bad input visible', () => {
  assert.equal(coerce(COLUMNS[2], ' 1,250 '), 1250);
  assert.equal(coerce(COLUMNS[2], '$40'), 40);
  assert.equal(coerce(COLUMNS[2], ''), null);
  assert.equal(coerce(COLUMNS[2], 'abc'), 'abc');
  assert.equal(coerce(COLUMNS[3], 'TRUE'), true);
  assert.equal(coerce(COLUMNS[3], 'yes'), true);
  assert.equal(coerce(COLUMNS[3], 'no'), false);
  assert.equal(coerce(COLUMNS[3], ''), false);
  assert.equal(coerce(COLUMNS[4], 'host'), 'host');
  assert.equal(coerce(COLUMNS[4], ' Caster '), 'caster');
  assert.equal(coerce(COLUMNS[4], 'Observer'), 'Observer');
  assert.equal(coerce(COLUMNS[4], ''), null);
  assert.equal(coerce(COLUMNS[0], '  Mikachu  '), 'Mikachu');
});

test('formatCell and copyText render what the grid shows and what the clipboard gets', () => {
  assert.equal(formatCell(COLUMNS[2], 1250), '1,250');
  assert.equal(copyText(COLUMNS[2], 1250), '1250');
  assert.equal(formatCell(COLUMNS[2], 'abc'), 'abc');
  assert.equal(formatCell(COLUMNS[3], true), 'TRUE');
  assert.equal(formatCell(COLUMNS[4], 'host'), 'HOST');
  assert.equal(formatCell(COLUMNS[4], 'zzz'), 'zzz');
  assert.equal(formatCell(COLUMNS[0], null), '');
});

test('image cells hold data urls, stay out of text and never take a paste', () => {
  const image = { key: 'avatar', type: 'image' };
  const value = 'data:image/png;base64,AAAA';
  assert.equal(coerce(image, value), value);
  assert.equal(coerce(image, 'hello'), '');
  assert.equal(formatCell(image, value), '');
  assert.equal(copyText(image, value), '');
  assert.ok(compareCells(image, value, '') > 0);
  const result = applyPaste({
    rows: [{ avatar: value, name: 'before' }], view: [0], columns: [image, { key: 'name', type: 'text' }],
    start: { r: 0, c: 0 }, matrix: [['hello', 'after']],
  });
  assert.equal(result.rows[0].avatar, value);
  assert.equal(result.rows[0].name, 'after');
});

test('sorting is type aware, natural for text, and sinks blanks in both directions', () => {
  const rows = [
    row(1, { name: 'item10', rate: 5 }),
    row(2, { name: '', rate: null }),
    row(3, { name: 'item2', rate: 50 }),
    row(4, { name: 'Item1', rate: 7 }),
  ];
  const all = [0, 1, 2, 3];
  assert.deepEqual(sortIndexes(rows, all, COLUMNS[0], 'asc'), [3, 2, 0, 1]);
  assert.deepEqual(sortIndexes(rows, all, COLUMNS[0], 'desc'), [0, 2, 3, 1]);
  assert.deepEqual(sortIndexes(rows, all, COLUMNS[2], 'asc'), [0, 3, 2, 1]);
  assert.deepEqual(sortIndexes(rows, all, COLUMNS[2], 'desc'), [2, 3, 0, 1]);
  assert.deepEqual(sortIndexes(rows, all, null, null), all);
  assert.ok(compareCells(COLUMNS[3], false, true) < 0);
});

test('filtering searches the displayed text of every column', () => {
  const rows = [row(1, { name: 'Fungster', role: 'host' }), row(2, { name: 'nsoju', rate: 1250 })];
  assert.deepEqual(filterIndexes(rows, COLUMNS, ''), [0, 1]);
  assert.deepEqual(filterIndexes(rows, COLUMNS, 'HOST'), [0]);
  assert.deepEqual(filterIndexes(rows, COLUMNS, '1,250'), [1]);
  assert.deepEqual(filterIndexes(rows, COLUMNS, 'nothing'), []);
});

test('a pasted header row is recognised by label and mapped onto our columns', () => {
  assert.deepEqual(matchHeaderRow(['Name', 'Twitch', 'Rate ($)', 'Discord'], COLUMNS), [0, 1, 2, null]);
  assert.deepEqual(matchHeaderRow(['name', 'rate'], COLUMNS), [0, 2]);
  assert.equal(matchHeaderRow(['Mikachu', 'twitch.tv/mika'], COLUMNS), null);
  assert.equal(matchHeaderRow(['Name'], COLUMNS), null);
});

test('applyPaste fills a block, skips read-only cells, and appends rows only when allowed', () => {
  const rows = [row(1, { name: 'a' }), row(2, { name: 'b' })];
  const view = [0, 1];
  const matrix = [['A', 'twitch.tv/a', '10', 'x', 'HOST', '99'], ['B', 'twitch.tv/b', 'oops', '', 'caster', '99'], ['C', '', '3', 'TRUE', '', '']];
  let counter = 0;
  const makeRow = () => row(`new-${++counter}`, {});

  const kept = applyPaste({ rows, view, columns: COLUMNS, start: { r: 0, c: 0 }, matrix, allowAdd: false, makeRow });
  assert.equal(kept.rows.length, 2);
  assert.equal(kept.added, 0);
  assert.equal(kept.rows[0].name, 'A');
  assert.equal(kept.rows[0].rate, 10);
  assert.equal(kept.rows[0].seeded, true);
  assert.equal(kept.rows[0].role, 'host');
  assert.equal(kept.rows[0].events, 0, 'read-only column untouched');
  assert.equal(kept.rows[1].rate, 'oops', 'unparsable number kept as text');
  assert.equal(rows[0].name, 'a', 'input rows untouched');

  const grown = applyPaste({ rows, view, columns: COLUMNS, start: { r: 1, c: 0 }, matrix, allowAdd: true, makeRow });
  assert.equal(grown.rows.length, 4);
  assert.equal(grown.added, 2);
  assert.deepEqual(grown.view, [0, 1, 2, 3]);
  assert.equal(grown.rows[3].name, 'C');
  assert.equal(grown.rows[3].seeded, true);
  assert.equal(grown.touched.length, 5 + 5 + 5);

  const mapped = applyPaste({ rows, view, columns: COLUMNS, start: { r: 0, c: 3 }, matrix: [['Z', '7']], columnMap: [0, 2] });
  assert.equal(mapped.rows[0].name, 'Z');
  assert.equal(mapped.rows[0].rate, 7);
  assert.equal(mapped.rows[0].seeded, false);
});

test('diffRows reports changed cells, added rows and removed rows by rid', () => {
  const baseline = [row(1, { name: 'a', rate: 1 }), row(2, { name: 'b' }), row(3, { name: 'c' })];
  const current = [
    { ...baseline[0], rate: 2, events: 5 },
    baseline[1],
    row('new-1', { name: 'd' }),
  ];
  const diff = diffRows(baseline, current, COLUMNS);
  assert.equal(diff.updated.length, 1);
  assert.deepEqual(diff.updated[0].changes, { rate: [1, 2] });
  assert.equal(diff.added.length, 1);
  assert.equal(diff.added[0].rid, 'new-1');
  assert.equal(diff.removed.length, 1);
  assert.equal(diff.removed[0].rid, '3');
  assert.equal(summarizeDiff(diff), '1 cell changed · 1 new row · 1 row removed');
  assert.equal(summarizeDiff(diffRows(baseline, baseline, COLUMNS)), '');
  assert.equal(diffRows([row(1, { rate: null })], [row(1, { rate: '' })], COLUMNS).updated.length, 0, 'blank forms are equal');
});

test('validateRows flags types, required, unknown options, duplicates and row rules', () => {
  const rows = [
    row(1, { name: 'dup', rate: 'abc', role: 'zzz' }),
    row(2, { name: 'DUP' }),
    row(3, { name: '', rate: 5 }),
  ];
  const errors = validateRows(rows, COLUMNS, (r) => (r.rate === 5 ? { field: 'rate', message: 'five is cursed' } : null));
  assert.equal(errors.get('1').get('rate'), 'must be a number');
  assert.equal(errors.get('1').get('role'), 'not a known option');
  assert.equal(errors.get('1').get('name'), 'duplicate');
  assert.equal(errors.get('2').get('name'), 'duplicate');
  assert.equal(errors.get('3').get('name'), 'required');
  assert.equal(errors.get('3').get('rate'), 'five is cursed');
  assert.equal(countErrors(errors), 6);
  assert.equal(countErrors(validateRows([row(9, { name: 'ok' })], COLUMNS)), 0);
});

