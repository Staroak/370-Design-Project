// Live social tracking admin page.

import { plainHead, platIcon, scopeBar } from './ui-kit.js';
import { fmtDelta, fmtInt, fmtPct, fmtUsd, fmtWhen, lineChartSvg, sparklineSvg } from './social-viz.js';
import { mountSheet } from './sheet.js';

let activeTab = 'OVERVIEW';
let activeTournamentId = null;
let postFilter = 'all';
let postSort = 'impressions';
let expandedPostId = null;
let tournaments = [];
let requestSeq = 0;
let playersSheet = null;

const tabs = ['OVERVIEW', 'PLAYERS', 'POSTS', 'COLLECTOR'];
const filters = [
  ['all', 'ALL'],
  ['tagged', 'TAGGED'],
  ['mention', 'MENTION'],
  ['window', 'WINDOW'],
  ['conversation', 'REPLIES'],
  ['org', 'ORG'],
];
const sorts = [
  ['impressions', 'IMPRESSIONS'],
  ['growth', 'GROWTH'],
  ['recent', 'RECENT'],
];

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

async function api(path) {
  let res;
  try {
    res = await fetch(path, { cache: 'no-store' });
  } catch (err) {
    throw new Error(err?.message || 'network error');
  }
  const text = await res.text();
  const body = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(body.error || `request failed ${res.status}`);
  return body;
}

function validXUrl(url) {
  const s = String(url || '');
  return s.startsWith('https://x.com/') || s.startsWith('https://twitter.com/');
}

function linkCell(url) {
  if (!validXUrl(url)) return '<span class="mono" style="color: var(--text-3);">·</span>';
  return `<a class="plat-tag on" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${platIcon('x', 13)}</a>`;
}

function handleLine(row) {
  return row.handle ? `<div class="mono" style="font-size: 10px; color: var(--text-3);">@${esc(row.handle)}</div>` : '';
}

function typePill(type) {
  return `<span class="pill pill-ok">${esc(String(type || 'post').toUpperCase())}</span>`;
}

function attrLabel(value) {
  if (value === 'conversation') return 'REPLY';
  return String(value || 'manual').toUpperCase();
}

function attrPill(value) {
  const hot = value === 'hashtag' || value === 'mention';
  return `<span class="pill ${hot ? 'pill-due' : 'pill-ok'}">${esc(attrLabel(value))}</span>`;
}

function loading(panel) {
  panel.innerHTML = '<div class="t-row social-loading"><div class="mono">LOADING…</div></div>';
}

function offline(panel, detail) {
  panel.innerHTML = `
    <div class="social-offline rise">
      <div class="stat-label">API OFFLINE</div>
      <div class="social-offline-msg">START <span class="mono">node ui/serve.mjs</span> WITH MYSQL RUNNING</div>
      <div class="mono social-offline-detail">${esc(detail)}</div>
      <button class="btn-quiet" type="button" data-retry>RETRY</button>
    </div>`;
}

function chips(items, active, dataName) {
  return items.map(([key, label]) => `
    <button class="chip-btn ${String(active) === String(key) ? 'sel' : ''}" type="button" data-${dataName}="${esc(key)}">${esc(label)}</button>
  `).join('');
}

function tournamentChips() {
  if (!tournaments.length) return '<span class="mono" style="font-size: 10px; color: var(--text-3);">NO CONFIGURED SOCIAL TOURNAMENTS</span>';
  return tournaments.map((event) => `
    <button class="chip-btn ${Number(activeTournamentId) === Number(event.tournament_id) ? 'sel' : ''}" type="button" data-tournament="${event.tournament_id}">${esc(event.tournament).toUpperCase()}</button>
  `).join('');
}

function setTournamentChips(container) {
  const host = container.querySelector('[data-social-tournaments]');
  if (host) host.innerHTML = tournamentChips();
}

function stat(label, value, sub = '', cls = '') {
  return `<div class="stat"><div class="stat-label">${label}</div><div class="stat-value ${cls}">${value}</div>${sub ? `<div class="stat-sub">${sub}</div>` : ''}</div>`;
}

