// Spreadsheet browser QA. Run with the dev server and Chrome available.
//   node qa/sheet-qa.mjs [--out <dir>]
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BASE, launch, open, shot } from './shots.mjs';

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--out' || !args[1])) {
  console.error('usage: node qa/sheet-qa.mjs [--out <dir>]');
  process.exit(2);
}
const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
const outDir = args[1] || join('qa', 'receipts', `run-${stamp}`);
await mkdir(outDir, { recursive: true });

let dialogPolicy = 'accept';
const { browser, page } = await launch({ autoDialog: false });
page.on('dialog', (d) => (dialogPolicy === 'accept' ? d.accept() : d.dismiss()));
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
const results = [];

async function step(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log('ok   ' + name);
  } catch (err) {
    results.push({ name, ok: false, error: err.message });
    console.log('FAIL ' + name + ' :: ' + err.message);
  } finally {
    await shot(page, outDir, String(results.length).padStart(2, '0') + '-' + name.replace(/[^a-z0-9]+/gi, '-').toLowerCase());
  }
}

const PEOPLE = '[data-people-panel]';
const WS = '[data-ws-panel]';
const cellSel = (sheet, r, c) => `${sheet} tbody tr[data-r="${r}"] td[data-c="${c}"]`;
const text = (sel) => page.$eval(sel, (el) => el.textContent.trim());
const statusText = (sheet) => text(`${sheet} [data-status]`);
const countText = (sheet) => text(`${sheet} [data-count]`);
const nameBox = (sheet) => text(`${sheet} [data-namebox]`);
const rowCount = (sheet) => page.$$eval(`${sheet} tbody tr[data-r]:not(.sheet-ghost)`, (rows) => rows.length);
const ghostCount = (sheet) => page.$$eval(`${sheet} tbody tr.sheet-ghost`, (rows) => rows.length);
const texts = (sel) => page.$$eval(sel, (els) => els.map((el) => el.textContent.trim()));
const pause = (ms = 120) => new Promise((r) => setTimeout(r, ms));
// Counts read from the page's own data module, so the assertions stay honest
// when the seed changes.
const teamCount = () => page.evaluate(async () => Object.keys((await import('/data.js')).TEAMS).length);
const rosterSize = (teamId) => page.evaluate(async (id) => (await import('/data.js')).rosterOf(Number(id)).length, teamId);

async function click(sel) {
  await page.click(sel);
  await pause();
}

async function saveSheet(sheet) {
  await click(`${sheet} [data-save]`);
  await pause(300);
}

async function pressCtrl(key) {
  await page.keyboard.down('Control');
  await page.keyboard.press(key);
  await page.keyboard.up('Control');
  await pause();
}

async function typeEnter(value) {
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await pause();
}

