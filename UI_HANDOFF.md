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

## Admin editability (Site Editor)

Everything the audience sees is either derived from data or editable in the mock:

- **`#/admin/site` (Site Editor, admin rolebar):** three tabs. EVENTS edits an
  event's name, prize, dates, note, champion meta/prize copy, and every match
  time. TEAMS edits name, captain, founded, region (renames propagate into
  champion records and standings). PLAYERS edits IGN and jersey via search
  (IGN renames propagate into solo/lobby match rows and champion records).
- **Derived, so they follow result entry:** TFT standings (`tftStandings()`
  computes from lobby matches; the old hardcoded table is gone), Rocket League
  titles and entrants, team region on team pages, footer event/prize totals.
- **Persistence:** same localStorage store as the ops console, new keys
  `eventEdits`, `matchTimes`, `teamEdits`, `playerEdits` (all backward
  compatible; RESET DEMO DATA clears them). Phase 2 maps these to UPDATEs on
  `Tournament`, `Match`, `Teams`, `Players`.
- **Input guard:** mutators reject `<` and `>` in free text because several
  audience renderers interpolate names unescaped; the phase-2 API should
  escape at render instead.
- **Fixed along the way:** `reconcileElimTournaments` no longer clobbers seed
  champion blurbs (Creator Cup and Winter Clash showed "RESULT ENTERED IN THE
  ADMIN CONSOLE" on every load).
- **Proof harness:** `node ui/smoke.mjs` (25 assertions) covers the derived
  standings, mutator validation, rename propagation, and the reconcile fix.

Still not editable (deliberate): recorded results and K/D/A stats corrections,
lobby placements, RL game scores, roster moves between teams, site branding,
and constellation glyphs.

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
