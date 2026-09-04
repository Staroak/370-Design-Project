// Pure social analytics formatting and SVG helpers.

const NIL = '—';
const DOT = '·';
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function escAttr(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function parseWhen(value) {
  if (!value) return null;
  const s = String(value);
  const normalized = s.includes('T') ? s : s.replace(' ', 'T');
  const d = new Date(normalized.endsWith('Z') || /[+-]\d\d:\d\d$/.test(normalized) ? normalized : `${normalized}Z`);
  if (Number.isNaN(d.valueOf())) return null;
  return d;
}

export function fmtInt(n) {
  const value = finiteNumber(n);
  return value === null ? NIL : Math.round(value).toLocaleString('en-US');
}

export function fmtDelta(n) {
  const value = finiteNumber(n);
  if (value === null) return NIL;
  if (value < 0) return `−${fmtInt(Math.abs(value))}`;
  return `+${fmtInt(value)}`;
}

export function fmtPct(rate) {
  const value = finiteNumber(rate);
  return value === null ? NIL : `${(value * 100).toFixed(1)}%`;
}

export function fmtWhen(value) {
  const d = parseWhen(value);
  if (!d) return NIL;
  return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${DOT} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

export function fmtUsd(n) {
  const value = finiteNumber(n);
  if (value === null) return NIL;
  return value < 1 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`;
}

function scaled(values, { width, height, pad }) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const plotW = width - pad * 2;
  const plotH = height - pad * 2;
  return values.map((v, i) => {
    const x = values.length === 1 ? width / 2 : pad + (plotW * i) / (values.length - 1);
    const y = pad + plotH - ((v - min) / span) * plotH;
    return [x, y];
  });
}

export function sparklineSvg(values, { width = 96, height = 22 } = {}) {
  const nums = values.map(finiteNumber).filter((n) => n !== null);
  if (nums.length < 2) return '';
  const pts = scaled(nums, { width, height, pad: 2 });
  const path = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const [lastX, lastY] = pts.at(-1);
  return `<svg class="sparkline" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="impressions ${fmtInt(nums[0])} to ${fmtInt(nums.at(-1))}"><polyline points="${path}" fill="none" stroke="var(--gold)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></polyline><circle cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="3" fill="var(--gold)"></circle></svg>`;
}

export function chartLayout(points, { width = 560, height = 160 } = {}) {
  const clean = points
    .map((p, i) => ({ i, t: p.t, y: finiteNumber(p.y) }))
    .filter((p) => p.y !== null);
  const pad = { top: 14, right: 12, bottom: 32, left: 58 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const ysRaw = clean.map((p) => p.y);
  const minRaw = Math.min(0, ...ysRaw);
  const maxRaw = Math.max(...ysRaw, 1);
  const span = maxRaw - minRaw || 1;
  const yTicks = [0, 0.5, 1].map((r) => {
    const value = Math.round(minRaw + span * r);
    const y = pad.top + plotH - ((value - minRaw) / span) * plotH;
    return { value, y };
  });
  const xs = clean.map((_, i) => clean.length === 1 ? pad.left + plotW / 2 : pad.left + (plotW * i) / (clean.length - 1));
  const ys = clean.map((p) => pad.top + plotH - ((p.y - minRaw) / span) * plotH);
  return { xs, ys, yTicks, pad, plotW, plotH, width, height };
}

export function lineChartSvg(points, { width = 560, height = 160 } = {}) {
  const clean = points
    .map((p) => ({ t: p.t, y: finiteNumber(p.y) }))
    .filter((p) => p.y !== null);
  if (clean.length < 2) return '';
  const layout = chartLayout(clean, { width, height });
  const { xs, ys, yTicks, pad, plotW, plotH } = layout;
  const line = xs.map((x, i) => `${x.toFixed(1)},${ys[i].toFixed(1)}`).join(' ');
  const tickIndexes = [0, Math.floor((clean.length - 1) / 2), clean.length - 1];
  const hitW = plotW / clean.length;
  return `
    <svg class="line-chart" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="impressions trend">
      ${yTicks.map((tick) => `<line class="viz-grid" x1="${pad.left}" x2="${pad.left + plotW}" y1="${tick.y.toFixed(1)}" y2="${tick.y.toFixed(1)}" stroke="var(--line)" stroke-width="1"></line>`).join('')}
      <line x1="${pad.left}" x2="${pad.left}" y1="${pad.top}" y2="${pad.top + plotH}" stroke="var(--line-strong)" stroke-width="1"></line>
      <line x1="${pad.left}" x2="${pad.left + plotW}" y1="${pad.top + plotH}" y2="${pad.top + plotH}" stroke="var(--line-strong)" stroke-width="1"></line>
      ${yTicks.map((tick) => `<text x="${pad.left - 8}" y="${(tick.y + 3).toFixed(1)}" text-anchor="end" fill="var(--text-3)" font-family="var(--mono)" font-size="10">${fmtInt(tick.value)}</text>`).join('')}
      ${tickIndexes.map((i) => `<text x="${xs[i].toFixed(1)}" y="${height - 8}" text-anchor="${i === 0 ? 'start' : i === clean.length - 1 ? 'end' : 'middle'}" fill="var(--text-3)" font-family="var(--mono)" font-size="10">${escAttr(fmtWhen(clean[i].t))}</text>`).join('')}
      <polyline points="${line}" fill="none" stroke="var(--gold)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></polyline>
      ${clean.map((point, i) => `<rect class="viz-hit" data-i="${i}" data-x="${xs[i].toFixed(1)}" data-y="${ys[i].toFixed(1)}" data-t="${escAttr(point.t)}" data-v="${escAttr(point.y)}" x="${(pad.left + hitW * i).toFixed(1)}" y="${pad.top}" width="${Math.max(8, hitW).toFixed(1)}" height="${plotH}"></rect>`).join('')}
    </svg>`;
}
