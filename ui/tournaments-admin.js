// Tournament selection, creation and editing.

import { TOURNAMENTS, tournament, createTournament, datesLabel, prizeLabel } from './data.js';
import { plainHead, glyph, starRule, STAR, scopeBar } from './ui-kit.js';
import { mountSheet } from './sheet.js';
import {
  DETAILS_COLUMNS, detailsRows, saveDetails, TOURNAMENT_SCHEDULE_COLUMNS, scheduleRowsFor, saveSchedule,
  eventTeamColumns, eventTeamRows, saveEventTeams, ENTRANT_COLUMNS, entrantRowsFor,
} from './site-admin.js';
import { assignmentColumnsFor, assignmentRowsFor, assignmentRowRuleFor, saveAssignmentsFor } from './creators-admin.js';
import { renderResults } from './console.js';

let newName = '';
let newPrize = '';
let newDates = '';

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function statusChip(t) {
  if (t.status === 'live') return '<span class="chip chip-live">LIVE</span>';
  if (t.status === 'upcoming') return '<span class="chip" style="color: var(--text-2);">UPCOMING</span>';
  return '<span class="chip chip-done">COMPLETED</span>';
}

function clearCreateForm() {
  newName = '';
  newPrize = '';
  newDates = '';
}

function wireCreate(container) {
  const panel = container.querySelector('[data-create-panel]');
  const workspace = container.querySelector('[data-workspace]');
  const name = panel.querySelector('[data-new-name]');
  const prize = panel.querySelector('[data-new-prize]');
  const dates = panel.querySelector('[data-new-dates]');
  const notice = panel.querySelector('[data-create-notice]');
  const prizeChips = panel.querySelectorAll('[data-prize-chip]');
  const clearPrizeChips = () => prizeChips.forEach((chip) => { chip.classList.remove('sel'); chip.setAttribute('aria-pressed', 'false'); });
  const show = (open) => {
    panel.hidden = !open;
    if (workspace) workspace.hidden = open;
    container.classList.toggle('is-creating', open);
  };
  name.oninput = () => { newName = name.value; };
  prize.oninput = () => {
    newPrize = prize.value;
    clearPrizeChips();
  };
  prize.onblur = () => {
    const raw = prize.value.replace(/[,\s]/g, '');
    const amount = Number(raw);
    if (raw && Number.isInteger(amount)) prize.value = amount.toLocaleString('en-US');
    newPrize = prize.value;
  };
  dates.oninput = () => { newDates = dates.value; };
  container.querySelector('[data-new-tournament]').onclick = () => { show(true); name.focus(); };
  panel.querySelector('[data-create-cancel]').onclick = () => {
    clearCreateForm();
    name.value = '';
    prize.value = '';
    dates.value = '';
    notice.textContent = '';
    clearPrizeChips();
    show(false);
    container.querySelector('[data-new-tournament]').focus();
  };
  prizeChips.forEach((chip) => {
    chip.onclick = () => {
      const selected = chip.classList.contains('sel');
      clearPrizeChips();
      newPrize = selected ? '' : Number(chip.dataset.prizeChip).toLocaleString('en-US');
      prize.value = newPrize;
      chip.classList.toggle('sel', !selected);
      chip.setAttribute('aria-pressed', String(!selected));
    };
  });
  panel.querySelector('[data-create]').onclick = () => {
    if (!newName.trim()) { notice.textContent = 'Give the tournament a name'; return; }
    if (/[<>]/.test(newName + newDates)) { notice.textContent = 'Text cannot contain < or >'; return; }
    const result = createTournament({ name: newName, prize: newPrize, dates: newDates });
    if (!result.ok) {
      notice.textContent = result.error.charAt(0).toUpperCase() + result.error.slice(1);
      return;
    }
    clearCreateForm();
    show(false);
    location.hash = `#/admin/tournaments/${result.code}/field`;
  };
}

function cardsHtml() {
  return `
      ${TOURNAMENTS.map((event) => `
        <a class="tcard" href="#/admin/tournaments/${esc(event.code)}/details" data-tcard="${esc(event.code)}">
          <div class="tcard-top">${glyph(event.glyph, 54)}${statusChip(event)}</div>
          <div class="tcard-name">${esc(event.name)}</div>
          <div class="tcard-meta">${esc(event.game.toUpperCase())} &middot; ${esc(event.formatLabel)}</div>
          <div class="tcard-meta">${esc(datesLabel(event))}</div>
          <div class="tcard-meta">${esc(prizeLabel(event))} &middot; ${esc(event.size)}</div>
          <div class="tcard-rule"></div>
          <div class="tcard-foot">${event.champion ? `${STAR(10)} ${esc(event.champion)}` : esc(event.note || '')}</div>
        </a>`).join('')}
      <button class="tcard tcard-new" type="button" data-new-tournament><div class="tcard-plus">+</div><div class="tcard-name">New tournament</div><div class="tcard-meta">VALORANT &middot; SINGLE ELIMINATION &middot; 4 TEAMS</div></button>`;
}

