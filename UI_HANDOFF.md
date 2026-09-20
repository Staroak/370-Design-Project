# Frontend UI Handoff

The database is UI-ready as of `sql/17_ui_readiness.sql` + `sql/18_ui_seed_fill.sql`.
This document is the contract between the database and the frontend that gets built
on top of it: what data exists, which view backs which screen, and the decisions
already made so the UI phase doesn't have to re-litigate them.

## Build the database

```bash
bash sql/run_ui_setup.sh <mysql-root-password>
```

Rebuilds `design_project_370` from scratch (schema → seed → views → roles →
procedures (07) → ACID fixes → null fixes → UI layers (17, 18) → stages and
per-map scores (19) → social tracking (20) → the generated MTB VAL Draft seed (21))
and writes smoke-test evidence to `sql/ui_setup_output.txt`. Database and client
run as utf8mb4 (one imported Riot ID is Cyrillic). Do **not** load `13_bulk_data.sql` into a UI database —
its generated ids overlap the UI seed layer and its placeholder rows
(`Team 0001`, `gp00001#gen`) are stress-test junk, not demo data.

## What the demo data now contains

| State | Tournament | Why it exists |
|---|---|---|
| completed | Creator Cup (8-team Valorant bracket) | full bracket, stats, payouts |
| completed | MTB Winter Clash (4-team bracket) | second champion for Q7 |
| completed | MTB TFT Open (8-player solo lobbies) | points-by-placement format |
| completed | Rocket League 1v1 Showdown | 1v1 best-of-3 format |
| **live** | MTB Summer Skirmish | semis played, final scheduled + TBD |
| **upcoming** | MTB Fall Invitational | registered field, no results yet |
| completed | MTB VAL Draft: Effloresce (8 draft teams, groups + BO3 bracket + third place) | imported from the organizer's sheet; per-map scores, tiers, logos, 40 player x accounts, a social tracking window |

Plus: all 56 players have countries and birth dates (the 46 real Creator Cup IGNs
deliberately keep `real_name = NULL` — they are real people's handles, so the UI
falls back to IGN); all 8 teams have region, founded date, and a linked captain;
creators have display names; solo players have prize payouts (`payee_type='player'`);
one payment and one deliverable are `pending` so queues aren't empty.

## Screens → views

| Screen | Backing view | Role tier |
|---|---|---|
| Tournament list / homepage | `v_public_schedule` (+ `Tournament.status` for live/upcoming badges) | audience |
| Bracket page | **`v_public_bracket`** (new): `round`, `bracket_slot`, competitors, winner; NULL competitors = TBD | audience |
| Standings / leaderboard | `v_public_standings` (now direction-aware via `score_direction`) | audience |
| Team rosters | `v_public_rosters` | audience |
| Player stat leaderboard | `v_public_player_stats` | audience |
| My profile (+salary) | `v_my_profile` | player |
| My match history | `v_my_match_history` | player |
| Org payout ledger | `v_my_team_payouts` | esports_org |
| Match-day run sheet | `v_tournament_ops` | staff |
| Deliverable tracker | `v_deliverable_status` (now shows creator names) | staff |
| Data-quality reports | `v_registration_violations`, `v_match_integrity` | staff |
| P&L dashboard | `v_org_financials` | admin |
| Outstanding payments | `v_outstanding_payments` (now includes player payees) | admin |
| Org member directory | `v_org_membership` | admin |
| Sponsor portal | `v_my_contract_deliverables` | sponsor |
| Creator portal | `v_my_creator_assignments` (now named, per-tournament stream counts) | creator |
| Group standings (group-stage tournaments) | `v_public_group_standings` | audience |
| Series / map lines | `v_public_series` | audience |
| Event rosters incl. time-boxed draft rosters | `v_public_tournament_rosters` (the classic `v_public_rosters` only shows `leave_date IS NULL`) | audience |
| Data-quality reports (added) | `v_map_integrity`, `v_draft_tier_violations` | staff |
| Social Reach `#/admin/social` | `v_admin_social_summary`, `v_admin_social_leaderboard`, `v_admin_post_latest`, `v_admin_collector_runs` via `/api/social/*` | admin |

