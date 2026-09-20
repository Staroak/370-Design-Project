// Star Tournaments · spreadsheet grid.
// Google Sheets ergonomics inside the Nightwatch theme: lettered columns and
// numbered rows, a name box and formula bar, click-and-type cells, drag and
// shift ranges, arrow-key travel, copy and paste of whole blocks to and from
// Sheets, one-click sort, search, column resize, undo, and an explicit SAVE CHANGES that hands the page a diff.
// The pure logic lives in sheet-core.js.
//
//   const sheet = mountSheet(hostElement, {
//     columns, rows, keyField: 'id',
//     allowAdd, allowDelete, readOnly, frozenColumns: 1, storageKey, exportName,
//     newRow: () => ({}), validateRow: (row, rows) => ({ field, message }) | null,
//     onSave: async (diff) => ({ ok, errors: { [rid]: message }, rows }),
//     onSaved: (result) => {},
//   });
//   sheet.refresh(rows) · sheet.updateColumns(columns) · sheet.isDirty() · sheet.destroy()

import {
  applyPaste,
  cellRef,
  coerce,
  colLetter,
  copyText,
  countErrors,
  diffRows,
  filterIndexes,
  formatCell,
  isCellReadOnly,
  isRowBlank,
  matchHeaderRow,
  normalizeRange,
  parseTsv,
  sameCellValue,
  sortIndexes,
  summarizeDiff,
  toCsv,
  toTsv,
  validateRows,
} from './sheet-core.js';
import { STAR } from './ui-kit.js';

const mounted = new Set();
let uidCounter = 0;
let newCounter = 0;

export function hasUnsavedSheetEdits() {
  for (const sheet of mounted) {
    if (sheet.isDirty() || sheet.saving) return true;
  }
  return false;
}

export function unmountSheets() {
  for (const sheet of [...mounted]) sheet.destroy();
}

export function mountSheet(host, options) {
  const sheet = new Sheet(host, options);
  mounted.add(sheet);
  sheet.render();
  return sheet;
}

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const clone = (row) => ({ ...row });

const CHECK_SVG = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.2 L4.8 9 L10 3.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path></svg>';
const OPEN_SVG = '<svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 2 H2 V10 H10 V7"></path><path d="M7 2 H10 V5"></path><path d="M10 2 L5.5 6.5"></path></svg>';
const PHOTO_SVG = '<svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="1" y="1" width="10" height="10" rx="2"></rect><circle cx="6" cy="4.5" r="1.5"></circle><path d="M3 10 C3 6.5 9 6.5 9 10"></path></svg>';