function statusWord(t) {
  return t.status === 'live' ? 'LIVE' : t.status === 'upcoming' ? 'UPCOMING' : 'COMPLETED';
}

function metaLine(t) {
  return [t.game.toUpperCase(), t.formatLabel, datesLabel(t), prizeLabel(t), t.note].filter(Boolean).join(' · ');
}

function repaintChrome(container, code, tab) {
  const t = tournament(code);
  if (!t) return;
  const title = container.querySelector('.page-title');
  if (title) title.textContent = t.name;
  const meta = container.querySelector('.page-meta');
  if (meta) meta.textContent = metaLine(t);
  const session = container.querySelector('.session');
  if (session) session.textContent = statusWord(t);
  container.querySelectorAll('[data-tswitch-chip]').forEach((chip) => {
    if (chip.dataset.tswitchChip === code) chip.textContent = t.name;
    chip.href = `#/admin/tournaments/${chip.dataset.tswitchChip}/${tab}`;
  });
}

export function renderTournaments(container, code, tab) {
  const t = tournament(code);
  container.classList.remove('is-creating');
  if (!t) {
    container.innerHTML = `
    ${plainHead('Tournament Management', `${esc(TOURNAMENTS.length)} EVENTS &middot; 2026 SEASON`, 'ADMIN &middot; MTB EVENTS')}
    <p class="sheet-note">Pick a tournament to open it. Everything inside a tournament changes that one tournament only.</p>
    <div class="tcards rise rise-2" data-tcards>
      ${cardsHtml()}
    </div>
    <div class="create-panel" data-create-panel hidden>
      <div class="section-label">NEW TOURNAMENT ${starRule()}</div>
      <p class="sheet-note">Give it a name. That is all you need to start. Prize pool, dates and teams can be filled in later, as you plan the event.</p>
      <div class="form-row">
        <label class="field"><span class="field-label">NAME</span><input class="input input-lead" data-new-name type="text" placeholder="MTB Autumn Open" autocomplete="off" required value="${esc(newName)}"><span class="field-hint">Required. Everything else is optional.</span></label>
      </div>
      <div class="form-row">
        <div class="field">
          <label class="field"><span class="field-label">PRIZE POOL</span><span class="input-wrap"><span class="input-prefix">$</span><input class="input" data-new-prize type="text" inputmode="numeric" autocomplete="off" placeholder="2,500" value="${esc(newPrize)}"></span></label>
          <div class="chips">
            <button class="chip-btn" type="button" data-prize-chip="1000" aria-pressed="false">1,000</button>
            <button class="chip-btn" type="button" data-prize-chip="2500" aria-pressed="false">2,500</button>
            <button class="chip-btn" type="button" data-prize-chip="5000" aria-pressed="false">5,000</button>
          </div>
          <span class="field-hint">Optional. Fill it in when the pool is confirmed.</span>
        </div>
        <label class="field"><span class="field-label">DATES</span><input class="input" data-new-dates type="text" placeholder="OCT 10&#8211;11 2026" autocomplete="off" value="${esc(newDates)}"><span class="field-hint">Optional.</span></label>
      </div>
      <p class="sheet-note">Teams get added later. Once the tournament exists, open its Teams tab and register each team as it signs up. The bracket fills in as you go.</p>
      <div style="margin-top: 20px;"><button class="btn-gold" type="button" data-create>CREATE TOURNAMENT</button> <button class="btn-quiet" type="button" data-create-cancel>CANCEL</button></div>
      <div class="confirm" data-create-notice role="status"></div>
    </div>`;
    wireCreate(container);
    return;
  }
  const tabs = [['details', 'DETAILS'], ['schedule', 'SCHEDULE'], ['results', 'RESULTS'], ['field', t.format === 'elim' ? 'TEAMS' : 'PLAYERS'], ['creators', 'CREATORS']];
  tab = tabs.some(([key]) => key === tab) ? tab : 'details';
  const notes = {
    details: 'Everything on the left is a setting of this tournament. Change the value on the right, then press SAVE CHANGES. Dimmed rows are filled in from results.',
    schedule: 'Every session of this tournament. Change a time, then press SAVE CHANGES.',
    results: 'Click an open session to enter the result. Winners move forward automatically.',
    field: t.format === 'elim' ? !Array.isArray(t.field) ? 'This tournament has already been played. Its teams are shown as they were recorded.' : 'The teams registered for this tournament. Type a team name into an empty row to register it, or delete a row to drop a team. Team names, leaders and photos live on Teams & People.' : 'The players entered in this tournament.',
    creators: 'Who streams, hosts, casts or observes this tournament. Creator names and links live on Teams & People; this tab only books them for this event.',
  };
  container.innerHTML = `
    ${plainHead(esc(t.name), esc(metaLine(t)), esc(statusWord(t)), glyph(t.glyph, 52))}
    <div class="tswitch" data-tswitch>
      <a class="tswitch-back" href="#/admin/tournaments">&#8592; ALL TOURNAMENTS</a>
      <span class="tswitch-list">${TOURNAMENTS.map((event) => `<a class="tswitch-chip${event.code === code ? ' sel' : ''}" href="#/admin/tournaments/${esc(event.code)}/${esc(tab)}" data-tswitch-chip="${esc(event.code)}">${esc(event.name)}</a>`).join('')}</span>
      <a class="btn-quiet tswitch-public" href="#/event/${esc(code)}">VIEW PUBLIC PAGE</a>
    </div>
    <div class="workspace is-scoped" data-workspace>
      ${scopeBar({ kind: 'event', badge: 'ONE TOURNAMENT', title: `You are inside ${t.name}`, note: 'Only this tournament changes here. Its schedule, results, teams and creators belong to it alone.', art: glyph(t.glyph, 34) })}
      <div class="sheet-tabs event" data-ws-tabs>${tabs.map(([key, label]) => `<a class="sheet-tab${tab === key ? ' active' : ''}" href="#/admin/tournaments/${esc(code)}/${esc(key)}" data-ws-tab="${esc(key)}">${esc(label)}</a>`).join('')}</div>
      <p class="sheet-note" data-ws-note>${esc(notes[tab])}</p>
      <div data-ws-panel></div>
    </div>`;
  const panel = container.querySelector('[data-ws-panel]');
  if (tab === 'details') mountSheet(panel, { columns: DETAILS_COLUMNS, rows: detailsRows(code), keyField: 'id', storageKey: 'tournament-details', exportName: `${code}-details`, frozenColumns: 1, onSave: (diff) => saveDetails(code, diff), onSaved: () => repaintChrome(container, code, tab) });
  else if (tab === 'schedule') mountSheet(panel, { columns: TOURNAMENT_SCHEDULE_COLUMNS, rows: scheduleRowsFor(code), keyField: 'id', storageKey: 'tournament-schedule', exportName: `${code}-schedule`, frozenColumns: 1, onSave: (diff) => ({ ...saveSchedule(diff), rows: scheduleRowsFor(code) }) });
  else if (tab === 'results') renderResults(panel, code);
  else if (tab === 'field' && t.format === 'elim') mountSheet(panel, {
    columns: eventTeamColumns(), rows: eventTeamRows(code), keyField: 'id', readOnly: !Array.isArray(t.field), allowAdd: Array.isArray(t.field), allowDelete: Array.isArray(t.field), newRow: () => ({}),
    storageKey: 'tournament-teams', exportName: `${code}-teams`, frozenColumns: 2,
    emptyText: 'No teams registered yet. Type a team name into an empty row to register it.',
    ...(Array.isArray(t.field) ? { onSave: (diff) => saveEventTeams(code, diff), onSaved: () => repaintChrome(container, code, tab) } : {}),
  });
  else if (tab === 'field') mountSheet(panel, { columns: ENTRANT_COLUMNS, rows: entrantRowsFor(code), keyField: 'id', readOnly: true, storageKey: 'tournament-entrants', exportName: `${code}-players`, frozenColumns: 1, emptyText: 'No entrants recorded yet' });
  else mountSheet(panel, {
    columns: assignmentColumnsFor(code), rows: assignmentRowsFor(code), keyField: 'id', allowAdd: true, allowDelete: true,
    storageKey: 'tournament-creators', exportName: `${code}-creators`, newRow: () => ({ code, status: 'Active' }),
    validateRow: assignmentRowRuleFor(code),
    emptyText: 'No creators booked yet. Type into an empty row to add one.', onSave: (diff) => saveAssignmentsFor(code, diff),
  });
}