function topPostsRows(posts) {
  const grid = 'minmax(0,1fr) 90px 120px 130px 120px 110px 120px 60px';
  return `
    <div class="t-head" style="grid-template-columns: ${grid}; margin-top: 36px;">
      <div>OWNER</div><div>TYPE</div><div>ATTRIBUTION</div><div class="right">IMPRESSIONS</div><div class="right">ENGAGEMENTS</div><div class="right">GROWTH</div><div>POSTED</div><div>LINK</div>
    </div>
    ${posts.map((row) => `
      <div class="t-row" style="grid-template-columns: ${grid};">
        <div><div style="font-weight: 700;">${esc(row.owner_name)}</div>${handleLine(row)}</div>
        <div>${typePill(row.post_type)}</div>
        <div>${attrPill(row.attribution)}</div>
        <div class="num-strong">${fmtInt(row.impressions)}</div>
        <div class="num">${fmtInt(row.engagements)}</div>
        <div class="num ${Number(row.impressions_delta) > 0 ? 'gold' : ''}">${fmtDelta(row.impressions_delta)}</div>
        <div class="mono" style="font-size: 11px; color: var(--text-2);">${fmtWhen(row.posted_at)}</div>
        <div>${linkCell(row.url)}</div>
      </div>`).join('')}`;
}

async function renderOverview(panel, seq) {
  const [{ summary, simulated }, { posts }] = await Promise.all([
    api(`/api/social/summary?tournament_id=${encodeURIComponent(activeTournamentId)}`),
    api(`/api/social/posts?tournament_id=${encodeURIComponent(activeTournamentId)}&sort=impressions&limit=10`),
  ]);
  if (seq !== requestSeq) return;
  const followerSub = summary.followers_delta === null || summary.followers_delta === undefined
    ? 'NO SNAPSHOTS YET'
    : `${fmtDelta(summary.followers_delta)} SINCE ${fmtWhen(summary.track_from)}`;
  panel.innerHTML = `
    <div class="rise rise-2">
      <div class="stat-strip">
        ${stat('IMPRESSIONS', fmtInt(summary.impressions_total))}
        ${stat('ENGAGEMENTS', fmtInt(summary.engagements_total))}
        ${stat('POSTS TRACKED', fmtInt(summary.posts_total), `${fmtInt(summary.posts_tagged)} TAGGED · ${fmtInt(summary.posts_window)} WINDOW · ${fmtInt(summary.posts_conversation)} REPLIES`)}
        ${stat('FOLLOWERS', fmtInt(summary.followers_latest), followerSub)}
        ${stat('EST. API SPEND', fmtUsd(summary.est_cost_usd), simulated ? 'SIMULATED · FIXTURE PROVIDER' : 'X API · PAY PER USE')}
      </div>
    </div>
    <div class="rise rise-3">${topPostsRows(posts)}</div>`;
}

async function renderPlayers(panel, seq) {
  const { rows } = await api(`/api/social/leaderboard?tournament_id=${encodeURIComponent(activeTournamentId)}&owner=all`);
  if (seq !== requestSeq) return;
  const playerRows = rows.filter((row) => row.owner_type === 'player');
  const playerImpressions = playerRows.reduce((sum, row) => sum + Number(row.impressions || 0), 0);
  const playerEngagements = playerRows.reduce((sum, row) => sum + Number(row.engagements || 0), 0);
  panel.innerHTML = `
    <div class="rise rise-2">
      <div class="stat-strip">
        ${stat('PLAYERS POSTING', fmtInt(playerRows.length))}
        ${stat('PLAYER IMPRESSIONS', fmtInt(playerImpressions))}
        ${stat('AVG ENGAGEMENT RATE', fmtPct(playerImpressions ? playerEngagements / playerImpressions : null))}
      </div>
    </div>
    <div class="rise rise-3" style="margin-top: 28px;">
      <p class="sheet-note">Every account that posted about this event. Click a column name to sort; select cells and copy them into Google Sheets.</p>
      <div data-social-players-sheet></div>
    </div>`;
  playersSheet = mountSheet(panel.querySelector('[data-social-players-sheet]'), {
    readOnly: true, keyField: 'social_account_id', storageKey: 'social-players', exportName: 'social-players', frozenColumns: 2, emptyText: 'No posts collected yet',
    rows: rows.map((row, i) => ({
      rank: i + 1, social_account_id: row.social_account_id, owner_name: row.owner_name,
      owner_type: String(row.owner_type || '').toUpperCase(),
      team_name: row.owner_type === 'player' ? (row.team_name || 'FREE AGENT') : '',
      handle: row.handle ? `@${row.handle}` : '',
      posts: Number(row.posts), impressions: Number(row.impressions), engagements: Number(row.engagements),
      engagement_rate: row.engagement_rate === null || row.engagement_rate === undefined ? null : Number(row.engagement_rate),
      tagged_posts: Number(row.tagged_posts), window_posts: Number(row.window_posts),
      last_post_at: String(row.last_post_at || '').slice(0, 16),
      profile: row.handle ? `x.com/${row.handle}` : '',
    })),
    columns: [
      { key: 'rank', label: 'Rank', type: 'number', width: 70, format: (v) => `#${v}` },
      { key: 'owner_name', label: 'Account', type: 'text', width: 200 },
      { key: 'owner_type', label: 'Type', type: 'text', width: 100 },
      { key: 'team_name', label: 'Team', type: 'text', width: 180 },
      { key: 'handle', label: 'Handle', type: 'text', width: 150 },
      { key: 'posts', label: 'Posts', type: 'number', width: 90, format: fmtInt },
      { key: 'impressions', label: 'Impressions', type: 'number', width: 160, format: fmtInt },
      { key: 'engagements', label: 'Engagements', type: 'number', width: 160, format: fmtInt },
      { key: 'engagement_rate', label: 'Rate', type: 'number', width: 90, format: fmtPct },
      { key: 'tagged_posts', label: 'Tagged', type: 'number', width: 90 },
      { key: 'window_posts', label: 'Untagged', type: 'number', width: 100 },
      { key: 'last_post_at', label: 'Last post', type: 'text', width: 160 },
      { key: 'profile', label: 'Profile', type: 'link', width: 170 },
    ],
  });
}