async function readImageFile(file) {
  try {
    if (!file || !String(file.type).startsWith('image/')) return { ok: false, error: 'that file is not an image' };
    if (file.size > 8 * 1024 * 1024) return { ok: false, error: 'that image is over 8 MB, use a smaller one' };
    let source;
    if (typeof createImageBitmap === 'function') source = await createImageBitmap(file);
    else {
      const url = URL.createObjectURL(file);
      try {
        source = new Image();
        await new Promise((resolve, reject) => {
          source.onload = resolve;
          source.onerror = reject;
          source.src = url;
        });
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    const { width, height } = source;
    const side = Math.min(width, height);
    try {
      ctx.drawImage(source, (width - side) / 2, (height - side) / 2, side, side, 0, 0, 96, 96);
    } finally {
      if (source.close) source.close();
    }
    let dataUrl = ['image/png', 'image/gif', 'image/webp', 'image/svg+xml'].includes(file.type)
      ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.85);
    if (dataUrl.length > 150000) dataUrl = canvas.toDataURL('image/jpeg', 0.7);
    if (dataUrl.length > 150000) return { ok: false, error: 'that photo will not fit in the browser, use a smaller image' };
    return { ok: true, dataUrl };
  } catch {
    return { ok: false, error: 'that image could not be read' };
  }
}

function linkHref(text) {
  const s = String(text ?? '').trim();
  if (!s || /\s/.test(s) || !s.includes('.')) return null;
  return /^https?:\/\//i.test(s) ? s : `https://${s}`;
}

function editText(column, value) {
  if (value === null || value === undefined) return '';
  if ((column.type || 'text') === 'number' && typeof value === 'number') return String(value);
  return formatCell(column, value);
}

function normalizeColumn(column) {
  const options = (column.options || []).map((option) => (
    typeof option === 'object' && option !== null ? option : { value: option, label: String(option) }
  ));
  return { type: 'text', width: 160, ...column, options };
}

function blankFor(column) {
  if (column.type === 'image') return '';
  if (column.type === 'bool') return false;
  if (column.type === 'number' || column.type === 'enum') return null;
  return '';
}

class Sheet {
  constructor(host, options) {
    this.host = host;
    this.uid = `sheet-${++uidCounter}`;
    this.opts = {
      keyField: 'id',
      allowAdd: false,
      allowDelete: false,
      readOnly: false,
      blankRows: options.allowAdd && !options.readOnly ? 5 : 0,
      frozenColumns: 1,
      storageKey: null,
      exportName: 'sheet',
      emptyText: 'No rows yet',
      maxHeight: null,
      newRow: () => ({}),
      validateRow: null,
      onSave: null,
      onSaved: null,
      ...options,
    };
    this.columns = (options.columns || []).map(normalizeColumn);
    this.widths = this.loadWidths();
    this.sort = { key: null, dir: null };
    this.search = '';
    this.active = null;
    this.anchor = null;
    this.editing = null;
    this.undoStack = [];
    this.redoStack = [];
    this.message = null;
    this.saving = false;
    this.saveErrors = {};
    this.drag = null;
    this.resize = null;
    this.setRows(options.rows || []);

    this.onDocMove = (event) => this.docMove(event);
    this.onDocUp = () => this.docUp();
    this.onDocDragOver = (event) => {
      if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
      event.preventDefault();
    };
    this.onDocDrop = (event) => {
      if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
      event.preventDefault();
    };
    this.onBeforeUnload = (event) => {
      if (!this.isDirty()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    document.addEventListener('mousemove', this.onDocMove);
    document.addEventListener('mouseup', this.onDocUp);
    document.addEventListener('dragover', this.onDocDragOver);
    document.addEventListener('drop', this.onDocDrop);
    window.addEventListener('beforeunload', this.onBeforeUnload);
  }

  /* ---------- data ---------- */

  setRows(rows) {
    this.baseline = rows.map((row) => ({ ...row, _rid: String(row[this.opts.keyField]) }));
    this.baseMap = new Map(this.baseline.map((row) => [row._rid, row]));
    this.rows = this.baseline.map(clone);
    this.saveErrors = {};
    this.ensureBlankTail();
    this.recomputeView();
    this.revalidate();
  }

  recomputeView() {
    this.view = filterIndexes(this.rows, this.columns, this.search);
    this.clampSelection();
  }

  revalidate() {
    this.errors = validateRows(this.rows.filter((row) => !this.isPhantom(row)), this.columns, this.opts.validateRow);
  }

  diff() {
    const d = diffRows(this.baseline, this.rows, this.columns);
    d.added = d.added.filter((entry) => !this.isPhantom(entry.row));
    return d;
  }

  isDirty() {
    const diff = this.diff();
    return diff.updated.length + diff.added.length + diff.removed.length > 0;
  }

  makeRow() {
    const row = {};
    for (const column of this.columns) row[column.key] = blankFor(column);
    return { ...row, ...this.opts.newRow(), _rid: `new-${++newCounter}` };
  }

  isPhantom(row) {
    return String(row._rid).startsWith('new-') && isRowBlank(row, this.columns);
  }

  ensureBlankTail({ trim = true } = {}) {
    if (!this.opts.blankRows) return 0;
    let trailing = 0;
    for (let i = this.rows.length - 1; i >= 0 && this.isPhantom(this.rows[i]); i -= 1) trailing += 1;
    let appended = 0;
    if (trim && trailing > this.opts.blankRows) {
      this.rows = this.rows.slice(0, this.rows.length - (trailing - this.opts.blankRows));
      trailing = this.opts.blankRows;
    }
    while (trailing < this.opts.blankRows) {
      this.rows = [...this.rows, this.makeRow()];
      trailing += 1;
      appended += 1;
    }
    return appended;
  }

  pushUndo() {
    this.undoStack.push(this.rows.map(clone));
    if (this.undoStack.length > 60) this.undoStack.shift();
    this.redoStack = [];
  }

  refresh(rows) {
    if (this.editing) this.cancelEdit(false);
    this.setRows(rows);
    this.undoStack = [];
    this.redoStack = [];
    this.message = null;
    this.render();
  }

  updateColumns(columns) {
    this.columns = columns.map(normalizeColumn);
    this.revalidate();
    this.render();
  }

  destroy() {
    this.destroyed = true;
    document.removeEventListener('mousemove', this.onDocMove);
    document.removeEventListener('mouseup', this.onDocUp);
    document.removeEventListener('dragover', this.onDocDragOver);
    document.removeEventListener('drop', this.onDocDrop);
    window.removeEventListener('beforeunload', this.onBeforeUnload);
    mounted.delete(this);
  }

  /* ---------- widths ---------- */

  loadWidths() {
    if (!this.opts.storageKey) return {};
    try {
      const raw = globalThis.localStorage && globalThis.localStorage.getItem(`st-sheet-widths:${this.opts.storageKey}`);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  saveWidths() {
    if (!this.opts.storageKey) return;
    try {
      if (globalThis.localStorage) globalThis.localStorage.setItem(`st-sheet-widths:${this.opts.storageKey}`, JSON.stringify(this.widths));
    } catch {
      // Blocked storage only loses the remembered widths.
    }
  }

  widthOf(column) {
    return Math.max(60, Number(this.widths[column.key]) || column.width || 160);
  }

  /* ---------- selection helpers ---------- */

  range() {
    if (!this.active) return null;
    return normalizeRange(this.anchor || this.active, this.active);
  }

  clampSelection() {
    const maxR = this.view.length - 1;
    const maxC = this.columns.length - 1;
    if (maxR < 0 || maxC < 0) {
      this.active = null;
      this.anchor = null;
      return;
    }
    const clamp = (cell) => (cell ? { r: Math.min(Math.max(0, cell.r), maxR), c: Math.min(Math.max(0, cell.c), maxC) } : null);
    this.active = clamp(this.active);
    this.anchor = clamp(this.anchor);
  }

  setActive(r, c, extend = false) {
    if (!this.view.length) return;
    const cell = {
      r: Math.min(Math.max(0, r), this.view.length - 1),
      c: Math.min(Math.max(0, c), this.columns.length - 1),
    };
    this.active = cell;
    if (!extend || !this.anchor) this.anchor = { ...cell };
    this.paintSelection();
    this.scrollActive();
  }

  move(dr, dc, extend = false) {
    if (!this.active) return this.setActive(0, 0);
    return this.setActive(this.active.r + dr, this.active.c + dc, extend);
  }

  rowAt(r) {
    return this.rows[this.view[r]];
  }

  cellEl(r, c) {
    const tr = this.tbody && this.tbody.children[r];
    return tr ? tr.children[c + 1] : null;
  }

  scrollActive() {
    const td = this.active && this.cellEl(this.active.r, this.active.c);
    if (td) td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  focusGrid() {
    if (this.clip) this.clip.focus({ preventScroll: true });
  }

  /* ---------- rendering ---------- */

  frozenClass(c) {
    return c < this.opts.frozenColumns ? ' frozen' : '';
  }

  countText() {
    const total = this.rows.filter((row) => !this.isPhantom(row)).length;
    if (this.search.trim()) return `${this.view.length} of ${total} rows match`;
    return `${total} ${total === 1 ? 'row' : 'rows'}`;
  }

  deleteLabel() {
    const range = this.range();
    const n = range ? range.r1 - range.r0 + 1 : 0;
    return n > 1 ? `DELETE ${n} ROWS` : 'DELETE ROW';
  }

  cellClass(row, column, c) {
    const classes = ['sheet-td', `t-${column.type}`];
    if (c < this.opts.frozenColumns) classes.push('frozen');
    if (isCellReadOnly(column, row)) classes.push('ro');
    const base = this.baseMap.get(row._rid);
    if (base && !sameCellValue(base[column.key], row[column.key])) classes.push('dirty');
    const perRow = this.errors.get(row._rid);
    if (perRow && perRow.has(column.key)) classes.push('invalid');
    return classes.join(' ');
  }

  cellInner(row, column) {
    const value = row[column.key];
    if (column.type === 'image') {
      const src = String(value || '');
      const ok = src.startsWith('data:image/');
      const readOnly = isCellReadOnly(column, row);
      return `<div class="sheet-cell sheet-cell-photo">`
        + (ok
          ? `<img class="sheet-photo" src="${esc(src)}" alt="">`
          : `<span class="sheet-photo-empty">${PHOTO_SVG}<span>${esc(readOnly ? '–' : 'Drop')}</span></span>`)
        + `</div>`;
    }
    if (column.type === 'bool') {
      return `<div class="sheet-cell"><span class="sheet-check${value ? ' on' : ''}" data-toggle role="checkbox" aria-checked="${value ? 'true' : 'false'}">${CHECK_SVG}</span></div>`;
    }
    const text = formatCell(column, value);
    if (column.type === 'link') {
      const href = linkHref(text);
      const open = href
        ? `<a class="sheet-open" href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="Open ${esc(text)}" tabindex="-1">${OPEN_SVG}</a>`
        : '';
      return `<div class="sheet-cell"><span class="sheet-text">${esc(text)}</span>${open}</div>`;
    }
    return `<div class="sheet-cell"><span class="sheet-text">${esc(text)}</span></div>`;
  }

  cellHtml(row, column, c) {
    const perRow = this.errors.get(row._rid);
    const problem = perRow && perRow.get(column.key);
    return `<td class="${this.cellClass(row, column, c)}" data-c="${c}"${problem ? ` title="${esc(problem)}"` : isCellReadOnly(column, row) ? ' title="Filled in for you"' : column.type === 'image' ? ' title="Drop an image here, or click to choose a file"' : ''}>${this.cellInner(row, column)}</td>`;
  }

  rowHtml(row, r) {
    const isNew = !this.baseMap.has(row._rid);
    const phantom = this.isPhantom(row);
    const saveError = this.saveErrors[row._rid];
    const classes = [phantom ? 'sheet-ghost' : isNew ? 'is-new' : '', saveError ? 'has-error' : ''].filter(Boolean).join(' ');
    const title = phantom ? ' title="Empty row. Type to add."' : saveError ? ` title="${esc(saveError)}"` : isNew ? ' title="New row"' : '';
    return `<tr data-r="${r}"${classes ? ` class="${classes}"` : ''}><th class="sheet-rownum${isNew && !phantom ? ' is-new' : ''}" data-r="${r}"${title}>${r + 2}</th>${this.columns.map((column, c) => this.cellHtml(row, column, c)).join('')}</tr>`;
  }

  statusHtml() {
    const { readOnly } = this.opts;
    const summary = summarizeDiff(this.diff());
    const problems = countErrors(this.errors);
    const dirty = Boolean(summary);
    let mid = this.message
      ? `${this.message.kind === 'ok' ? STAR(11) : ''}${esc(this.message.text)}`
      : readOnly ? 'Read only. Sort, select and copy, or export the CSV.'
        : dirty ? `Not saved yet · ${esc(summary)}`
          : 'Click any cell and start typing. Enter or double-click edits in place. Dimmed cells are filled in for you. Press SAVE CHANGES when you are done.';
    const cls = this.message?.kind === 'err' || (!readOnly && problems) ? 'err'
      : this.message?.kind === 'ok' || dirty ? 'ok' : '';
    if (!readOnly && problems) {
      if (!(this.message?.kind === 'err' && this.message.text.startsWith('Fix '))) {
        mid += ` · ${problems} ${problems === 1 ? 'cell needs' : 'cells need'} a fix`;
      }
      mid += ' <button class="sheet-linkbtn" type="button" data-jump-error>Show me</button>';
    } else if (!readOnly && this.message?.kind === 'err' && Object.keys(this.saveErrors).length) {
      mid += ' <button class="sheet-linkbtn" type="button" data-jump-error>Show me</button>';
    }
    const buttons = `${readOnly ? '' : `
      <button class="btn-quiet" type="button" data-undo${this.undoStack.length ? '' : ' disabled'}>UNDO</button>
      <button class="btn-quiet" type="button" data-redo${this.redoStack.length ? '' : ' disabled'}>REDO</button>
      ${this.opts.allowDelete ? `<button class="btn-quiet" type="button" data-delete-rows${this.active ? '' : ' disabled'}>${this.deleteLabel()}</button>` : ''}
      ${this.opts.allowAdd ? '<button class="btn-quiet" type="button" data-add-row>ADD ROW</button>' : ''}`}
      <button class="btn-quiet" type="button" data-export>EXPORT CSV</button>${readOnly ? '' : `
      <button class="btn-quiet" type="button" data-discard${dirty ? '' : ' disabled'}>DISCARD</button>
      <button class="btn-gold" type="button" data-save${dirty && !this.saving ? '' : ' disabled'}>${this.saving ? 'SAVING' : 'SAVE CHANGES'}</button>`}`;
    return `<span class="sheet-count" data-count>${this.countText()}</span><span class="sheet-status-mid ${cls}">${mid}</span><span class="sheet-status-right">${buttons}</span>`;
  }

  html() {
    const { columns, rows, view } = this;
    const readOnly = this.opts.readOnly;
    const total = 48 + columns.reduce((sum, column) => sum + this.widthOf(column), 0);
    const cols = columns.map((column) => `<col style="width:${this.widthOf(column)}px">`).join('');
    const letters = columns.map((column, c) => `<th class="sheet-letter${this.frozenClass(c)}" data-c="${c}">${colLetter(c)}<span class="sheet-resize" data-resize="${c}" title="Drag to resize"></span></th>`).join('');
    const labels = columns.map((column, c) => {
      const sorted = this.sort.key === column.key && this.sort.dir;
      const arrow = sorted ? `<span class="sheet-sort">${this.sort.dir === 'asc' ? '▴' : '▾'}</span>` : '';
      return `<th class="sheet-label${this.frozenClass(c)}" data-c="${c}" title="Sort by ${esc(column.label)}"><span>${esc(column.label)}</span>${arrow}</th>`;
    }).join('');
    const body = view.length
      ? view.map((rowIndex, r) => this.rowHtml(rows[rowIndex], r)).join('')
      : `<tr class="sheet-empty"><td colspan="${columns.length + 1}">${esc(this.search.trim() ? 'No rows match' : this.opts.emptyText)}</td></tr>`;
    const datalists = columns
      .filter((column) => column.type === 'enum')
      .map((column) => `<datalist id="${this.uid}-${esc(column.key)}">${column.options.map((option) => `<option value="${esc(option.label)}"></option>`).join('')}</datalist>`)
      .join('');
    return `
      <div class="sheet${readOnly ? ' is-readonly' : ''}" data-sheet="${this.uid}">
        <div class="sheet-bar">
          <div class="sheet-namebox mono" data-namebox title="Active cell"></div>
          <div class="sheet-fx" aria-hidden="true">fx</div>
          <div class="sheet-formula mono" data-formula title="Active cell value"></div>
          <input class="search sheet-search" type="text" placeholder="Search rows" value="${esc(this.search)}" aria-label="Search rows">
        </div>
        <div class="sheet-frame"><div class="sheet-scroll"${this.opts.maxHeight ? ` style="max-height:${esc(this.opts.maxHeight)}"` : ''}>
          <table class="sheet-table" style="width:${total}px">
            <colgroup><col style="width:48px">${cols}</colgroup>
            <thead>
              <tr class="sheet-letters"><th class="sheet-rownum sheet-corner"></th>${letters}</tr>
              <tr class="sheet-labels"><th class="sheet-rownum">1</th>${labels}</tr>
            </thead>
            <tbody>${body}</tbody>
          </table>
        </div></div>
        <textarea class="sheet-clip" aria-label="Sheet keyboard and clipboard target"></textarea>
        <div class="sheet-status" data-status>${this.statusHtml()}</div>
        ${datalists}
      </div>`;
  }

  render() {
    if (this.destroyed) return;
    const activeEl = document.activeElement;
    const hadGrid = this.clip && activeEl === this.clip;
    const hadSearch = Boolean(activeEl && this.host.contains(activeEl) && activeEl.classList.contains('sheet-search'));
    const scroller = this.host.querySelector('.sheet-scroll');
    const scroll = scroller ? { top: scroller.scrollTop, left: scroller.scrollLeft } : null;

    this.host.innerHTML = this.html();
    this.root = this.host.querySelector('.sheet');
    this.table = this.root.querySelector('table');
    this.tbody = this.table.querySelector('tbody');
    this.clip = this.root.querySelector('.sheet-clip');
    this.wire();

    if (scroll) {
      const next = this.root.querySelector('.sheet-scroll');
      next.scrollTop = scroll.top;
      next.scrollLeft = scroll.left;
    }
    if (hadSearch || this.focusSearchNext) {
      const search = this.root.querySelector('.sheet-search');
      search.focus({ preventScroll: true });
      search.setSelectionRange(search.value.length, search.value.length);
      this.focusSearchNext = false;
    } else if (hadGrid || this.focusGridNext) {
      this.focusGrid();
      this.focusGridNext = false;
    }
    this.paintSelection();
  }

  renderStatus() {
    const status = this.root && this.root.querySelector('[data-status]');
    if (status) status.innerHTML = this.statusHtml();
    const count = this.root && this.root.querySelector('[data-count]');
    if (count) count.textContent = this.countText();
  }

  paintSelection() {
    if (!this.root) return;
    this.root.querySelectorAll('.active, .sel').forEach((el) => el.classList.remove('active', 'sel'));
    const namebox = this.root.querySelector('[data-namebox]');
    const formula = this.root.querySelector('[data-formula]');
    const deleteButton = this.root.querySelector('[data-delete-rows]');
    const range = this.range();
    if (!range) {
      namebox.textContent = '';
      formula.textContent = '';
      if (deleteButton) deleteButton.disabled = true;
      return;
    }
    const letters = this.table.tHead.rows[0];
    for (let c = range.c0; c <= range.c1; c += 1) letters.children[c + 1]?.classList.add('sel');
    for (let r = range.r0; r <= range.r1; r += 1) {
      const tr = this.tbody.children[r];
      if (!tr || tr.classList.contains('sheet-empty')) continue;
      tr.children[0].classList.add('sel');
      for (let c = range.c0; c <= range.c1; c += 1) tr.children[c + 1]?.classList.add('sel');
    }
    const activeTd = this.cellEl(this.active.r, this.active.c);
    if (activeTd) activeTd.classList.add('active');
    const single = range.r0 === range.r1 && range.c0 === range.c1;
    namebox.textContent = single
      ? cellRef(this.active.c, this.active.r + 2)
      : `${cellRef(range.c0, range.r0 + 2)}:${cellRef(range.c1, range.r1 + 2)}`;
    const row = this.rowAt(this.active.r);
    const column = this.columns[this.active.c];
    formula.textContent = this.editing ? this.editing.input.value : row && column ? editText(column, row[column.key]) : '';
    if (deleteButton) {
      deleteButton.disabled = false;
      deleteButton.textContent = this.deleteLabel();
    }
  }

  /* ---------- wiring ---------- */

  wire() {
    const root = this.root;
    if (this.columns.some((column) => column.type === 'image')) {
      root.addEventListener('dragover', (event) => {
        if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
        const td = event.target.closest('td.t-image');
        if (this.dropTarget && this.dropTarget !== td) {
          this.dropTarget.classList.remove('drop-target');
          this.dropTarget = null;
        }
        if (!td || this.opts.readOnly) return;
        const r = Number(td.parentElement.dataset.r);
        const column = this.columns[Number(td.dataset.c)];
        const row = this.rowAt(r);
        if (!column || !row || isCellReadOnly(column, row) || this.isPhantom(row)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        td.classList.add('drop-target');
        this.dropTarget = td;
      });
      root.addEventListener('dragleave', (event) => {
        if (this.dropTarget && event.target.closest('td.t-image') === this.dropTarget) {
          this.dropTarget.classList.remove('drop-target');
          this.dropTarget = null;
        }
      });
      root.addEventListener('drop', (event) => {
        if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
        event.preventDefault();
        if (this.dropTarget) this.dropTarget.classList.remove('drop-target');
        this.dropTarget = null;
        const td = event.target.closest('td.t-image');
        if (!td) return;
        const r = Number(td.parentElement.dataset.r);
        const c = Number(td.dataset.c);
        const column = this.columns[c];
        const row = this.rowAt(r);
        if (!column || !row) return;
        if (this.opts.readOnly || isCellReadOnly(column, row)) return this.flash(column.key === 'leaderPhoto' ? 'Change the leader photo on the Players tab.' : 'That photo is filled in for you.', 'err');
        if (this.isPhantom(row)) return this.flash('Add the player first, then drop their photo.', 'err');
        this.applyImageFiles(r, c, event.dataTransfer.files);
      });
    }
    root.addEventListener('mousedown', (event) => this.onMouseDown(event));
    root.addEventListener('click', (event) => this.onClick(event));
    root.addEventListener('dblclick', (event) => {
      const td = event.target.closest('td[data-c]');
      if (!td || event.target.closest('.sheet-input, .sheet-open')) return;
      this.startEdit(Number(td.parentElement.dataset.r), Number(td.dataset.c));
    });
    this.clip.addEventListener('keydown', (event) => this.onKey(event));
    this.clip.addEventListener('copy', (event) => {
      event.preventDefault();
      const tsv = this.selectionTsv();
      if (tsv === null) return;
      event.clipboardData.setData('text/plain', tsv);
      this.flash(`Copied ${this.selectionCount()} ${this.selectionCount() === 1 ? 'cell' : 'cells'}. Paste into Google Sheets with Ctrl+V.`);
    });
    this.clip.addEventListener('cut', (event) => {
      event.preventDefault();
      const tsv = this.selectionTsv();
      if (tsv === null) return;
      event.clipboardData.setData('text/plain', tsv);
      if (!this.opts.readOnly) this.clearRange();
    });
    this.clip.addEventListener('paste', (event) => {
      event.preventDefault();
      const files = event.clipboardData && event.clipboardData.files;
      if (files && files.length && this.active) {
        const column = this.columns[this.active.c];
        if (column && column.type === 'image') {
          this.applyImageFiles(this.active.r, this.active.c, files);
          return;
        }
      }
      this.pasteText(event.clipboardData.getData('text/plain'));
    });
    this.clip.addEventListener('focus', () => root.classList.add('has-focus'));
    this.clip.addEventListener('blur', () => root.classList.remove('has-focus'));

    const search = root.querySelector('.sheet-search');
    search.addEventListener('input', () => {
      if (this.editing) this.commitEdit();
      this.search = search.value;
      this.recomputeView();
      this.active = null;
      this.anchor = null;
      this.focusSearchNext = true;
      this.render();
    });
    search.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        search.value = '';
        search.dispatchEvent(new Event('input'));
      }
      if (event.key === 'Enter' || event.key === 'ArrowDown') {
        event.preventDefault();
        this.focusGridNext = true;
        this.setActive(0, 0);
        this.focusGrid();
      }
    });
  }

  onMouseDown(event) {
    const target = event.target;
    if (event.button !== 0) return;
    if (target.closest('.sheet-open, .sheet-input, button, input, textarea, datalist')) return;

    const resize = target.closest('[data-resize]');
    if (resize) {
      event.preventDefault();
      const column = this.columns[Number(resize.dataset.resize)];
      this.resize = { column, startX: event.clientX, startWidth: this.widthOf(column) };
      return;
    }

    const td = target.closest('td[data-c]');
    if (td && !td.parentElement.classList.contains('sheet-empty')) {
      event.preventDefault();
      const r = Number(td.parentElement.dataset.r);
      const c = Number(td.dataset.c);
      if (this.editing) {
        if (this.editing.r === r && this.editing.c === c) return;
        this.commitEdit();
      }
      if (event.shiftKey && this.anchor) this.active = { r, c };
      else { this.anchor = { r, c }; this.active = { r, c }; }
      this.drag = 'cells';
      this.focusGrid();
      this.paintSelection();
      return;
    }

    const rownum = target.closest('th.sheet-rownum[data-r]');
    if (rownum) {
      event.preventDefault();
      if (this.editing) this.commitEdit();
      const r = Number(rownum.dataset.r);
      const last = this.columns.length - 1;
      if (event.shiftKey && this.anchor) { this.anchor = { r: this.anchor.r, c: 0 }; this.active = { r, c: last }; }
      else { this.anchor = { r, c: 0 }; this.active = { r, c: last }; }
      this.drag = 'rows';
      this.focusGrid();
      this.paintSelection();
      return;
    }

    const letter = target.closest('th.sheet-letter[data-c]');
    if (letter) {
      event.preventDefault();
      if (this.editing) this.commitEdit();
      if (!this.view.length) return;
      const c = Number(letter.dataset.c);
      const last = this.view.length - 1;
      if (event.shiftKey && this.anchor) { this.anchor = { r: 0, c: this.anchor.c }; this.active = { r: last, c }; }
      else { this.anchor = { r: 0, c }; this.active = { r: last, c }; }
      this.drag = 'cols';
      this.focusGrid();
      this.paintSelection();
      return;
    }

    if (target.closest('th.sheet-label')) event.preventDefault();
  }

  docMove(event) {
    if (this.resize) {
      const width = Math.max(60, this.resize.startWidth + event.clientX - this.resize.startX);
      this.widths[this.resize.column.key] = width;
      const index = this.columns.indexOf(this.resize.column);
      const col = this.table.querySelectorAll('colgroup col')[index + 1];
      if (col) col.style.width = `${width}px`;
      this.table.style.width = `${48 + this.columns.reduce((sum, column) => sum + this.widthOf(column), 0)}px`;
      return;
    }
    if (!this.drag) return;
    const el = document.elementFromPoint(event.clientX, event.clientY);
    if (!el || !this.table.contains(el)) return;
    const td = el.closest('td[data-c]');
    const rownum = el.closest('th.sheet-rownum[data-r]');
    const letter = el.closest('th.sheet-letter[data-c]');
    let r = null;
    let c = null;
    if (td) { r = Number(td.parentElement.dataset.r); c = Number(td.dataset.c); }
    else if (rownum) { r = Number(rownum.dataset.r); c = this.active.c; }
    else if (letter) { c = Number(letter.dataset.c); r = this.active.r; }
    if (r === null || Number.isNaN(r)) return;
    if (this.drag === 'rows') c = this.columns.length - 1;
    if (this.drag === 'cols') r = this.view.length - 1;
    if (this.active.r !== r || this.active.c !== c) {
      this.active = { r, c };
      this.paintSelection();
    }
  }

  docUp() {
    if (this.resize) {
      this.saveWidths();
      this.resize = null;
    }
    this.drag = null;
  }

  onClick(event) {
    const target = event.target;
    if (target.closest('[data-add-row]')) return this.addRow();
    if (target.closest('[data-export]')) return this.exportCsv();
    if (target.closest('[data-undo]')) return this.undoOnce();
    if (target.closest('[data-redo]')) return this.redoOnce();
    if (target.closest('[data-discard]')) return this.discard();
    if (target.closest('[data-save]')) return this.save();
    if (target.closest('[data-delete-rows]')) return this.deleteSelectedRows();
    if (target.closest('[data-jump-error]')) return this.jumpToFirstError();

    const toggle = target.closest('[data-toggle]');
    if (toggle) {
      const td = toggle.closest('td[data-c]');
      const r = Number(td.parentElement.dataset.r);
      const c = Number(td.dataset.c);
      this.toggleBool(r, c);
      return undefined;
    }

    const photo = target.closest('td.t-image');
    if (photo) {
      const r = Number(photo.parentElement.dataset.r);
      const c = Number(photo.dataset.c);
      const column = this.columns[c];
      const row = this.rowAt(r);
      if (!column || !row) return undefined;
      if (this.opts.readOnly || isCellReadOnly(column, row)) return this.flash(column.key === 'leaderPhoto' ? 'Change the leader photo on the Players tab.' : 'That photo is filled in for you.', 'err');
      if (this.isPhantom(row)) return this.flash('Add the player first, then drop their photo.', 'err');
      this.setActive(r, c);
      this.pickImage(r, c);
      return undefined;
    }

    const label = target.closest('th.sheet-label[data-c]');
    if (label) return this.toggleSort(this.columns[Number(label.dataset.c)].key);

    if (target.closest('[data-formula]') && this.active) return this.startEdit(this.active.r, this.active.c);
    return undefined;
  }

  onKey(event) {
    if (this.editing) return;
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (ctrl && key === 'z') { event.preventDefault(); return event.shiftKey ? this.redoOnce() : this.undoOnce(); }
    if (ctrl && key === 'y') { event.preventDefault(); return this.redoOnce(); }
    if (ctrl && key === 's') { event.preventDefault(); return this.save(); }
    const rowsCount = this.view.length;
    const colsCount = this.columns.length;
    if (!rowsCount || !colsCount) return;
    if (!this.active && !['Escape'].includes(event.key)) this.setActive(0, 0);
    const jump = (dr, dc) => {
      event.preventDefault();
      this.move(dr, dc, event.shiftKey);
    };
    switch (event.key) {
      case 'ArrowDown': return jump(ctrl ? rowsCount : 1, 0);
      case 'ArrowUp': return jump(ctrl ? -rowsCount : -1, 0);
      case 'ArrowRight': return jump(0, ctrl ? colsCount : 1);
      case 'ArrowLeft': return jump(0, ctrl ? -colsCount : -1);
      case 'PageDown': return jump(20, 0);
      case 'PageUp': return jump(-20, 0);
      case 'Tab':
        event.preventDefault();
        this.move(0, event.shiftKey ? -1 : 1);
        return undefined;
      case 'Home':
        event.preventDefault();
        return ctrl ? this.setActive(0, 0, event.shiftKey) : this.setActive(this.active.r, 0, event.shiftKey);
      case 'End':
        event.preventDefault();
        return ctrl ? this.setActive(rowsCount - 1, colsCount - 1, event.shiftKey) : this.setActive(this.active.r, colsCount - 1, event.shiftKey);
      case 'Enter':
        event.preventDefault();
        if (event.shiftKey) return this.move(-1, 0);
        if (this.columns[this.active.c].type === 'bool') return this.toggleBool(this.active.r, this.active.c);
        return this.startEdit(this.active.r, this.active.c);
      case 'F2':
        event.preventDefault();
        return this.startEdit(this.active.r, this.active.c);
      case 'Delete':
      case 'Backspace':
        event.preventDefault();
        return this.clearRange();
      case ' ':
        event.preventDefault();
        if (this.columns[this.active.c].type === 'bool') return this.toggleBool(this.active.r, this.active.c);
        return undefined;
      case 'Escape':
        event.preventDefault();
        this.message = null;
        this.renderStatus();
        return undefined;
      default:
        break;
    }
    if (ctrl) {
      if (key === 'a') { event.preventDefault(); return this.selectAll(); }
      if (key === '-') { event.preventDefault(); return this.deleteSelectedRows(); }
      return undefined;
    }
    if (event.key.length === 1 && !event.altKey) {
      event.preventDefault();
      return this.startEdit(this.active.r, this.active.c, { replace: true, initial: event.key });
    }
    return undefined;
  }

  /* ---------- selection actions ---------- */

  selectAll() {
    if (!this.view.length) return;
    this.anchor = { r: 0, c: 0 };
    this.active = { r: this.view.length - 1, c: this.columns.length - 1 };
    this.paintSelection();
  }

  selectionCount() {
    const range = this.range();
    return range ? (range.r1 - range.r0 + 1) * (range.c1 - range.c0 + 1) : 0;
  }

  selectionTsv() {
    const range = this.range();
    if (!range) return null;
    const matrix = [];
    for (let r = range.r0; r <= range.r1; r += 1) {
      const row = this.rowAt(r);
      const line = [];
      for (let c = range.c0; c <= range.c1; c += 1) line.push(copyText(this.columns[c], row[this.columns[c].key]));
      matrix.push(line);
    }
    return toTsv(matrix);
  }

  flash(text, kind = 'ok') {
    this.message = { kind, text };
    this.renderStatus();
  }

  /* ---------- editing ---------- */

  startEdit(r, c, { replace = false, initial = '' } = {}) {
    if (this.opts.readOnly) return this.flash('This sheet is read only. Select cells and copy them, or export the CSV.', 'err');
    const column = this.columns[c];
    const row = this.rowAt(r);
    if (!column || !row) return undefined;
    if (isCellReadOnly(column, row)) return this.flash(`${column.label} is filled in for you`, 'err');
    if (column.type === 'bool') return this.toggleBool(r, c);
    if (column.type === 'image') return this.pickImage(r, c);
    if (this.editing) this.commitEdit();
    this.anchor = { r, c };
    this.active = { r, c };
    this.paintSelection();
    const td = this.cellEl(r, c);
    if (!td) return undefined;
    const cell = td.querySelector('.sheet-cell');
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'sheet-input';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.value = replace ? initial : editText(column, row[column.key]);
    if (column.type === 'enum') input.setAttribute('list', `${this.uid}-${column.key}`);
    cell.innerHTML = '';
    cell.appendChild(input);
    td.classList.add('editing');
    this.editing = { r, c, input, replace, committed: false };
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
    input.addEventListener('keydown', (event) => this.onEditKey(event));
    input.addEventListener('input', () => {
      const formula = this.root.querySelector('[data-formula]');
      if (formula) formula.textContent = input.value;
    });
    input.addEventListener('blur', () => {
      if (this.editing && this.editing.input === input && !this.editing.committed) this.commitEdit();
    });
    const formula = this.root.querySelector('[data-formula]');
    if (formula) formula.textContent = input.value;
    return undefined;
  }

  onEditKey(event) {
    const editing = this.editing;
    if (!editing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      this.commitEdit();
      this.move(event.shiftKey ? -1 : 1, 0);
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      this.commitEdit();
      this.move(0, event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      this.cancelEdit();
      return;
    }
    if (editing.replace && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      this.commitEdit();
      this.move(event.key === 'ArrowDown' ? 1 : -1, 0);
    }
  }

  commitEdit() {
    const editing = this.editing;
    if (!editing || editing.committed) return;
    editing.committed = true;
    this.editing = null;
    const column = this.columns[editing.c];
    const rowIndex = this.view[editing.r];
    const row = this.rows[rowIndex];
    const value = coerce(column, editing.input.value);
    this.focusGridNext = document.activeElement === editing.input || document.activeElement === document.body;
    if (!row || sameCellValue(row[column.key], value)) {
      this.render();
      return;
    }
    this.pushUndo();
    const next = this.rows.slice();
    next[rowIndex] = { ...row, [column.key]: value };
    this.rows = next;
    const appended = this.ensureBlankTail({ trim: false });
    if (appended && !this.search.trim()) for (let i = this.rows.length - appended; i < this.rows.length; i += 1) this.view.push(i);
    this.revalidate();
    this.message = null;
    this.render();
  }

  setCellValue(r, c, value) {
    const column = this.columns[c];
    const row = this.rowAt(r);
    if (this.destroyed || this.opts.readOnly || !column || !row || isCellReadOnly(column, row) || this.isPhantom(row)) return false;
    if (sameCellValue(row[column.key], value)) return false;
    this.pushUndo();
    const next = this.rows.slice();
    next[this.view[r]] = { ...row, [column.key]: value };
    this.rows = next;
    const appended = this.ensureBlankTail({ trim: false });
    if (appended && !this.search.trim()) for (let i = this.rows.length - appended; i < this.rows.length; i += 1) this.view.push(i);
    this.revalidate();
    this.message = null;
    this.render();
    return true;
  }

  pickImage(r, c) {
    const column = this.columns[c];
    const row = this.rowAt(r);
    if (this.opts.readOnly || !column || !row || isCellReadOnly(column, row)) return;
    if (this.isPhantom(row)) return this.flash('Add the player first, then drop their photo.', 'err');
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.addEventListener('change', () => this.applyImageFiles(r, c, input.files));
    input.click();
  }

  async applyImageFiles(r, c, fileList) {
    const files = [...fileList].filter((f) => String(f.type).startsWith('image/'));
    if (!files.length) return this.flash('Drop an image file, such as a PNG or a JPEG.', 'err');
    const column = this.columns[c];
    if (this.opts.readOnly || !column || column.type !== 'image') return;
    let n = 0;
    let used = 0;
    for (const file of files) {
      const row = this.rowAt(r + used);
      if (!row || this.isPhantom(row)) break;
      if (isCellReadOnly(column, row)) return this.flash(column.key === 'leaderPhoto' ? 'Change the leader photo on the Players tab.' : 'That photo is filled in for you.', 'err');
      const result = await readImageFile(file);
      if (this.destroyed) return;
      if (!result.ok) return this.flash(result.error, 'err');
      if (this.setCellValue(r + used, c, result.dataUrl)) n += 1;
      used += 1;
    }
    if (!used) return this.flash('Add the player first, then drop their photo.', 'err');
    const left = files.length - used;
    if (left) this.flash(`${n} photos added, ${left} did not fit. Press SAVE CHANGES to keep them.`);
    else if (n === 1) this.flash('Photo added. Press SAVE CHANGES to keep it.');
    else this.flash(`${n} photos added. Press SAVE CHANGES to keep them.`);
  }

  cancelEdit(refocus = true) {
    const editing = this.editing;
    if (!editing) return;
    editing.committed = true;
    this.editing = null;
    this.focusGridNext = refocus;
    this.render();
  }

  toggleBool(r, c) {
    if (this.opts.readOnly) return this.flash('This sheet is read only. Select cells and copy them, or export the CSV.', 'err');
    const column = this.columns[c];
    const row = this.rowAt(r);
    if (!column || !row || isCellReadOnly(column, row)) return undefined;
    if (this.editing) this.commitEdit();
    this.pushUndo();
    const next = this.rows.slice();
    next[this.view[r]] = { ...row, [column.key]: !row[column.key] };
    this.rows = next;
    const appended = this.ensureBlankTail({ trim: false });
    if (appended && !this.search.trim()) for (let i = this.rows.length - appended; i < this.rows.length; i += 1) this.view.push(i);
    this.anchor = { r, c };
    this.active = { r, c };
    this.revalidate();
    this.focusGridNext = true;
    this.message = null;
    this.render();
    return undefined;
  }

  clearRange() {
    if (this.opts.readOnly) return this.flash('This sheet is read only. Select cells and copy them, or export the CSV.', 'err');
    const range = this.range();
    if (!range) return undefined;
    if (this.editing) this.commitEdit();
    const next = this.rows.slice();
    let cleared = 0;
    for (let r = range.r0; r <= range.r1; r += 1) {
      const rowIndex = this.view[r];
      let row = next[rowIndex];
      let changed = false;
      for (let c = range.c0; c <= range.c1; c += 1) {
        const column = this.columns[c];
        if (isCellReadOnly(column, row)) continue;
        const blank = blankFor(column);
        if (sameCellValue(row[column.key], blank)) continue;
        row = { ...row, [column.key]: blank };
        changed = true;
        cleared += 1;
      }
      if (changed) next[rowIndex] = row;
    }
    if (!cleared) return undefined;
    this.pushUndo();
    this.rows = next;
    const appended = this.ensureBlankTail({ trim: false });
    if (appended && !this.search.trim()) for (let i = this.rows.length - appended; i < this.rows.length; i += 1) this.view.push(i);
    this.revalidate();
    this.focusGridNext = true;
    this.message = null;
    this.render();
  }

  pasteText(text) {
    if (this.opts.readOnly) return this.flash('This sheet is read only. Select cells and copy them, or export the CSV.', 'err');
    if (!this.active) this.setActive(0, 0);
    if (!this.active) return undefined;
    if (this.editing) this.commitEdit();
    let matrix = parseTsv(text);
    if (!matrix.length || (matrix.length === 1 && matrix[0].length === 1 && matrix[0][0] === '')) return undefined;
    let columnMap = null;
    const header = matchHeaderRow(matrix[0], this.columns);
    if (header && matrix.length > 1) {
      columnMap = header;
      matrix = matrix.slice(1);
    }
    const range = this.range();
    const start = { r: range.r0, c: range.c0 };
    if (matrix.length === 1 && matrix[0].length === 1 && (range.r1 > range.r0 || range.c1 > range.c0)) {
      const value = matrix[0][0];
      matrix = [];
      for (let r = range.r0; r <= range.r1; r += 1) matrix.push(new Array(range.c1 - range.c0 + 1).fill(value));
    }
    const result = applyPaste({
      rows: this.rows,
      view: this.view,
      columns: this.columns,
      start,
      matrix,
      allowAdd: this.opts.allowAdd,
      makeRow: () => this.makeRow(),
      columnMap,
    });
    if (!result.touched.length) {
      return this.flash(this.opts.allowAdd ? 'Nothing pasted: those cells are filled in for you' : 'Nothing pasted: no empty rows below', 'err');
    }
    this.pushUndo();
    this.rows = result.rows;
    if (result.added) this.search = '';
    this.ensureBlankTail();
    this.recomputeView();
    const last = result.touched[result.touched.length - 1];
    const maxC = Math.max(...result.touched.map((cell) => cell.c));
    const minC = Math.min(...result.touched.map((cell) => cell.c));
    this.anchor = { r: start.r, c: minC };
    this.active = { r: Math.min(last.r, this.view.length - 1), c: maxC };
    this.revalidate();
    this.focusGridNext = true;
    this.message = null;
    this.render();
  }

  /* ---------- rows ---------- */

  addRow() {
    if (this.opts.readOnly || !this.opts.allowAdd) return;
    if (this.editing) this.commitEdit();
    const phantom = this.view.findIndex((index) => this.isPhantom(this.rows[index]));
    if (phantom >= 0) {
      const c = Math.max(0, this.columns.findIndex((column) => column.type !== 'image' && !isCellReadOnly(column, this.rowAt(phantom))));
      this.setActive(phantom, c);
      this.startEdit(phantom, c);
      return;
    }
    this.pushUndo();
    this.rows = [...this.rows, this.makeRow()];
    const rowIndex = this.rows.length - 1;
    this.search = '';
    this.ensureBlankTail();
    this.recomputeView();
    const r = this.view.indexOf(Math.min(rowIndex, this.rows.length - 1));
    const c = Math.max(0, this.columns.findIndex((column) => column.type !== 'image' && !isCellReadOnly(column, this.rowAt(r))));
    this.anchor = { r, c };
    this.active = { r, c };
    this.message = null;
    this.revalidate();
    this.focusGridNext = true;
    this.render();
    this.scrollActive();
    this.startEdit(r, c);
  }

  deleteSelectedRows() {
    if (this.opts.readOnly || !this.opts.allowDelete) return;
    const range = this.range();
    if (!range) return;
    if (this.editing) this.commitEdit();
    const doomed = new Set(this.view.slice(range.r0, range.r1 + 1));
    const n = [...doomed].filter((index) => !this.isPhantom(this.rows[index])).length;
    if (!n) return;
    this.pushUndo();
    this.rows = this.rows.filter((_, index) => !doomed.has(index));
    this.ensureBlankTail();
    this.recomputeView();
    this.anchor = this.active ? { ...this.active } : null;
    this.revalidate();
    this.focusGridNext = true;
    this.message = null;
    this.render();
  }

  toggleSort(key) {
    if (this.editing) this.commitEdit();
    const dir = this.sort.key === key
      ? (this.sort.dir === 'asc' ? 'desc' : this.sort.dir === 'desc' ? null : 'asc')
      : 'asc';
    this.sort = { key, dir };
    this.pushUndo();
    const phantoms = this.rows.filter((row) => this.isPhantom(row));
    this.rows = this.rows.filter((row) => !this.isPhantom(row));
    if (dir) {
      const column = this.columns.find((entry) => entry.key === key);
      const order = sortIndexes(this.rows, this.rows.map((_, index) => index), column, dir);
      this.rows = order.map((index) => this.rows[index]);
    } else {
      const position = new Map(this.baseline.map((row, index) => [row._rid, index]));
      this.rows = this.rows.slice().sort((a, b) => (position.get(a._rid) ?? Infinity) - (position.get(b._rid) ?? Infinity));
    }
    this.rows = [...this.rows, ...phantoms];
    this.recomputeView();
    this.active = null;
    this.anchor = null;
    this.message = null;
    this.focusGridNext = true;
    this.render();
    const column = this.columns.find((entry) => entry.key === key);
    const numeric = column.type === 'number' || column.type === 'bool';
    const order = numeric ? (dir === 'asc' ? 'low to high' : 'high to low') : (dir === 'asc' ? 'A to Z' : 'Z to A');
    this.flash(dir ? `Sorted by ${column.label}, ${order}` : 'Back to the original order');
  }

  /* ---------- undo, discard, save, export ---------- */

  undoOnce() {
    if (this.editing) this.cancelEdit();
    if (!this.undoStack.length) return;
    this.redoStack.push(this.rows.map(clone));
    this.rows = this.undoStack.pop();
    this.ensureBlankTail();
    this.recomputeView();
    this.revalidate();
    this.focusGridNext = true;
    this.message = null;
    this.render();
  }

  redoOnce() {
    if (this.editing) this.cancelEdit();
    if (!this.redoStack.length) return;
    this.undoStack.push(this.rows.map(clone));
    this.rows = this.redoStack.pop();
    this.ensureBlankTail();
    this.recomputeView();
    this.revalidate();
    this.focusGridNext = true;
    this.message = null;
    this.render();
  }

  discard() {
    if (this.editing) this.cancelEdit(false);
    this.rows = this.baseline.map(clone);
    this.saveErrors = {};
    this.undoStack = [];
    this.redoStack = [];
    this.ensureBlankTail();
    this.recomputeView();
    this.revalidate();
    this.focusGridNext = true;
    this.render();
    this.flash('Changes discarded');
  }

  jumpToFirstError() {
    const problems = countErrors(this.errors);
    for (let r = 0; r < this.view.length; r += 1) {
      const row = this.rowAt(r);
      const perRow = this.errors.get(row._rid);
      if (!perRow && (problems || !this.saveErrors[row._rid])) continue;
      const c = perRow ? this.columns.findIndex((column) => perRow.has(column.key)) : 0;
      if (c >= 0) {
        this.focusGrid();
        this.setActive(r, c);
        return true;
      }
    }
    return false;
  }

  async save() {
    if (this.opts.readOnly || !this.opts.onSave) return;
    if (this.saving) return;
    if (this.editing) this.commitEdit();
    const diff = this.diff();
    if (!diff.updated.length && !diff.added.length && !diff.removed.length) {
      this.flash('Nothing to save');
      return;
    }
    this.revalidate();
    const problems = countErrors(this.errors);
    if (problems) {
      this.jumpToFirstError();
      const row = this.view.map((index) => this.rows[index]).find((entry) => this.errors.has(entry._rid));
      const message = String((this.errors.get(row?._rid) || this.errors.values().next().value).values().next().value);
      const first = message.charAt(0).toLowerCase() + message.slice(1);
      this.flash(`Fix ${problems} ${problems === 1 ? 'cell' : 'cells'} before saving: ${first}`, 'err');
      return;
    }
    this.saving = true;
    this.renderStatus();
    let result;
    try {
      result = await this.opts.onSave(diff);
    } catch (err) {
      result = { ok: false, errors: {}, message: err?.message || 'save failed' };
    }
    this.saving = false;
    this.applySaveResult(diff, result || { ok: true });
    if (!this.destroyed && this.opts.onSaved) this.opts.onSaved(result || { ok: true });
  }

  applySaveResult(diff, result) {
    const errors = { ...result.errors };
    if (result.ok === false && !Object.keys(errors).length) {
      for (const entry of [...diff.updated, ...diff.added, ...diff.removed]) errors[entry.rid] = result.message || 'save failed';
    }
    const failed = new Set(Object.keys(errors));
    const working = new Map(this.rows.map((row) => [row._rid, row]));
    let fresh;
    if (Array.isArray(result.rows)) {
      fresh = result.rows.map((row) => ({ ...row, _rid: String(row[this.opts.keyField]) }));
    } else {
      fresh = this.rows.filter((row) => !this.isPhantom(row)).map(clone);
    }
    // Failed rows keep their original baseline, including failed removals.
    fresh = fresh.filter((row) => !failed.has(row._rid) || this.baseMap.has(row._rid))
      .map((row) => failed.has(row._rid) ? clone(this.baseMap.get(row._rid)) : row);
    for (const row of this.baseline) {
      if (failed.has(row._rid) && !fresh.some((entry) => entry._rid === row._rid)) fresh.push(clone(row));
    }
    const remap = new Map();
    const claimed = new Set();
    if (Array.isArray(result.rows)) {
      for (const entry of diff.added) {
        if (failed.has(entry.rid)) continue;
        const row = working.get(entry.rid);
        const match = row && fresh.find((candidate) => !claimed.has(candidate._rid)
          && this.columns.filter((column) => !column.derived).every((column) => sameCellValue(candidate[column.key], row[column.key])));
        if (match) {
          claimed.add(match._rid);
          remap.set(entry.rid, match._rid);
        }
      }
    }
    for (const stack of [this.undoStack, this.redoStack]) {
      for (let i = 0; i < stack.length; i += 1) {
        // An empty row before creation means Undo removes the saved row.
        stack[i] = stack[i].filter((row) => !remap.has(row._rid) || !this.isPhantom(row))
          .map((row) => remap.has(row._rid) ? { ...row, _rid: remap.get(row._rid) } : row);
      }
    }
    const next = fresh.filter((row) => !failed.has(row._rid) || working.has(row._rid))
      .map((row) => clone(failed.has(row._rid) ? working.get(row._rid) : row));
    for (const rid of failed) {
      const edited = working.get(rid);
      if (edited && !next.some((row) => row._rid === rid)) next.push(clone(edited));
    }
    this.baseline = fresh;
    this.baseMap = new Map(fresh.map((row) => [row._rid, row]));
    this.rows = next;
    this.saveErrors = errors;
    this.ensureBlankTail();
    this.recomputeView();
    this.revalidate();
    this.focusGridNext = true;
    if (failed.size) {
      const first = String(Object.values(errors)[0]);
      const firstError = first.charAt(0).toLowerCase() + first.slice(1);
      this.message = { kind: 'err', text: `${failed.size} ${failed.size === 1 ? 'row was' : 'rows were'} not saved: ${firstError}` };
    } else {
      this.message = { kind: 'ok', text: `Saved · ${summarizeDiff(diff)}` };
    }
    this.render();
  }

  exportCsv() {
    const matrix = [
      this.columns.map((column) => column.label),
      ...this.view.filter((rowIndex) => !this.isPhantom(this.rows[rowIndex])).map((rowIndex) => this.columns.map((column) => copyText(column, this.rows[rowIndex][column.key]))),
    ];
    const blob = new Blob([`﻿${toCsv(matrix)}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${this.opts.exportName}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const count = matrix.length - 1;
    this.flash(`Exported ${count} ${count === 1 ? 'row' : 'rows'} to ${this.opts.exportName}.csv`);
  }
}
