// Star Tournaments · sheet core.
// Pure helpers behind the spreadsheet grid (ui/sheet.js): cell references,
// tab-separated clipboard text, typed cell values, sorting, filtering, paste
// placement, validation and change detection. No DOM here, so node:test
// covers every branch. Column shape (shared with ui/sheet.js):
//   { key, label, type: 'text' | 'link' | 'number' | 'bool' | 'enum' | 'image',
//     options: [{ value, label }], width, readOnly: bool | (row) => bool,
//     required, unique, validate: (value, row) => message | null, derived }
// An image cell holds a data URL string or ''.

export function colLetter(index) {
  let n = Math.max(0, Math.floor(Number(index) || 0));
  let out = '';
  for (;;) {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
    if (n < 0) break;
  }
  return out;
}

export function cellRef(col, rowNumber) {
  return `${colLetter(col)}${rowNumber}`;
}

// Tab-separated text the way Google Sheets and Excel put it on the clipboard:
// tabs between cells, newlines between rows, and a cell wrapped in double
// quotes when it contains a tab, a newline or a quote ("" escapes a quote).
export function parseTsv(text) {
  const src = String(text ?? '').replace(/\r\n?/g, '\n');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i += 2; continue; }
        quoted = false;
        i += 1;
        continue;
      }
      cell += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && cell === '') { quoted = true; i += 1; continue; }
    if (ch === '\t') { row.push(cell); cell = ''; i += 1; continue; }
    if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i += 1; continue; }
    cell += ch;
    i += 1;
  }
  row.push(cell);
  rows.push(row);
  const last = rows[rows.length - 1];
  if (rows.length > 1 && last.length === 1 && last[0] === '') rows.pop();
  return rows;
}