function shortText(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > 90 ? `${text.slice(0, 89)}…` : text;
}

function metricLine(row) {
  if (row.url_clicks === null || row.url_clicks === undefined || row.profile_clicks === null || row.profile_clicks === undefined) {
    return 'n/a · needs org sign-in';
  }
  return `LINK CLICKS ${fmtInt(row.url_clicks)} · PROFILE CLICKS ${fmtInt(row.profile_clicks)}`;
}

function detail(row) {
  const points = row.series.map(([captured_at, impressions]) => ({ t: captured_at, y: impressions }));
  const grid = '180px 150px 150px';
  const snapshots = row.series.slice(-60);
  return `
    <div class="t-row" style="grid-template-columns: 1fr;">
      <div class="social-detail" data-social-detail>
        <div class="mono" style="font-size: 11px; color: var(--text-3); margin-bottom: 12px;">${esc(metricLine(row))}</div>
        <div class="social-chart-wrap">${lineChartSvg(points)}</div>
        <div class="t-head" style="grid-template-columns: ${grid}; margin-top: 18px;">
          <div>CAPTURED</div><div class="right">IMPRESSIONS</div><div class="right">ENGAGEMENTS</div>
        </div>
        ${snapshots.map(([captured_at, impressions, engagements]) => `
          <div class="t-row" style="grid-template-columns: ${grid};">
            <div class="mono" style="font-size: 11px; color: var(--text-2);">${fmtWhen(captured_at)}</div>
            <div class="num-strong">${fmtInt(impressions)}</div>
            <div class="num">${fmtInt(engagements)}</div>
          </div>`).join('')}
      </div>
    </div>`;
}

async function renderPosts(panel, seq) {
  const url = `/api/social/posts?tournament_id=${encodeURIComponent(activeTournamentId)}&attribution=${encodeURIComponent(postFilter)}&sort=${encodeURIComponent(postSort)}&limit=50`;
  const data = await api(url);
  if (seq !== requestSeq) return;
  if (expandedPostId && data.posts.some((row) => Number(row.social_post_id) === Number(expandedPostId))) {
    const growth = await api(`/api/social/posts/${encodeURIComponent(expandedPostId)}/growth?tournament_id=${encodeURIComponent(activeTournamentId)}`);
    if (seq !== requestSeq) return;
    const row = data.posts.find((post) => Number(post.social_post_id) === Number(expandedPostId));
    row.series = growth.series;
  }
  const grid = 'minmax(0,1fr) 90px 120px minmax(180px,1.5fr) 120px 120px 110px 120px 120px 60px';
  panel.innerHTML = `
    <div class="chips rise rise-2" style="margin-top: 28px;">${chips(filters, postFilter, 'post-filter')}</div>
    <div class="chips rise rise-2" style="margin-top: 10px;">${chips(sorts, postSort, 'post-sort')}</div>
    <div class="rise rise-3" style="margin-top: 28px;">
      <div class="t-head" style="grid-template-columns: ${grid};">
        <div>OWNER</div><div>TYPE</div><div>ATTRIBUTION</div><div>TEXT</div><div class="right">IMPRESSIONS</div><div class="right">ENGAGEMENTS</div><div class="right">GROWTH</div><div>TREND</div><div>POSTED</div><div>LINK</div>
      </div>
      ${data.posts.map((row) => `
        <div class="t-row is-clickable" data-post-row="${row.social_post_id}" style="grid-template-columns: ${grid};">
          <div><div style="font-weight: 700;">${esc(row.owner_name)}</div>${handleLine(row)}</div>
          <div>${typePill(row.post_type)}</div>
          <div>${attrPill(row.attribution)}</div>
          <div class="social-text">${esc(shortText(row.post_text))}</div>
          <div class="num-strong">${fmtInt(row.impressions)}</div>
          <div class="num">${fmtInt(row.engagements)}</div>
          <div class="num ${Number(row.impressions_delta) > 0 ? 'gold' : ''}">${fmtDelta(row.impressions_delta)}</div>
          <div>${row.series.length >= 2 ? sparklineSvg(row.series.map((p) => p[1])) : '<span class="mono" style="color: var(--text-3);">·</span>'}</div>
          <div class="mono" style="font-size: 11px; color: var(--text-2);">${fmtWhen(row.posted_at)}</div>
          <div>${linkCell(row.url)}</div>
        </div>
        ${Number(expandedPostId) === Number(row.social_post_id) ? detail(row) : ''}`).join('')}
    </div>`;
  wireChartHovers(panel);
}

