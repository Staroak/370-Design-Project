import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fmtDelta,
  fmtInt,
  fmtPct,
  fmtUsd,
  fmtWhen,
  lineChartSvg,
  sparklineSvg,
} from './social-viz.js';

test('sparkline renders only meaningful series', () => {
  assert.equal(sparklineSvg([10]), '');
  const svg = sparklineSvg([10, 12, 18]);
  assert.match(svg, /stroke-width="2"/);
  assert.match(svg, /var\(--gold\)/);
});

test('line chart emits grid and hover hit layer', () => {
  const svg = lineChartSvg([
    { t: '2026-08-30 20:00:00', y: 10 },
    { t: '2026-08-30 21:00:00', y: 18 },
    { t: '2026-08-30 22:00:00', y: 24 },
  ]);
  assert.equal(svg.match(/class="viz-hit"/g).length, 3);
  assert.equal(svg.match(/class="viz-grid"/g).length, 3);
});

test('social number and date formatters match UI copy', () => {
  assert.equal(fmtInt(12345), '12,345');
  assert.equal(fmtInt(null), '—');
  assert.equal(fmtDelta(-87), '−87');
  assert.equal(fmtPct(0.0341), '3.4%');
  assert.equal(fmtWhen('2026-08-30 20:00:00'), '30 AUG · 20:00');
  assert.equal(fmtUsd(0.1234), '$0.1234');
  assert.equal(fmtUsd(12.5), '$12.50');
});