async function clearSearch(sheet) {
  await page.$eval(`${sheet} .sheet-search`, (input) => {
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await pause();
}

async function search(sheet, value) {
  await click(`${sheet} .sheet-search`);
  await page.keyboard.type(value);
  await pause();
}

async function pasteTsv(sheet, tsv) {
  await page.evaluate((sel, value) => {
    const clip = document.querySelector(sel + ' .sheet-clip');
    clip.focus();
    const dt = new DataTransfer();
    dt.setData('text/plain', value);
    clip.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, sheet, tsv);
  await pause();
}

async function dropPhoto(sel) {
  return page.evaluate(async (selector) => {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    c.getContext('2d').fillRect(0, 0, 32, 32);
    const blob = await new Promise((done) => c.toBlob(done, 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'qa-photo.png', { type: 'image/png' }));
    const cell = document.querySelector(selector);
    cell.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
    const targeted = cell.classList.contains('drop-target');
    const drop = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
    cell.dispatchEvent(drop);
    return { targeted, prevented: drop.defaultPrevented };
  }, sel);
}

let original;
let rowsBefore;
let photoEvent;
let savedPhoto;

try {
  await step('teams and people opens on creators', async () => {
    await open(page, '#/admin/people/creators');
    assert.equal(await page.$$eval('.sheet', (sheets) => sheets.length), 1);
    assert.deepEqual(await texts(`${PEOPLE} th.sheet-label span`), ['Name', 'Twitch', 'Instagram', 'Twitter', 'Profile pic URL', 'Events']);
    assert.equal(await ghostCount(PEOPLE), 5);
    assert.match(await statusText(PEOPLE), /Click any cell and start typing/i);
    assert.equal(await text('.rolebar a.active'), 'TEAMS & PEOPLE');
  });

  await step('typing into a cell marks it unsaved and saves', async () => {
    original = await text(cellSel(PEOPLE, 0, 0));
    await click(cellSel(PEOPLE, 0, 0));
    await typeEnter('QA Creator One');
    assert.equal(await text(cellSel(PEOPLE, 0, 0)), 'QA Creator One');
    assert.ok(await page.$eval(cellSel(PEOPLE, 0, 0), (td) => td.classList.contains('dirty')));
    assert.match(await statusText(PEOPLE), /Not saved yet/i);
    assert.match(await statusText(PEOPLE), /1 cell changed/i);
    await saveSheet(PEOPLE);
    assert.match(await statusText(PEOPLE), /Saved/i);
    assert.ok(await page.$eval(cellSel(PEOPLE, 0, 0), (td) => !td.classList.contains('dirty')));
    assert.equal(await nameBox(PEOPLE), 'A3');
  });

  await step('undo restores the cell', async () => {
    await pressCtrl('z');
    assert.equal(await text(cellSel(PEOPLE, 0, 0)), original);
    assert.match(await statusText(PEOPLE), /Not saved yet/i);
    await saveSheet(PEOPLE);
    assert.match(await statusText(PEOPLE), /Saved/i);
  });

  await step('pasting a block with a header row adds rows', async () => {
    rowsBefore = await rowCount(PEOPLE);
    await click(`${PEOPLE} [data-add-row]`);
    await page.keyboard.press('Escape');
    await pause();
    await pasteTsv(PEOPLE, 'Name\tTwitch\tTwitter\nQA Paste One\ttwitch.tv/qa_one\t\nQA Paste Two\t\tx.com/qa_two');
    assert.equal(await rowCount(PEOPLE), rowsBefore + 2);
    assert.equal(await text(cellSel(PEOPLE, rowsBefore, 0)), 'QA Paste One');
    assert.equal(await text(cellSel(PEOPLE, rowsBefore + 1, 3)), 'x.com/qa_two');
    assert.match(await statusText(PEOPLE), /2 new rows/i);
    await saveSheet(PEOPLE);
    assert.match(await statusText(PEOPLE), /Saved/i);
    await open(page, '#/admin/people/creators');
    assert.equal(await rowCount(PEOPLE), rowsBefore + 2);
  });

  await step('a row without links blocks saving', async () => {
    await click(`${PEOPLE} [data-add-row]`);
    await typeEnter('QA Invalid');
    assert.match(await statusText(PEOPLE), /1 cell needs a fix/i);
    await click(`${PEOPLE} [data-save]`);
    await pause(300);
    assert.match(await statusText(PEOPLE), /Fix 1 cell before saving/i);
    assert.match(await statusText(PEOPLE), /at least one link/i);
    const lastRow = await rowCount(PEOPLE) - 1;
    assert.ok(await page.$eval(`${PEOPLE} tbody tr[data-r="${lastRow}"] th`, (th) => th.classList.contains('is-new')));
  });

  await step('fixing the cell clears the flag', async () => {
    const lastRow = await rowCount(PEOPLE) - 1;
    await click(cellSel(PEOPLE, lastRow, 1));
    await typeEnter('twitch.tv/qa_invalid');
    await saveSheet(PEOPLE);
    assert.match(await statusText(PEOPLE), /Saved/i);
  });

  await step('saved changes survive reload', async () => {
    await open(page, '#/admin/people/creators');
    assert.equal(await rowCount(PEOPLE), rowsBefore + 3);
    await search(PEOPLE, 'QA');
    assert.equal(await countText(PEOPLE), `3 of ${rowsBefore + 3} rows match`);
  });

  await step('clicking a column name sorts it', async () => {
    await clearSearch(PEOPLE);
    const names = await texts(`${PEOPLE} tbody tr:not(.sheet-ghost) td[data-c="0"] .sheet-text`);
    await click(`${PEOPLE} th.sheet-label[data-c="0"]`);
    const sorted = await texts(`${PEOPLE} tbody tr:not(.sheet-ghost) td[data-c="0"] .sheet-text`);
    assert.deepEqual(sorted, [...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })));
    assert.match(await statusText(PEOPLE), /Sorted by Name, A to Z/i);
  });

  await step('selecting rows and deleting them saves a removal', async () => {
    await search(PEOPLE, 'QA Paste');
    assert.equal(await rowCount(PEOPLE), 2);
    await click(`${PEOPLE} tbody tr[data-r="0"] th.sheet-rownum`);
    await page.keyboard.down('Shift');
    await click(`${PEOPLE} tbody tr[data-r="1"] th.sheet-rownum`);
    await page.keyboard.up('Shift');
    assert.equal(await text(`${PEOPLE} [data-delete-rows]`), 'DELETE 2 ROWS');
    await click(`${PEOPLE} [data-delete-rows]`);
    assert.match(await statusText(PEOPLE), /2 rows removed/i);
    await saveSheet(PEOPLE);
    assert.match(await statusText(PEOPLE), /Saved/i);
    await clearSearch(PEOPLE);
    assert.equal(await rowCount(PEOPLE), rowsBefore + 1);
  });

  await step('assignments accept a typed creator, event and role', async () => {
    await open(page, '#/admin/people/assignments');
    await click(cellSel(PEOPLE, await rowCount(PEOPLE), 0));
    await page.keyboard.type('QA Invalid');
    await page.keyboard.press('Tab');
    await pause();
    await page.keyboard.type('MTB Summer Skirmish');
    await page.keyboard.press('Tab');
    await pause();
    await page.keyboard.type('host');
    await page.keyboard.press('Tab');
    await pause();
    await typeEnter('150');
    await saveSheet(PEOPLE);
    assert.match(await statusText(PEOPLE), /Saved/i);
    const lastRow = await rowCount(PEOPLE) - 1;
    assert.equal(await text(cellSel(PEOPLE, lastRow, 0)), 'QA Invalid');
    assert.equal(await text(cellSel(PEOPLE, lastRow, 1)), 'MTB Summer Skirmish');
    assert.equal(await text(cellSel(PEOPLE, lastRow, 2)), 'Host');
    // The tournament scenario books this creator again, so release this booking first.
    await click(`${PEOPLE} tbody tr[data-r="${lastRow}"] th.sheet-rownum`);
    await click(`${PEOPLE} [data-delete-rows]`);
    await saveSheet(PEOPLE);
    assert.match(await statusText(PEOPLE), /Saved/i);
  });

  await step('leaving with unsaved changes asks first and can be cancelled', async () => {
    await open(page, '#/admin/people/creators');
    await click(`${PEOPLE} [data-add-row]`);
    await typeEnter('QA Guard');
    assert.match(await statusText(PEOPLE), /Not saved yet/i);
    dialogPolicy = 'dismiss';
    await page.evaluate(() => { location.hash = '#/admin/tournaments'; });
    await pause(300);
    assert.match(await text('.page-title'), /^teams & people$/i);
    assert.match(await statusText(PEOPLE), /Not saved yet/i);
    dialogPolicy = 'accept';
    await page.evaluate(() => { location.hash = '#/admin/tournaments'; });
    await pause(300);
    assert.match(await text('.page-title'), /tournament management/i);
  });

  await step('tournament management lists every event and opens one', async () => {
    await open(page, '#/admin/tournaments');
    const { count, live } = await page.evaluate(async () => {
      const { TOURNAMENTS } = await import('/data.js');
      return { count: TOURNAMENTS.length, live: TOURNAMENTS.find((t) => t.status === 'live') };
    });
    assert.equal(await text('.page-title'), 'Tournament Management');
    assert.equal(await page.$$eval('[data-tcard]', (cards) => cards.length), count);
    assert.equal(await page.$$eval('[data-new-tournament]', (cards) => cards.length), 1);
    assert.equal(await page.$eval('[data-new-tournament]', (card) => getComputedStyle(card).borderTopStyle), 'dashed');
    assert.equal(await text('.page-meta'), `${count} EVENTS \u00b7 2026 SEASON`);
    assert.equal(await text('.page-head .session'), 'ADMIN \u00b7 MTB EVENTS');
    assert.equal(await page.$('.tcard.sel'), null);
    assert.equal(await page.$('[data-workspace]'), null);
    assert.equal(await page.$('.sheet-tabs'), null);
    const cards = await page.$$eval('.tcard', (nodes) => nodes.map((card) => ({ width: card.getBoundingClientRect().width, height: card.getBoundingClientRect().height })));
    assert.ok(cards.every((card) => Math.abs(card.width - cards[0].width) < 1));
    assert.ok(cards.every((card) => card.height >= 300));
    await shot(page, outDir, 'tournament-chooser');
    await click(`[data-tcard="${live.code}"]`);
    assert.equal(await page.evaluate(() => location.hash), `#/admin/tournaments/${live.code}/details`);
    assert.equal(await text('.page-title'), live.name);
    assert.ok(await page.$('[data-workspace]'));
    assert.equal(await page.$('[data-tcards]'), null);
    assert.deepEqual(await texts('[data-ws-tabs] .sheet-tab'), ['DETAILS', 'SCHEDULE', 'RESULTS', 'TEAMS', 'CREATORS']);
    assert.equal(await rowCount(WS), 11);
  });

  await step('details edit saves and shows on the card', async () => {
    const oldName = await text('.page-title');
    await click(cellSel(WS, 0, 1));
    await typeEnter('QA Summer Skirmish');
    await click(cellSel(WS, 1, 1));
    await typeEnter('4500');
    await click(cellSel(WS, 3, 1));
    await typeEnter('QA note');
    assert.equal(await text('.page-title'), oldName);
    assert.doesNotMatch(await text('.page-meta'), /QA note/);
    await page.evaluate((sel) => { window.qaPanel = document.querySelector(sel); }, WS);
    await saveSheet(WS);
    assert.match(await statusText(WS), /Saved/i);
    assert.ok(await page.evaluate((sel) => window.qaPanel === document.querySelector(sel), WS));
    assert.equal(await text('.page-title'), 'QA Summer Skirmish');
    assert.equal(await text('[data-tswitch-chip="SS"]'), 'QA Summer Skirmish');
    assert.match(await text('.page-meta'), /4,500/);
    assert.match(await text('.page-meta'), /QA note/);
    assert.equal(await text(cellSel(WS, 3, 1)), 'QA note');
    await shot(page, outDir, 'details-head-repainted');
    await click('.tswitch-back');
    assert.equal(await page.evaluate(() => location.hash), '#/admin/tournaments');
    assert.equal(await text('[data-tcard="SS"] .tcard-name'), 'QA Summer Skirmish');
    assert.match(await text('[data-tcard="SS"]'), /4,500/);
    assert.match(await text('[data-tcard="SS"] .tcard-foot'), /QA note/);
    await click('[data-new-tournament]');
    assert.ok(await page.$eval('[data-create-panel]', (panel) => !panel.hidden));
    await click('[data-create-cancel]');
  });

  await step('locked details rows refuse typing', async () => {
    await open(page, '#/admin/tournaments/SS/details');
    await click(cellSel(WS, 6, 1));
    await page.keyboard.type('x');
    await pause();
    assert.match(await statusText(WS), /is filled in for you/i);
  });

  await step('schedule tab edits a time', async () => {
    await click('[data-ws-tab="schedule"]');
    await pause(300);
    const real = await rowCount(WS);
    await click(cellSel(WS, 0, 2));
    await typeEnter('7:00 PM PT');
    await saveSheet(WS);
    assert.match(await statusText(WS), /Saved/i);
    assert.equal(await rowCount(WS), real);
  });

  await step('teams tab registers a team and refuses a played one', async () => {
    await click('[data-ws-tab="field"]');
    await pause(300);
    assert.ok(await page.$eval(cellSel(WS, 0, 3), (td) => td.classList.contains('ro')));
    await click(cellSel(WS, 0, 3));
    await page.keyboard.type('x');
    await pause();
    assert.match(await statusText(WS), /filled in for you/i);
    const playedRow = await page.evaluate(async (sel) => {
      const { matchesFor, TEAMS } = await import('/data.js');
      const played = new Set(matchesFor('SS').flatMap((m) => (m.sides || []).map(([id]) => TEAMS[id])));
      return [...document.querySelectorAll(sel + ' tbody tr:not(.sheet-ghost)')]
        .find((row) => played.has(row.querySelector('td[data-c="1"]').textContent.trim()))?.dataset.r;
    }, WS);
    assert.ok(playedRow, 'a registered team has recorded results');
    await click(`${WS} tbody tr[data-r="${playedRow}"] th.sheet-rownum`);
    await click(`${WS} [data-delete-rows]`);
    await saveSheet(WS);
    assert.match(await statusText(WS), /already played/i);
    await shot(page, outDir, 'played-team-removal-refused');
    await click(`${WS} [data-discard]`);
    assert.match(await statusText(WS), /Changes discarded/i);
  });

  await step('creators tab books a creator through an empty row', async () => {
    await click('[data-ws-tab="creators"]');
    await pause(300);
    const real = await rowCount(WS);
    await click(cellSel(WS, real, 0));
    await page.keyboard.type('QA Invalid');
    await page.keyboard.press('Tab');
    await page.keyboard.type('caster');
    await page.keyboard.press('Tab');
    await typeEnter('90');
    await saveSheet(WS);
    assert.match(await statusText(WS), /Saved/i);
    assert.equal(await rowCount(WS), real + 1);
  });

  await step('results tab shows the bracket editor', async () => {
    await click('[data-ws-tab="results"]');
    await pause(300);
    assert.ok(await page.$$eval(`${WS} .mcell`, (cells) => cells.length > 0));
    assert.match(await text('[data-ws-note]'), /Click an open session/);
  });

  await step('a new tournament is created from the plus card', async () => {
    await open(page, '#/admin/tournaments');
    const existingCodes = await page.$$eval('[data-tcard]', (cards) => cards.map((card) => card.dataset.tcard));
    await click('[data-new-tournament]');
    await page.type('[data-new-name]', 'QA Invitational');
    assert.equal(await page.$eval('[data-new-prize]', (input) => input.type), 'text');
    assert.equal(await page.$('[data-new-team]'), null);
    await click('[data-prize-chip="2500"]');
    assert.equal(await page.$eval('[data-new-prize]', (input) => input.value), '2,500');
    await click('[data-prize-chip="2500"]');
    assert.equal(await page.$eval('[data-new-prize]', (input) => input.value), '');
    await click('[data-create]');
    await pause(400);
    assert.equal(await page.$('[data-tcards]'), null);
    assert.equal(await page.$$eval('[data-tswitch-chip]', (chips) => chips.length), existingCodes.length + 1);
    const code = await page.evaluate(() => location.hash.split('/')[3]);
    assert.ok(code && !existingCodes.includes(code));
    assert.equal(await page.$eval('.tswitch-chip.sel', (chip) => chip.dataset.tswitchChip), code);
    assert.equal(await text('.page-title'), 'QA Invitational');
    assert.match(await page.evaluate(() => location.hash), /\/field$/);
    assert.equal(await rowCount(WS), 0);
    assert.match(await text('.page-meta'), /No teams registered yet/i);
    const team = await page.evaluate(async () => Object.values((await import('/data.js')).TEAMS)[0]);
    await click(cellSel(WS, 0, 1));
    await typeEnter(team);
    assert.match(await text('.page-meta'), /No teams registered yet/i);
    await page.evaluate((sel) => { window.qaPanel = document.querySelector(sel); }, WS);
    await saveSheet(WS);
    assert.match(await statusText(WS), /Saved/i);
    assert.equal(await rowCount(WS), 1);
    assert.ok(await page.evaluate((sel) => window.qaPanel === document.querySelector(sel), WS));
    assert.match(await text('.page-meta'), /1 of 4 teams registered/i);
  });

  await step('switching tabs keeps your place on the page', async () => {
    await open(page, '#/admin/people/players');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    for (const tab of ['creators', 'players']) {
      await page.$eval(`.sheet-tabs.global a[href="#/admin/people/${tab}"]`, (link) => link.click());
      await pause(300);
      assert.equal(await page.evaluate(() => location.hash), `#/admin/people/${tab}`);
      const position = await page.$eval('.sheet-tabs.global', (tabs) => ({ y: window.scrollY, top: tabs.getBoundingClientRect().top, height: window.innerHeight }));
      assert.ok(position.y > 0);
      assert.ok(position.top >= 0 && position.top < position.height);
      await shot(page, outDir, `tab-scroll-${tab}`, { fullPage: false });
    }
    await open(page, '#/admin/tournaments/SS/details');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const before = await page.evaluate(() => window.scrollY);
    assert.ok(before > 0);
    for (const tab of ['schedule', 'results']) {
      // Click without Puppeteer scrolling the link into view first.
      await page.$eval(`[data-ws-tab="${tab}"]`, (link) => link.click());
      await pause(300);
      assert.equal(await page.evaluate(() => location.hash), `#/admin/tournaments/SS/${tab}`);
      const position = await page.$eval('[data-ws-tabs]', (tabs) => ({ y: window.scrollY, top: tabs.getBoundingClientRect().top, height: window.innerHeight }));
      // A tab whose page is shorter than the viewport legitimately rests at 0.
      assert.ok(position.top >= 0 && position.top < position.height);
      await shot(page, outDir, `tab-scroll-${tab}`, { fullPage: false });
    }
  });

  await step('the tournament page has no card strip above the tabs', async () => {
    await open(page, '#/admin/tournaments/SS/details');
    assert.equal(await page.$('[data-tcards]'), null);
    assert.ok(await page.$('[data-tswitch]'));
    assert.ok(await page.$eval('[data-ws-tabs]', (tabs) => tabs.getBoundingClientRect().top < 700));
    const other = await page.$eval('[data-tswitch-chip]:not(.sel)', (chip) => ({ code: chip.dataset.tswitchChip, name: chip.textContent.trim() }));
    await click(`[data-tswitch-chip="${other.code}"]`);
    assert.equal(await text('.page-title'), other.name);
    assert.equal(await page.evaluate(() => location.hash), `#/admin/tournaments/${other.code}/details`);
    assert.equal(await page.$eval('.sheet-tab.active', (tab) => tab.dataset.wsTab), 'details');
    assert.equal(await page.evaluate(() => window.scrollY), 0);
  });

  await step('cancelled navigation preserves the next tab scroll', async () => {
    await open(page, '#/admin/tournaments/SS/details');
    await click(cellSel(WS, 3, 1));
    await typeEnter('QA unsaved note');
    dialogPolicy = 'dismiss';
    try {
      await page.evaluate(() => { location.hash = '#/admin/people/creators'; });
      await pause(300);
      assert.equal(await page.evaluate(() => location.hash), '#/admin/tournaments/SS/details');
      assert.match(await statusText(WS), /Not saved yet/i);
    } finally {
      dialogPolicy = 'accept';
    }
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    assert.ok(await page.evaluate(() => window.scrollY > 0));
    await page.$eval('[data-ws-tab="results"]', (link) => link.click());
    await pause(300);
    assert.equal(await page.evaluate(() => location.hash), '#/admin/tournaments/SS/results');
    assert.ok(await page.evaluate(() => window.scrollY > 0));
    await page.evaluate(() => window.scrollTo(0, 0));
    await click('[data-ws-tab="details"]');
    assert.equal(await page.evaluate(() => window.scrollY), 0);
    assert.equal(await text(cellSel(WS, 3, 1)), 'QA note');
  });

  await step('an unknown tournament opens the chooser', async () => {
    await open(page, '#/admin/tournaments/unknown/details');
    assert.equal(await text('.page-title'), 'Tournament Management');
    assert.ok(await page.$('[data-tcards]'));
    assert.equal(await page.$('[data-workspace]'), null);
    assert.equal(await page.$('.sheet-tabs'), null);
  });

  await step('teams and people adds a team and a player', async () => {
    await open(page, '#/admin/people/teams');
    const teamRow = await rowCount(PEOPLE);
    await click(cellSel(PEOPLE, teamRow, 2));
    await page.keyboard.type('QA Team');
    await page.keyboard.press('Tab');
    await page.keyboard.type('qa_captain');
    await page.keyboard.press('Tab');
    await page.keyboard.type('SEP 19 2026');
    await page.keyboard.press('Tab');
    await typeEnter('NA');
    await saveSheet(PEOPLE);
    assert.match(await statusText(PEOPLE), /Saved/i);
    assert.ok(await page.$eval(cellSel(PEOPLE, teamRow, 1), (td) => td.classList.contains('ro')));
    await open(page, '#/admin/people/players');
    await click(cellSel(PEOPLE, await rowCount(PEOPLE), 1));
    await page.keyboard.type('QA Player#qa');
    await page.keyboard.press('Tab');
    await page.keyboard.type('QA Team');
    await page.keyboard.press('Tab');
    await typeEnter('42');
    await saveSheet(PEOPLE);
    assert.match(await statusText(PEOPLE), /Saved/i);
    await search(PEOPLE, 'QA Player');
    assert.equal(await text(cellSel(PEOPLE, 0, 2)), 'QA Team');
    assert.equal(await text(cellSel(PEOPLE, 0, 3)), '42');
  });

  await step('players tab marks solo jerseys read only', async () => {
    await clearSearch(PEOPLE);
    await search(PEOPLE, 'Setsuko');
    assert.ok(await page.$eval(cellSel(PEOPLE, 0, 3), (td) => td.classList.contains('ro')));
    await click(cellSel(PEOPLE, 0, 3));
    await page.keyboard.type('5');
    await pause();
    assert.match(await statusText(PEOPLE), /is filled in for you/i);
  });

  await step('a played tournament shows recorded teams read only', async () => {
    await open(page, '#/admin/tournaments/CC/field');
    assert.equal(await rowCount(WS), 8);
    assert.equal(await ghostCount(WS), 0);
    assert.ok(await page.$(`${WS} .sheet.is-readonly`));
    assert.equal(await page.$(`${WS} [data-add-row]`), null);
    assert.equal(await page.$(`${WS} [data-delete-rows]`), null);
    assert.equal(await page.$(`${WS} [data-save]`), null);
    assert.equal(await text('[data-ws-note]'), 'This tournament has already been played. Its teams are shown as they were recorded.');
    await click(cellSel(WS, 0, 1));
    await page.keyboard.type('x');
    await pause();
    assert.match(await statusText(WS), /read only/i);
  });

  await step('a photo drops onto a player and saves', async () => {
    await open(page, '#/admin/people/players');
    const ign = await text(cellSel(PEOPLE, 0, 1));
    photoEvent = await page.evaluate(async (name) => {
      const { PLAYERS, TOURNAMENTS, matchesFor, teamLeaderId } = await import('/data.js');
      const [id, player] = Object.entries(PLAYERS).find(([, p]) => p[0] === name);
      if (teamLeaderId(player[1]) !== Number(id)) return null;
      return TOURNAMENTS.find((t) => t.format === 'elim' && matchesFor(t.code)
        .some((m) => m.sides?.some(([team]) => team === player[1])))?.code;
    }, ign);
    assert.ok(photoEvent, 'row zero is a team leader with a public bracket');
    assert.ok((await dropPhoto(cellSel(PEOPLE, 0, 0))).targeted);
    await page.waitForSelector(`${cellSel(PEOPLE, 0, 0)}.dirty img.sheet-photo`);
    assert.match(await statusText(PEOPLE), /Photo added/i);
    await shot(page, outDir, 'photo-added-before-save');
    savedPhoto = await page.$eval(`${cellSel(PEOPLE, 0, 0)} img.sheet-photo`, (img) => img.src);
    await saveSheet(PEOPLE);
    assert.match(await statusText(PEOPLE), /Saved/i);
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForSelector(`${cellSel(PEOPLE, 0, 0)} img.sheet-photo`);
    assert.equal(await page.$eval(`${cellSel(PEOPLE, 0, 0)} img.sheet-photo`, (img) => img.src), savedPhoto);
    assert.ok(await page.$eval(`${cellSel(PEOPLE, 0, 0)} img.sheet-photo`, (img) => img.complete && img.naturalWidth > 0));
  });

  await step('a photo dropped on a read only leader cell is refused', async () => {
    await open(page, '#/admin/people/teams');
    await dropPhoto(cellSel(PEOPLE, 0, 1));
    assert.match(await statusText(PEOPLE), /Players tab/i);
    assert.ok(await page.$eval(cellSel(PEOPLE, 0, 1), (td) => !td.classList.contains('dirty')));
  });

  await step('the team leader photo reaches the public bracket', async () => {
    assert.ok(photoEvent && savedPhoto, 'the leader photo was saved');
    await open(page, `#/event/${photoEvent}`);
    assert.ok(await page.$$eval('.mcell-side img.avatar-img', (imgs, src) =>
      imgs.some((img) => img.src === src && img.complete && img.naturalWidth > 0), savedPhoto));
  });

  await step('global and tournament pages are visibly different scopes', async () => {
    await open(page, '#/admin/people');
    assert.match(await text('.scopebar.scope-global'), /SITE WIDE/);
    assert.ok(await page.$('.sheet-tabs.global'));
    await shot(page, outDir, 'global-scope');
    await open(page, '#/admin/tournaments/SS/details');
    assert.match(await text('.scopebar.scope-event'), /ONE TOURNAMENT/);
    assert.ok((await text('.scopebar.scope-event')).includes(await text('.page-title')));
    assert.ok(await page.$('.workspace.is-scoped'));
    assert.ok(await page.$('.sheet-tabs.event'));
  });

  await step('a stray file drop does not navigate away from the app', async () => {
    const href = await page.evaluate(() => location.href);
    assert.ok((await dropPhoto('.page-title')).prevented);
    await pause();
    assert.equal(await page.evaluate(() => location.href), href);
  });

  await step('old admin links redirect', async () => {
    await open(page, '#/admin/site');
    assert.equal(await page.evaluate(() => location.hash), '#/admin/tournaments');
    assert.match(await text('.page-title'), /^Tournament Management$/i);
    await open(page, '#/admin/creators');
    assert.equal(await page.evaluate(() => location.hash), '#/admin/people/creators');
  });

  await step('no database names on any admin or portal page', async () => {
    for (const hash of ['#/admin', '#/admin/tournaments', '#/admin/people', '#/admin/social', '#/admin/ops', '#/staff/ops', '#/staff/deliverables', '#/staff/integrity', '#/me/profile', '#/me/history', '#/org/payouts', '#/sponsor', '#/creator', '#/teams', '#/players']) {
      await open(page, hash);
      assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /\bV_[A-Z_]{3,}\b|\bSP_[A-Z_]{3,}\b|BACKED BY/);
    }
  });

  const socialName = 'social players tab is a read-only sheet';
  let health;
  let healthError;
  try {
    health = await fetch(`${BASE}/api/health`).then((res) => res.json());
  } catch (err) {
    healthError = err;
  }
  if (health?.db === false) {
    results.push({ name: socialName, ok: true, skipped: true });
    console.log('skip ' + socialName + ' :: database unavailable');
    await shot(page, outDir, String(results.length).padStart(2, '0') + '-' + socialName.replace(/[^a-z0-9]+/gi, '-').toLowerCase());
  } else {
    await step(socialName, async () => {
      if (healthError) throw healthError;
      await open(page, '#/admin/social/players');
      await page.waitForSelector('.sheet.is-readonly', { timeout: 15000 });
      await pause();
      assert.match(await statusText('.sheet'), /read only/i);
      await click(cellSel('.sheet', 0, 1));
      await page.keyboard.type('x');
      await pause();
      assert.match(await statusText('.sheet'), /read only/i);
      await click('.sheet th.sheet-label[data-c="6"]');
      assert.match(await statusText('.sheet'), /Sorted by Impressions, low to high/i);
      let first = Number((await text(cellSel('.sheet', 0, 6))).replace(/\D/g, ''));
      let second = Number((await text(cellSel('.sheet', 1, 6))).replace(/\D/g, ''));
      assert.ok(first <= second);
      await click('.sheet th.sheet-label[data-c="6"]');
      assert.match(await statusText('.sheet'), /high to low/i);
      first = Number((await text(cellSel('.sheet', 0, 6))).replace(/\D/g, ''));
      second = Number((await text(cellSel('.sheet', 1, 6))).replace(/\D/g, ''));
      assert.ok(first >= second);
    });
  }

  await step('the teams page shows a card per team', async () => {
    await open(page, '#/teams');
    const teams = await teamCount();
    assert.ok(teams > 0);
    assert.equal(await page.$$eval('.team-card', (cards) => cards.length), teams);
    assert.ok(await text('.team-card .team-card-name'));
    assert.match(await text('.team-card .team-card-foot'), /MEET THE ROSTER/);
  });

  await step('the old rosters link redirects to teams', async () => {
    await open(page, '#/rosters');
    assert.equal(await page.evaluate(() => location.hash), '#/teams');
    await open(page, '#/rosters/tft');
    assert.equal(await page.evaluate(() => location.hash), '#/teams/tft');
  });

  await step('opening a team card reveals a player card for everyone on it', async () => {
    await open(page, '#/teams');
    const size = await rosterSize(await page.$eval('.team-card', (card) => card.dataset.teamCard));
    assert.ok(size > 0);
    await click('.team-card');
    await pause(300);
    assert.ok(await page.$eval('.roster-overlay', (el) => !el.hidden && el.classList.contains('open')));
    assert.equal(await page.$$eval('.player-card', (cards) => cards.length), size);
    assert.notEqual(await text('.player-card .player-card-value'), '–');
    assert.ok(await text('.player-card .player-card-quote'));
    assert.ok(await page.evaluate(() => document.body.classList.contains('has-overlay')));
  });

  await step('the overlay closes on escape and returns focus', async () => {
    await page.keyboard.press('Escape');
    await pause(400);
    assert.ok(await page.$eval('.roster-overlay', (el) => el.hidden));
    assert.ok(await page.evaluate(() => !document.body.classList.contains('has-overlay')));
    assert.ok(await page.evaluate(() => document.activeElement === document.querySelector('.team-card')));
  });

  await step('a tournament page shows its teams as the same cards', async () => {
    await open(page, '#/event/SS');
    assert.equal(await page.$$eval('#view .team-card', (cards) => cards.length), 4);
    await click('.team-card');
    await pause(300);
    assert.ok(await page.$eval('.roster-overlay', (el) => !el.hidden && el.classList.contains('open')));
    assert.ok(await page.$$eval('.roster-modal .player-card', (cards) => cards.length) >= 4);
    assert.match(await text('.roster-modal-meta'), /REGION/);
  });

  await step('team and player social links stay clickable inside the overlay', async () => {
    assert.ok(await page.$('.roster-modal-head .socials a[href^="https://"]'));
    assert.ok(await page.$('.player-card .socials a[href^="https://"]'));
    assert.equal(await page.$$eval('.roster-modal a a', (links) => links.length), 0);
  });

  await step('a solo format shows player cards with no team cards', async () => {
    await open(page, '#/teams/tft');
    assert.ok(await page.$('.player-card'));
    assert.equal(await page.$('.team-card'), null);
  });

  await step('a solo format event lists its entrants instead of teams', async () => {
    await open(page, '#/event/TF');
    assert.ok(await page.$('.player-card'));
    assert.equal(await page.$('.team-card'), null);
  });

  await step('no page errors during the run', async () => {
    assert.deepEqual(pageErrors, []);
  });
} finally {
  console.log(`QA ${results.filter((r) => r.ok).length}/${results.length} passed \u00b7 receipts in ${outDir}`);
  await writeFile(join(outDir, 'summary.json'), JSON.stringify(results, null, 2) + '\n');
  await browser.close();
}
process.exit(results.some((r) => !r.ok) ? 1 : 0);
