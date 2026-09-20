# Production readiness

Assessment date: 2026-09-19. Branch `feat/effloresce-social`.

This is the honest gap list between what runs on a laptop today and what an
organizer can hand to players, casters and sponsors with a public URL. It is
ordered: each phase makes the next one possible. The database side is further
along than the application side, and that shapes the order.

## Where it stands today

| Area | Today | Gap for production |
|---|---|---|
| Public pages (events, matches, standings, rosters, players) | Render from `ui/data.js`, a JavaScript copy of the seed data. | Read from the `v_public_*` views over the API. Otherwise the site shows demo data no matter what is in MySQL. |
| Admin pages (Tournament Management, Teams & People, Check-in) | Spreadsheet grids and a results editor that save to `localStorage` in the admin's own browser. | Save through a write API into MySQL. Today two admins on two laptops see two different sites. |
| Social Reach dashboard | Live. Reads MySQL through `/api/social/*`. | Fine as a pattern. Every other screen should follow it. |
| Authentication | None. "VIEW AS" in the header grants any visitor the admin pages. `Users.password` holds a placeholder literal. | Real sign in (hashed passwords or a hosted identity provider), server-side role checks on every admin and write route, CSRF protection for cookie sessions. |
| Authorization | Views filter by `SESSION_USER()`, written for per-person MySQL accounts. The API hardcodes `org_id = 1`. | The API connects as one least-privilege application account and applies org and role scoping in its `WHERE` clauses. The view definitions are the specification of what each role may see. |
| Database | MySQL 8.0.46 on localhost as `root`, built by `sql/run_ui_setup.sh`, which drops and recreates the database. | Managed MySQL 8 with automated backups and point-in-time recovery, an application user with grants limited to the tables, views and procedures it needs, and a migration runner for changes after the baseline. |
| Web server | Plain Node `http`, one process, no TLS, no compression, no cache headers, no request limits, no structured logs. | Container image, HTTPS at the edge, security headers, gzip, static caching, request logging, graceful shutdown, health checks wired to the platform. |
| Secrets | `.env` (gitignored) with the MySQL password and X API tokens. | A secrets manager or the host's encrypted environment. Rotate the X bearer token before first live run. |
| Collector | Runs inside the web process when `SOCIAL_SCHEDULER=1`, or by hand. Fixture provider only so far. | A separate scheduled job with its own budget alert. First live X run is `--provider x --dry-run`, then `--budget 1`. |
| Tests | 72 `node:test` cases, 25 smoke assertions, and the 43-step scripted browser QA in `qa/sheet-qa.mjs` with screenshot receipts. | Run them in CI on every push, including the browser QA against a MySQL service container. |
| Deployment | None. No Dockerfile, no CI workflow, no hosting account, no domain. | Everything in phase 2 below. |
| Front end | Desktop only (`body { min-width: 1100px }`), fonts from Google Fonts, free text rejects `<` and `>` instead of escaping at render, no 404 route. | Responsive layout for phones, self-hosted fonts, escape at render everywhere, a not-found page, Open Graph tags, a privacy note for collected social data. |

## Phase 1: make the admin real

The spreadsheet grids already produce a clean diff on SAVE CHANGES: changed
cells, added rows, removed rows, each keyed by the row id. That diff is the
contract for the write API (one request, one transaction per save), so the
pages do not change again.

1. **Write API.** Add `POST /api/admin/<table>/save` routes in `ui/api/` that
   accept a sheet diff, validate on the server, and apply it inside one
   transaction with parameterized `mysql2` statements. Targets: `Creators`,
   `CreatorAssignment`, `Teams`, `Players`, `Tournament`, `Match.scheduled_at`.
   Use the existing procedures where they exist (`sp_record_placement`,
   `sp_register_team`, `sp_record_map_score`). Return the same
   `{ ok, errors: { [id]: message }, rows }` shape the grids already handle.
   Team registration already routes through `registerTeam` / `unregisterTeam`
   in `ui/data.js`, which map onto `sp_register_team` and a delete, with the
   same guards the UI enforces (bracket capacity, and no dropping a team that
   has already played).
1b. **Player photos and team logos.** They are `data:` URLs in `localStorage`
   today, capped at 96 x 96 and 200 KB by `setPlayerAvatar` and `setTeamLogo`.
   Team logos map onto `Teams.logo_url`, which layer 19 already defines.
   Production needs an upload route
   that stores the file in object storage and writes a URL to
   `Players.photo_url` (a new column, or reuse `Teams.logo_url`'s pattern from
   layer 19). Validate the content type server side, strip EXIF, cap the
   upload, and serve from a CDN path. Nothing above `ui/data.js` changes: the
   sheet's image column already holds an opaque string.
2. **Read API for the public site.** Expose the `v_public_*` views as
   `GET /api/public/*` and make `ui/data.js` fetch them. Keep its exported
   function names so the pages do not change.