async function renderCollector(panel, seq) {
  const { runs, scheduler } = await api(`/api/social/runs?tournament_id=${encodeURIComponent(activeTournamentId)}&limit=50`);
  if (seq !== requestSeq) return;
  const grid = '130px 130px 100px 100px 190px 110px 90px 110px 80px';
  const line = scheduler.enabled
    ? `SCHEDULER ON · EVERY ${fmtInt(scheduler.interval_minutes)} MIN · NEXT ${fmtWhen(scheduler.next_run_at)}`
    : `SCHEDULER OFF · RUN: node tools/social/collect.mjs --tournament ${activeTournamentId} --job all`;
  panel.innerHTML = `
    <div class="mono rise rise-2" style="margin-top: 30px; font-size: 11px; letter-spacing: 0.14em; color: var(--text-2);">${esc(line)}</div>
    <div class="rise rise-3" style="margin-top: 22px;">
      <div class="t-head" style="grid-template-columns: ${grid};">
        <div>STARTED</div><div>JOB</div><div>PROVIDER</div><div>STATUS</div><div>READS</div><div class="right">COST</div><div class="right">POSTS</div><div class="right">SNAPSHOTS</div><div class="right">TIME</div>
      </div>
      ${runs.map((row) => `
        <div class="t-row" style="grid-template-columns: ${grid};">
          <div class="mono" style="font-size: 11px; color: var(--text-2);">${fmtWhen(row.started_at)}</div>
          <div class="mono" style="font-size: 11px;">${esc(String(row.job || '').toUpperCase())}</div>
          <div><span class="pill ${row.provider === 'fixture' ? 'pill-ok' : 'pill-due'}">${esc(String(row.provider || '').replace('_', ' ').toUpperCase())}</span></div>
          <div>${statusPill(row.status)}</div>
          <div class="mono" style="font-size: 10px; color: var(--text-2);">${fmtInt(row.post_reads)} POST · ${fmtInt(row.user_reads)} USER · ${fmtInt(row.owned_reads)} OWNED</div>
          <div class="num">${fmtUsd(row.est_cost_usd)}</div>
          <div class="num">${fmtInt(row.posts_upserted)}</div>
          <div class="num">${fmtInt(row.snapshots_written)}</div>
          <div class="num">${row.duration_s === null || row.duration_s === undefined ? '·' : `${fmtInt(row.duration_s)}s`}</div>
          ${row.error_text ? `<div class="social-text" style="grid-column: 1 / -1;">${esc(row.error_text)}</div>` : ''}
        </div>`).join('')}
    </div>`;
}

function statusPill(status) {
  const s = String(status || '').toUpperCase();
  if (s === 'RUNNING') return '<span class="chip chip-live">RUNNING</span>';
  if (s === 'OK') return '<span class="pill pill-ok">OK</span>';
  if (s === 'FAILED') return '<span class="pill pill-due neg">FAILED</span>';
  return `<span class="pill pill-due">${esc(s || 'PARTIAL')}</span>`;
}

async function renderPanel(container) {
  const panel = container.querySelector('[data-social-panel]');
  if (!panel) return;
  const seq = ++requestSeq;
  if (playersSheet) { playersSheet.destroy(); playersSheet = null; }
  if (!activeTournamentId) {
    panel.innerHTML = '<div class="t-row social-loading"><div class="mono">NO SOCIAL TOURNAMENTS</div></div>';
    return;
  }
  loading(panel);
  try {
    if (activeTab === 'PLAYERS') await renderPlayers(panel, seq);
    else if (activeTab === 'POSTS') await renderPosts(panel, seq);
    else if (activeTab === 'COLLECTOR') await renderCollector(panel, seq);
    else await renderOverview(panel, seq);
  } catch (err) {
    if (seq !== requestSeq) return;
    offline(panel, err?.message || 'request failed');
  }
}