Write operations = the procedures in `sql/07_transactions.sql` and `sql/19_valorant_draft_support.sql`:
`sp_register_team`, `sp_record_placement`, `sp_pay_team_prize`, `sp_onboard_org`,
`sp_record_map_score` (records one map score and re-settles the series), and
`sp_assert` (lets a plain SQL seed abort cleanly).

## Bracket rendering rules

- `round` is 1-based from the earliest round; `bracket_slot` is the position within
  the round. Label rounds from the top: `MAX(round)` = Final, `MAX(round)-1` = Semis, etc.
- A match with no participants is TBD (the live tournament's final ships this state).
- Winner = the participant with `placement = 1` (unique per match by constraint).
- For non-bracket formats (TFT lobbies, best-of-N series) `round` is the lobby/game
  number and `bracket_slot` is 1 — render as a list, not a tree.

## Stages and series (added with 19)

- Every tournament has at least one `Stage` (`kind` = group | bracket | lobby | series,
  `best_of` 1/3/5/7). Legacy tournaments got one backfilled stage each.
- `Match.round` and `bracket_slot` restart per stage; `uq_match_stage_bracket` is
  (tournament, stage, round, slot). Group matches carry `group_label` ('A', 'B').
- `v_public_bracket` keeps its original columns and appends `stage_no`, `stage_name`,
  `stage_kind`, `best_of`, `group_label`. Label rounds within a stage; render `group`
  stages as tables, `bracket` stages as trees, `lobby` / `series` as lists. The
  third-place match is its own stage.
- Per-map scores live in `MatchMap` (match, map_no, optional map_name) and
  `MatchMapScore` (match, map_no, competitor, rounds_won). `MatchParticipant.points`
  = maps won; `final_score` is maps for BO3 ('2-1') and rounds for BO1 ('13-8'),
  always from the winner's side.
- `v_map_integrity` flags the imported third-place match as 'series settled without
  a majority' on purpose: the organizer's sheet recorded one map of a BO3.

## Vocabularies (decided, some DB-enforced)

- `Tournament.status`: `upcoming | live | completed | cancelled` (CHECK-enforced).
- `Tournament.score_direction`: `high | low` (ENUM; label the standings column
  "points" vs "strokes/time" accordingly).
- `Payments.payee_type`: `staff | team | player` (ENUM). `Payments.status`:
  `pending | paid` by convention (defaults to `pending`; views treat NULL as unpaid).
- `Deliverables.status`: `pending | fulfilled` by convention.
- `Membership.role`: `admin` is load-bearing (admin views filter on it); others free.
- `Stage.kind`: `group | bracket | lobby | series` (ENUM); `best_of`: 1, 3, 5, 7 (CHECK).
- `RankTier` (Valorant): PRO, Immortal/Radiant, Ascendant, Diamond, Plat and Below
  (`tier_order` 1-5). Tiers hang off `Roster.rank_tier_id`.
- `SocialAccount.platform`: `x | twitch | instagram | discord | tiktok | youtube`;
  `owner_type`: `org | team | player | creator | sponsor | external`. Handles are
  stored lowercase without '@'.
- `SocialPost.attribution`: `org | hashtag | mention | window | conversation | manual`
  (NULL = collected but not attributed). Set together with `tournament_id`
  (trigger-enforced).
- `CollectorRun.provider`: `fixture | x_api`; `job`: `accounts | org_posts |
  participant_posts | mentions | conversation | resnapshot | all`; `status`:
  `running | ok | partial | failed`.
- Metric snapshots are append-only (UPDATE is refused by trigger);
  `PostMetricSnapshot.source`: `public | owner | fixture`.

## Auth strategy for the mock (decided)

The `v_my_*` views filter on `SESSION_USER()` — real per-person MySQL accounts.
That works for the class demo accounts but not for a pooled web app connection,
and MySQL has no real row-level security. So:

- **Clickable mock (phase 1):** no real auth. Ship a role-switcher (audience,
  player *aus#MTB*, org *QOR*, staff, admin, sponsor *Red Bull*, creator *revrzd*)
  and filter client-side to imitate what each view would return.
- **Real backend (phase 2):** connect as one app account, put the row filtering in
  the API layer (org/player scoping in `WHERE` clauses), and treat the view
  definitions as the specification of what each role may see.

## Live data: the first phase-2 slice

`ui/serve.mjs` now answers `/api/*` from MySQL (a `mysql2` pool built from `.env`)
while still serving the mock UI statically. No auth yet (the mock-phase decision
above); every query scopes to `org_id = 1` in its WHERE clause. When MySQL is
unreachable, `/api/*` returns 503 and the Social page shows an offline panel with a
retry button; the rest of the UI is unaffected.

- `GET /api/health`
- `GET /api/social/tournaments`
- `GET /api/social/summary?tournament_id=`
- `GET /api/social/leaderboard?tournament_id=&owner=`
- `GET /api/social/posts?tournament_id=&attribution=&sort=&limit=` (each post carries
  its snapshot `series`)
- `GET /api/social/posts/:id/growth?tournament_id=`
- `GET /api/social/runs?tournament_id=&limit=` (includes scheduler status)

`#/admin/social/<tab>[/<post id>]` deep-links a tab (overview, players, posts,
collector) or an expanded post. Set `SOCIAL_SCHEDULER=1` to run due collector jobs
inside the server every 15 minutes.

## Collector

`node tools/social/collect.mjs --tournament <id|name> [--job all|accounts|org_posts|participant_posts|mentions|conversation|resnapshot] [--provider fixture|x] [--as-of ISO] [--budget usd] [--dry-run]`

- Fixture provider (default): deterministic recorded data under
  `tools/social/fixtures/effloresce/`; metrics grow with post age at `--as-of`, so
  running with increasing `--as-of` values builds a time series offline.
- X provider: app-only bearer (`X_BEARER_TOKEN`); optional owner mode
  (`X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_REFRESH_TOKEN`) adds link and profile clicks
  for the org's own posts only. Pay-per-use prices live in
  `tools/social/lib/ingest.mjs` (`PRICES`) and surface per run as `est_cost_usd`.
  The endpoint code carries a "verify against docs.x.com before first live run"
  note; no test or fixture path ever touches the network.
- Discovery jobs read incrementally from per-account posted-at high-water marks;
  only `resnapshot` refreshes metrics (1h / 6h / 24h cadence by post age, up to
  `resnapshot_days`).
- `.env.example` lists every variable.

## Admin structure (as of 2026-09-19)

The admin is tournament-first. Everything an organizer edits lives in one of
three places, and none of them shows a table, view or procedure name:

- **Tournament Management** is two pages. `#/admin/tournaments` is the
  **chooser**: a grid of banner cards, one per tournament plus a dashed "New
  tournament" card, and nothing else. Picking one opens
  `#/admin/tournaments/<code>/<tab>`, a **page of its own** for that tournament,
  with no card strip above it, so the tabs sit near the top of the viewport
  instead of below seven cards. That page leads with the tournament's name, a
  row holding "ALL TOURNAMENTS", one chip per tournament for switching in a
  single click, and VIEW PUBLIC PAGE. Below that are the Sheets-style tabs:
  DETAILS (a two-column settings sheet: name, prize pool, dates, note,
  champion copy; game, format, status, champion and teams are filled in),
  SCHEDULE (this tournament's sessions and times), RESULTS (the bracket
  editor from the old Operations console, scoped to this tournament), TEAMS
  or PLAYERS (its field), CREATORS (its bookings). The New card opens the
  create panel, which asks for a **name and nothing else** (see "Creating a
  tournament before the teams exist" below).
- **Teams & People `#/admin/people[/<tab>]`:** the site-wide lists as sheets:
  TEAMS, PLAYERS, CREATORS, ASSIGNMENTS. Typing into an empty row creates a
  team, a player or a creator.
- **Social Reach `#/admin/social`:** unchanged dashboard; its PLAYERS tab is a
  read-only sheet.
- `#/admin/site` and `#/admin/creators` redirect to the pages above.
  `#/admin/ops` still renders the season-wide results editor but is not in
  the admin bar. The dashboard keeps finance, outstanding payments, members,
  and the "reset demo data" button.

**Changing a tab keeps your place.** The router used to scroll to the top on
every hash change, which threw the reader back to the top of the page on every
tab click. `tabGroupKey()` in `ui/app.js` marks the routes whose last segment is
a tab within one page (a tournament, Teams & People, Social Reach). Moving
between tabs of the same page no longer scrolls to the top, and if the reader
had scrolled past the tab strip it is pulled back just far enough to sit at the
top. It never scrolls downward. A tab whose page is shorter than the viewport
legitimately rests at 0.

**Which page is which scope.** Teams & People, Social Reach and the dashboard
carry a steel-railed bar reading "SITE WIDE · Every tournament shares this
page". A tournament workspace carries a gold rail down its whole left edge, a
bar reading "ONE TOURNAMENT · You are inside <name>", and gold tab accents;
its tab strip is `.sheet-tabs.event`, the global ones are `.sheet-tabs.global`.
Every tab note names its own scope, so the TEAMS tab says team names and photos
live on Teams & People while the tab itself only registers teams for this event.
The component is `scopeBar({ kind, badge, title, note, art })` in `ui/ui-kit.js`.

**Persistence (mock phase):** the same `localStorage` store as before, now
with `newTeams`, `newPlayers`, `playerAvatars` and `eventFields` alongside
`eventEdits`, `matchTimes`, `teamEdits`, `playerEdits`, `creators`,
`creatorAssignments`, `created` and `results`. RESET DEMO DATA clears all of it.
Phase 2 maps every mutator to a write API call (see `PRODUCTION.md`).

**Still not editable (deliberate):** recorded results beyond entering a new
one, K/D/A corrections, lobby placements, Rocket League game scores, roster
moves between teams, site branding, constellation glyphs.

## Admin spreadsheets (added 2026-09-19)

The organizer runs events out of Google Sheets, so tabular admin data renders
as spreadsheets inside the Nightwatch theme. One component, used by every
admin sheet above.

- **Component:** `ui/sheet.js` (DOM), `ui/sheet-core.js` (pure logic, covered
  by `ui/sheet-core.test.mjs`; autosave paths covered by `ui/sheet.test.mjs`
  with a DOM stub), `ui/sheet.css`. Lettered columns and numbered rows (row 1
  is the gold header band), a name box and formula bar with the search built
  into the same bar, click and type, drag or shift to select ranges, arrow,
  Tab and Enter travel, Ctrl+C and Ctrl+V of whole blocks to and from Sheets
  (a pasted header row is matched to columns by name), one-click sort (a
  physical reorder, like Sheets), column resize remembered per sheet, undo
  and redo that survive saves, checkbox and link cells, type-ahead cells for
  creators, events, roles and teams (never dropdowns).
- **Explicit save.** Edits stay in the grid until SAVE CHANGES (or Ctrl+S);
  the status line reads "Not saved yet · 3 cells changed · 1 new row" until
  then, and "Saved · ..." afterwards. Cells that fail a rule get a red corner
  and the status says "1 cell needs a fix" with a "Show me" link; SAVE refuses
  until they are fixed ("Fix 1 cell before saving: at least one link
  required"). DISCARD throws unsaved edits away. Undo and redo keep working
  across saves. Removing rows is not final until you save, so it asks nothing.
  The router asks before leaving a page with unsaved edits. Autosave was built
  and then removed on the organizer's call: one person edits at a time, and an
  explicit save maps to one transaction in the phase-2 API.
- **Empty rows.** Every editable sheet keeps five empty rows at the bottom;
  typing into one creates a row. Empty rows never count as changes.
- **Plain language.** Headers are Title Case in the body font; guidance,
  status and validation text are sentences. Nothing shows a database name.
- **Contract for phase 2:** rows carry a stable id (the key field, or
  `new-N` for rows added in the grid). On SAVE CHANGES the grid calls
  `onSave` with `{ updated: [{ rid, before, after, changes }], added: [{ rid, row }],
  removed: [{ rid, row }] }` and expects `{ ok, errors: { [rid]: message }, rows }`.
  Rows named in `errors` stay marked; the rest re-baseline from `rows`. The
  write API described in `PRODUCTION.md` accepts exactly this diff, one
  request per save.
- **Proof:** `npm run qa` drives Chrome through `qa/sheet-qa.mjs`, 43 steps
  (typing and saving, undo, paste with header row, blocked saves on invalid
  cells, reload persistence, sort, delete, bookings, the leave guard, every
  Tournament Management tab, creating a tournament from a name alone and
  registering a team into it, a played tournament's read-only teams, dropping
  a photo and saving it, a refused drop on a read-only leader cell, the leader
  photo reaching the public bracket, the global and event scope treatments, a
  stray file drop, Teams & People adds, the redirects, a sweep for database
  names on every admin and portal page, the read-only social sheet) and writes
  numbered screenshot receipts plus
  `summary.json` under `qa/receipts/run-<stamp>/`. Needs the dev server and
  Google Chrome; `CHROME_PATH` and `BASE_URL` override the defaults.
  `qa/shots.mjs` takes ad-hoc screenshots of any hash route; from Git Bash on
  Windows run it with `MSYS_NO_PATHCONV=1`, otherwise the shell rewrites
  `#/admin/...` into a Windows path and the screenshot lands on the home page.

## Player photos and team leaders (added 2026-09-19)

The brackets read like an organizer's bracket spreadsheet: every team row
carries a small portrait of that team's leader, and every solo competitor
carries their own.

- **Uploading.** Teams & People > PLAYERS leads with a **Photo** column.
  Drag an image file onto the cell, click the cell to pick one, or paste one
  while the cell is selected. Dropping several files at once fills consecutive
  rows downward. The drop only makes the cell dirty; SAVE CHANGES persists it,
  like every other sheet edit. A drop that misses a photo cell is swallowed so
  the browser never navigates away and loses unsaved edits.
- **Storage.** `readImageFile()` in `ui/sheet.js` center-crops to a square,
  redraws at 96 x 96, and encodes PNG when the source has transparency
  (png, gif, webp, svg) and JPEG at 0.85 otherwise, re-encoding at 0.7 if the
  string runs past 150 000 characters. `setPlayerAvatar()` in `ui/data.js`
  rejects anything that is not a `data:image/(png|jpeg|webp)` URL or runs past
  200 000 characters, and rolls the write back with "browser storage is full"
  if `localStorage` refuses it. Photos live in `store.playerAvatars`, keyed by
  player id, and clear with RESET DEMO DATA. Phase 2 replaces this with an
  upload endpoint and a URL column; nothing above the data layer changes.
- **Who represents a team.** `teamLeaderId(teamId)` resolves, first hit wins:
  the captain name when it matches a player IGN exactly, then the seeded
  `TEAM_META[id].leaderId`, then the team's jersey 1 player. The seed captains
  are bare handles (`jarebeartv`) while IGNs carry tags (`JareBear#TTV`), so
  without the explicit `leaderId` no team would ever resolve. The global TEAMS
  sheet shows a read-only **Leader** thumbnail that points back at the Players
  tab.
- **Fallback.** With no photo, `avatarHtml()` in `ui/ui-kit.js` draws a
  monogram tile: the first two alphanumeric characters of the name over a
  muted hue hashed from that name, so it is stable and the bracket looks
  complete before anyone uploads anything.
- **Where portraits appear.** Public bracket cells and the placeholder rows,
  the admin RESULTS bracket, the champion box, the match scoreboard, player
  pages, team pages and team rosters.

## Creating a tournament before the teams exist (added 2026-09-19)

An organizer starts planning an event long before anyone registers, so the
create panel asks for a **name and nothing else**.

- Prize pool is a plain text field with a `$` prefix and 1,000 / 2,500 / 5,000
  chips, never a number input; the scroll spinners are suppressed site-wide,
  including on the match score inputs. Dates are a plain optional text field.
  Both render as "PRIZE POOL TBD" and "DATES TBD" through `prizeLabel()` and
  `datesLabel()` until they are filled in, and the DETAILS sheet accepts them
  blank.
- A new tournament starts with an empty field, a note of "No teams registered
  yet", and lands the organizer straight on its TEAMS tab.
- **That tab is the registration sheet.** Type a team name into an empty row
  to register it, delete a row to drop one. `registerTeam()` refuses a
  duplicate and refuses to exceed `eventCapacity()` (2 ^ highest round, so 4
  for a new bracket); `unregisterTeam()` refuses a team that has already
  played, because its results would be lost. The note counts up through
  "1 of 4 teams registered" to "4 teams registered", and the card above
  repaints without a reload. A tournament that is already played, such as
  Creator Cup, shows its recorded teams read only instead.
- **Seeded names.** Once the field is full, the unplayed first-round matches
  show their pairing (field[0] against field[3], field[1] against field[2]),
  so the bracket reads like a bracket before a single result is entered.
  Dropping below a full field clears those hints again.

## The Teams page and the roster overlay (added 2026-09-19)

The old Rosters page was a flat list of names. It is now **Teams**, at
`#/teams[/<game>]`, and `#/rosters[/<game>]` redirects to it so older links keep
working.

- **Team cards.** One vertical card per team: its logo, name, region, player
  count and who leads it. Logos are uploaded through the same drag-and-drop
  image column as player photos, on Teams & People > TEAMS, and fall back to a
  name-hashed monogram so nothing looks broken before anyone uploads one.
- **The overlay.** Clicking a card fades and blurs the page behind it and
  animates in one player card per roster member: portrait with a jersey badge,
  then the player's name, rank, social links, a quote and a one line
  description. It closes on the X, on Escape, and on a backdrop click, returns
  focus to the card that opened it, traps Tab inside itself while open, and
  resets cleanly if a link inside it navigates away. The whole thing honours
  `prefers-reduced-motion`.
- **Solo formats.** Teamfight Tactics and Rocket League have no teams, so those
  tabs render the competitors directly as player cards with no overlay.
- **One component, used twice.** `teamCardHtml`, `playerCardHtml`,
  `rosterOverlayHtml` and `wireRosterOverlay` live in `ui/ui-kit.js`;
  `teamCardFor`, `playerCardFor` and `resolveTeamRoster` in `ui/pages.js` bind
  them to the data. A tournament's public page uses exactly the same cards and
  the same overlay for the teams playing it, so a team reads the same
  everywhere.
- **The data behind a player card.** `playerProfile(pid)` returns
  `{ rank, quote, bio }`, always strings, seeded for all 56 players and
  editable as the Rank, Quote and About columns on the Players sheet.
  `teamSocials` and `playerSocials` return `{ twitch, instagram, twitter }`,
  rendered by `socialLinks()` as icon links that open in a new tab. A value with
  no protocol is prefixed with `https://`; anything containing whitespace or a
  quote renders as plain text rather than an anchor.
- **Empty slots.** A bracket cell with no competitor yet draws a blank dotted
  tile, never a monogram, so "TBD" cannot be mistaken for a team's initials.

## Known caveats left open (deliberately)

- The 4 BCNF-violating relations are reported, not normalized (Sprint 5 decision —
  decomposing them cascades into views, queries and triggers; nothing UI-facing needs it).
- `Users.password` is a placeholder literal; real hashing belongs to the phase-2 backend.
- Team logos now exist (`Teams.logo_url`, imgur links from the draft sheet); teams
  without one still get an initials avatar. Players have no image column.
- The X provider is written to the v2 docs but has never run live; the first live
  run should be `--dry-run`, then a pass with `--budget 1`.
- `Players.real_name` stays NULL for the 40 imported draft players (same privacy
  rule as the Creator Cup roster); `display_name` carries the public handle.
- `Match` is a reserved word — any ORM config must quote the table name.