3. **Sign in.** Email and password against `Users` with argon2 or bcrypt
   hashes (replace the placeholder literal), a signed session cookie,
   `Membership.role` mapped to the app roles, a CSRF token on every write,
   rate limiting on the login route. Remove the "VIEW AS" switcher from
   production builds; keep it behind a development flag for demos.
4. **Least privilege.** Create `app_reader` and `app_writer` MySQL users with
   grants only on the views, tables and procedures the API touches. Stop
   connecting as `root`.
5. **Audit log.** One append-only table (`who`, `when`, `table`, `row id`,
   `before`, `after`) written from the save routes. Sheets users expect
   version history; this is the minimum that answers "who changed this".

## Phase 2: host it

1. **Managed MySQL 8.** The schema relies on triggers, stored procedures,
   roles and CHECK constraints, so stay on MySQL 8.0 or later (Amazon RDS,
   Aiven, DigitalOcean, Railway all offer it). Moving to Postgres would mean
   rewriting all 21 SQL files; not worth it.
2. **Migrations.** Freeze `sql/01` through `sql/21` as the baseline. Put every
   later change in a `migrations/` folder with a runner such as `dbmate`.
   Never run `run_ui_setup.sh` against a production database; it drops it.
3. **Backups and a restore drill.** Daily automated backups plus point-in-time
   recovery. Restore once into staging to prove the runbook.
4. **Container and hosting.** A `Dockerfile` on `node:22-alpine`, configuration
   from environment variables only, `/api/health` as the platform health
   check, HTTPS terminated by the platform or by Caddy, and a process manager
   that restarts on crash. Fly.io, Railway or Render fit a project this size.
5. **Server hardening.** Security headers (Content-Security-Policy, HSTS,
   X-Frame-Options, Referrer-Policy), gzip, `cache-control` on static files,
   a request body size limit, JSON request logging, graceful shutdown on
   `SIGTERM`.
6. **Scheduled collector.** Run `tools/social/collect.mjs` from the platform's
   cron or a worker process, with `SOCIAL_BUDGET_USD` set and an alert when a
   run ends `partial` or `failed`.
7. **Observability.** Error tracking (Sentry or similar), an uptime monitor on
   `/api/health`, MySQL slow query log on.
8. **CI.** A GitHub Actions workflow that starts a MySQL 8 service container,
   runs `bash sql/run_ui_setup.sh`, then `npm test`, `npm run smoke` and
   `npm run qa`, and uploads the screenshot receipts as artifacts. Block
   merges on red.
9. **Staging.** A second deployment on the fixture data for rehearsing
   changes and the first live X run.

## Phase 3: product hardening

- Responsive layout for phones and tablets (players check brackets on phones).
- Accessibility pass: keyboard reach on every admin control, visible focus,
  contrast on the muted greys, labels on inputs.
- Escape at render everywhere and drop the `<` `>` rejection in the mutators.
- A not-found route, Open Graph tags for shared event links, self-hosted fonts.
- A short privacy note covering what the social collector stores and for how
  long, and a retention job that trims `raw_payload` after the tournament.
- Generalize the xlsx importer (`tools/import_effloresce.mjs`) so a new event
  workbook loads without code changes. The grids already accept pasted blocks
  from Google Sheets, which covers day-to-day entry.

## What already helps

- The `v_public_*`, `v_my_*` and `v_admin_*` views are a written permission
  model. The API only has to enforce what they describe.
- Roles and grants in `sql/05_roles_and_grants.sql` are the least-privilege
  template for the application users.
- Procedures in `sql/07` and `sql/19` are the write operations for results and
  registrations; the API should call them rather than reimplement them.
- Every metric snapshot is append-only by trigger, so the social history
  cannot be edited by a bug in the app.
- `npm test`, `npm run smoke` and `npm run qa` give CI something real to run.

## Decisions that are yours

- **Hosting provider** and domain.
- **Sign in:** own email and password flow, or a hosted identity provider
  (Clerk, Auth0, Supabase Auth). Own flow is less to pay for; hosted is less
  to secure.
- **Who edits what:** `Membership.role` values beyond `admin` are free text
  today. Decide the roles (admin, staff, caster, sponsor viewer) before the
  API enforces them.
- **Social data retention** period, which drives the privacy note.

## Definition of done

- A public URL over HTTPS serves the audience pages from MySQL.
- Signing in is required for every admin page and every write route, and a
  signed-out request to them is refused by the server, not the browser.
- Saving in any admin grid changes MySQL, and a second browser sees it.
- The database is managed, backed up, restorable, and reached by a
  least-privilege account.
- CI runs the unit, smoke and browser QA suites on every push, green.
- The collector runs on a schedule with a budget cap, and the first live X
  run has been reviewed in dry-run form.