function wireTabs(container) {
  container.querySelectorAll('.tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.tab === activeTab);
  });
}

function wireChartHovers(panel) {
  panel.querySelectorAll('.social-chart-wrap').forEach((wrap) => {
    const svg = wrap.querySelector('svg');
    if (!svg) return;
    let line = null;
    let tip = null;
    wrap.querySelectorAll('.viz-hit').forEach((hit) => {
      hit.onmousemove = () => {
        if (!line) {
          line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          line.setAttribute('class', 'viz-crosshair');
          svg.appendChild(line);
        }
        if (!tip) {
          tip = document.createElement('div');
          tip.className = 'viz-tip';
          wrap.appendChild(tip);
        }
        const x = Number(hit.dataset.x);
        const y1 = Number(hit.getAttribute('y'));
        const y2 = y1 + Number(hit.getAttribute('height'));
        line.setAttribute('x1', x);
        line.setAttribute('x2', x);
        line.setAttribute('y1', y1);
        line.setAttribute('y2', y2);
        tip.innerHTML = `${fmtWhen(hit.dataset.t)}<br>${fmtInt(hit.dataset.v)}`;
        tip.style.left = `${Math.max(0, x + 8)}px`;
        tip.style.top = '8px';
      };
      hit.onmouseleave = () => {
        line?.remove();
        tip?.remove();
        line = null;
        tip = null;
      };
    });
  });
}

function wire(container) {
  wireTabs(container);
  container.onclick = (event) => {
    if (event.target.closest('a')) return;
    const tab = event.target.closest('[data-tab]');
    if (tab) {
      activeTab = tab.dataset.tab;
      expandedPostId = null;
      wireTabs(container);
      renderPanel(container);
      return;
    }
    const tournament = event.target.closest('[data-tournament]');
    if (tournament) {
      activeTournamentId = Number(tournament.dataset.tournament);
      expandedPostId = null;
      setTournamentChips(container);
      renderPanel(container);
      return;
    }
    const filter = event.target.closest('[data-post-filter]');
    if (filter) {
      postFilter = filter.dataset.postFilter;
      expandedPostId = null;
      renderPanel(container);
      return;
    }
    const sort = event.target.closest('[data-post-sort]');
    if (sort) {
      postSort = sort.dataset.postSort;
      expandedPostId = null;
      renderPanel(container);
      return;
    }
    const row = event.target.closest('[data-post-row]');
    if (row) {
      const id = Number(row.dataset.postRow);
      expandedPostId = Number(expandedPostId) === id ? null : id;
      renderPanel(container);
      return;
    }
    if (event.target.closest('[data-retry]')) renderPanel(container);
  };
}

// Optional deep link: #/admin/social/<tab>[/<post id>] opens a tab (and an
// expanded post) directly, so a shared link or a screenshot run lands on it.
function applyDeepLink() {
  const [, , , tab, post] = location.hash.replace(/^#/, '').split('/');
  if (tab && tabs.includes(tab.toUpperCase())) activeTab = tab.toUpperCase();
  if (post && /^\d+$/.test(post)) expandedPostId = Number(post);
}

export function renderSocialAdmin(container) {
  applyDeepLink();
  container.innerHTML = `
    ${plainHead('Social Reach', 'IMPRESSIONS, ENGAGEMENT AND WHO POSTED ABOUT EACH EVENT', 'ADMIN · MTB EVENTS')}
    ${scopeBar({ kind: 'global', badge: 'SITE WIDE', title: 'Every tournament shares this page', note: 'Social numbers are collected for the whole organization, not for one event.' })}
    <div class="chips rise rise-2" data-social-tournaments style="margin-top: 28px;">${tournamentChips()}</div>
    <div class="tabs global rise rise-2">
      ${tabs.map((tab) => `<button class="tab ${activeTab === tab ? 'active' : ''}" type="button" data-tab="${tab}">${tab}</button>`).join('')}
    </div>
    <div data-social-panel></div>`;
  wire(container);
  api('/api/social/tournaments')
    .then((data) => {
      tournaments = data.tournaments || [];
      if (!activeTournamentId && tournaments.length) activeTournamentId = tournaments[0].tournament_id;
      setTournamentChips(container);
      renderPanel(container);
    })
    .catch((err) => offline(container.querySelector('[data-social-panel]'), err?.message || 'request failed'));
}