export function toTsv(matrix) {
  return matrix
    .map((row) => row.map((value) => {
      const s = value === null || value === undefined ? '' : String(value);
      return /[\t\n"]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    }).join('\t'))
    .join('\n');
}

export function normalizeRange(a, b) {
  return {
    r0: Math.min(a.r, b.r),
    c0: Math.min(a.c, b.c),
    r1: Math.max(a.r, b.r),
    c1: Math.max(a.c, b.c),
  };
}

export function isBlank(value) {
  return value === null || value === undefined || value === ''
    || (typeof value === 'number' && Number.isNaN(value));
}

export function isRowBlank(row, columns) {
  return columns.filter((column) => !column.derived).every((column) => isBlank(row[column.key]) || row[column.key] === false);
}

const TRUE_WORDS = new Set(['true', 'yes', 'y', '1', 'x', 'on', 'checked', '✓', '✔']);

export function parseBool(raw) {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw !== 0;
  return TRUE_WORDS.has(String(raw ?? '').trim().toLowerCase());
}

function normKey(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

// Text typed or pasted into a cell -> the value the column stores. Unparsable
// numbers and unknown enum labels keep the raw text so validateRows can flag
// the cell instead of silently dropping what the user typed.
export function coerce(column, raw) {
  const type = column.type || 'text';
  const input = raw === null || raw === undefined ? '' : raw;
  if (type === 'image') {
    const s = String(input ?? '').trim();
    return s.startsWith('data:image/') ? s : '';
  }
  if (type === 'bool') return parseBool(input);
  if (type === 'number') {
    if (typeof input === 'number') return input;
    const s = String(input).trim();
    if (s === '') return null;
    const cleaned = s.replace(/[,\s$]/g, '');
    const n = Number(cleaned);
    return cleaned !== '' && Number.isFinite(n) ? n : s;
  }
  if (type === 'enum') {
    const options = column.options || [];
    if (typeof input !== 'string' && options.some((o) => o.value === input)) return input;
    const s = String(input).trim();
    if (s === '') return null;
    const key = normKey(s);
    const hit = options.find((o) => normKey(o.label) === key || normKey(o.value) === key);
    return hit ? hit.value : s;
  }
  return String(input).trim();
}

export function formatCell(column, value) {
  const type = column.type || 'text';
  if (type === 'image') return '';
  if (value === null || value === undefined) return '';
  if (type === 'bool') return value ? 'TRUE' : 'FALSE';
  if (type === 'number') {
    if (typeof value !== 'number') return String(value);
    return column.format ? column.format(value) : value.toLocaleString('en-US');
  }
  if (type === 'enum') {
    const hit = (column.options || []).find((o) => o.value === value);
    return hit ? hit.label : String(value);
  }
  return String(value);
}

// What goes on the clipboard: plain numbers (no grouping) so Sheets parses
// them, TRUE/FALSE for checkboxes, labels for enums.
export function copyText(column, value) {
  if (column.type === 'image') return '';
  if (value === null || value === undefined) return '';
  if ((column.type || 'text') === 'number' && typeof value === 'number') return String(value);
  return formatCell(column, value);
}

export function compareCells(column, a, b) {
  const type = column.type || 'text';
  if (type === 'image') return (a ? 1 : 0) - (b ? 1 : 0);
  if (type === 'number' && typeof a === 'number' && typeof b === 'number') return a - b;
  if (type === 'bool') return (a ? 1 : 0) - (b ? 1 : 0);
  return formatCell(column, a).localeCompare(formatCell(column, b), undefined, { numeric: true, sensitivity: 'base' });
}

// Sorted copy of a view (array of row indexes). Blank cells sink to the bottom
// in both directions, the way Sheets sorts. Stable on ties.
export function sortIndexes(rows, indexes, column, dir) {
  if (!column || !dir) return indexes.slice();
  const sign = dir === 'desc' ? -1 : 1;
  return indexes.slice().sort((ia, ib) => {
    const a = rows[ia][column.key];
    const b = rows[ib][column.key];
    const blankA = isBlank(a);
    const blankB = isBlank(b);
    if (blankA && blankB) return ia - ib;
    if (blankA) return 1;
    if (blankB) return -1;
    return sign * compareCells(column, a, b) || ia - ib;
  });
}

export function filterIndexes(rows, columns, term) {
  const needle = String(term ?? '').trim().toLowerCase();
  const all = rows.map((_, i) => i);
  if (!needle) return all;
  return all.filter((i) => columns.some((column) => formatCell(column, rows[i][column.key]).toLowerCase().includes(needle)));
}

// A pasted block whose first line names our columns (a Sheets header row) maps
// each pasted column onto ours by label. Returns the mapping or null.
export function matchHeaderRow(cells, columns) {
  if (!Array.isArray(cells) || cells.length < 2) return null;
  const map = cells.map((cell) => {
    const key = normKey(cell);
    if (!key) return null;
    const index = columns.findIndex((column) => normKey(column.label) === key || normKey(column.key) === key);
    return index >= 0 ? index : null;
  });
  const filled = cells.filter((cell) => String(cell ?? '').trim() !== '').length;
  const hits = map.filter((m) => m !== null).length;
  return hits >= 2 && hits * 2 >= filled ? map : null;
}

export function isCellReadOnly(column, row) {
  if (column.readOnly === true) return true;
  return typeof column.readOnly === 'function' ? Boolean(column.readOnly(row)) : false;
}

// Places a text matrix at `start` (view coordinates). Read-only cells are
// skipped, columns past the last one are dropped, rows past the end are added
// when allowAdd is set. `columnMap` (from matchHeaderRow) routes pasted column
// j onto our column columnMap[j]. Returns new arrays; the inputs are untouched.
export function applyPaste({ rows, view, columns, start, matrix, allowAdd = false, makeRow = () => ({}), columnMap = null }) {
  const next = rows.slice();
  const nextView = view.slice();
  const touched = [];
  let added = 0;
  matrix.forEach((line, i) => {
    const r = start.r + i;
    if (r >= nextView.length) {
      if (!allowAdd) return;
      next.push(makeRow());
      nextView.push(next.length - 1);
      added += 1;
    }
    const rowIndex = nextView[r];
    const row = { ...next[rowIndex] };
    let changed = false;
    line.forEach((text, j) => {
      const c = columnMap ? columnMap[j] : start.c + j;
      if (c === null || c === undefined) return;
      const column = columns[c];
      if (!column || isCellReadOnly(column, row)) return;
      if (column.type === 'image') return;
      row[column.key] = coerce(column, text);
      changed = true;
      touched.push({ r, c });
    });
    if (changed) next[rowIndex] = row;
  });
  return { rows: next, view: nextView, touched, added };
}

// Blank forms (null, undefined, '') compare equal; booleans compare as text.
export function sameCellValue(a, b) {
  const norm = (v) => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    return String(v);
  };
  return norm(a) === norm(b);
}

// Rows carry a stable `_rid` (the key field for loaded rows, "new-N" for rows
// added in the grid). The diff is what a page hands to its save handler.
export function diffRows(baseline, current, columns) {
  const base = new Map(baseline.map((row) => [row._rid, row]));
  const seen = new Set();
  const updated = [];
  const added = [];
  const fields = columns.filter((column) => !column.derived);
  for (const row of current) {
    seen.add(row._rid);
    const before = base.get(row._rid);
    if (!before) {
      added.push({ rid: row._rid, row });
      continue;
    }
    const changes = {};
    for (const column of fields) {
      if (!sameCellValue(before[column.key], row[column.key])) changes[column.key] = [before[column.key], row[column.key]];
    }
    if (Object.keys(changes).length) updated.push({ rid: row._rid, before, after: row, changes });
  }
  const removed = baseline.filter((row) => !seen.has(row._rid)).map((row) => ({ rid: row._rid, row }));
  return { updated, added, removed };
}

export function countChangedCells(diff) {
  return diff.updated.reduce((sum, entry) => sum + Object.keys(entry.changes).length, 0);
}

export function summarizeDiff(diff) {
  const parts = [];
  const cells = countChangedCells(diff);
  if (cells) parts.push(`${cells} ${cells === 1 ? 'cell' : 'cells'} changed`);
  if (diff.added.length) parts.push(`${diff.added.length} new ${diff.added.length === 1 ? 'row' : 'rows'}`);
  if (diff.removed.length) parts.push(`${diff.removed.length} ${diff.removed.length === 1 ? 'row' : 'rows'} removed`);
  return parts.join(' · ');
}

// rid -> Map(columnKey -> message). Checks types, required, unique, the
// column validators and an optional whole-row validator
// (row, rows) => { field, message } | null.
export function validateRows(rows, columns, validateRow = null) {
  const errors = new Map();
  const put = (rid, key, message) => {
    if (!errors.has(rid)) errors.set(rid, new Map());
    const perRow = errors.get(rid);
    if (!perRow.has(key)) perRow.set(key, String(message));
  };

  for (const row of rows) {
    for (const column of columns) {
      const value = row[column.key];
      const type = column.type || 'text';
      if (type === 'number' && typeof value === 'string' && value !== '') put(row._rid, column.key, 'must be a number');
      if (type === 'enum' && !isBlank(value) && !(column.options || []).some((o) => o.value === value)) put(row._rid, column.key, 'not a known option');
      if (column.required && isBlank(value)) put(row._rid, column.key, 'required');
      if (column.validate) {
        const message = column.validate(value, row);
        if (message) put(row._rid, column.key, message);
      }
    }
    if (validateRow) {
      const result = validateRow(row, rows);
      if (result && result.message) put(row._rid, result.field || columns[0].key, result.message);
    }
  }

  for (const column of columns.filter((c) => c.unique)) {
    const seen = new Map();
    for (const row of rows) {
      const value = row[column.key];
      if (isBlank(value)) continue;
      const key = normKey(formatCell(column, value));
      if (seen.has(key)) {
        put(row._rid, column.key, 'duplicate');
        put(seen.get(key), column.key, 'duplicate');
      } else {
        seen.set(key, row._rid);
      }
    }
  }
  return errors;
}

export function countErrors(errors) {
  let n = 0;
  for (const perRow of errors.values()) n += perRow.size;
  return n;
}

export function toCsv(matrix) {
  return matrix
    .map((row) => row.map((value) => {
      const s = value === null || value === undefined ? '' : String(value);
      return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    }).join(','))
    .join('\n');
}
