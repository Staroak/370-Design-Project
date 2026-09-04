// Cadence scheduler for the social collector.
// Run once with: node tools/social/schedule.mjs --once --as-of 2026-09-01T12:00:00Z
import { fileURLToPath } from 'node:url';
import { activeTournamentSocialConfigs, createPool, latestRunFinishedAt, mysqlDateToUtc } from './lib/db.mjs';
import { defaultBudgetUsd, defaultProvider } from './lib/env.mjs';
import { JOBS, runCollectJob } from './collect.mjs';

export async function runDueJobs({ asOf = new Date(), provider = defaultProvider(), budget = defaultBudgetUsd(), quiet = false } = {}) {
  const pool = createPool();
  const results = [];
  try {
    const configs = await activeTournamentSocialConfigs(pool);
    for (const config of configs) {
      const trackFrom = mysqlDateToUtc(config.track_from);
      const trackUntil = mysqlDateToUtc(config.track_until);
      const starts = new Date(trackFrom.valueOf() - 86400000);
      const ends = new Date(trackUntil.valueOf() + config.resnapshot_days * 86400000);
      if (asOf < starts || asOf > ends) continue;
      for (const job of JOBS) {
        if (await isDue(pool, { tournamentId: config.tournament_id, job, asOf, trackUntil })) {
          results.push(await runCollectJob({ pool, tournament: String(config.tournament_id), job, providerName: provider, asOf, budget, quiet }));
        }
      }
    }
  } finally {
    await pool.end();
  }
  return results;
}

export function startScheduler({ intervalMs = 15 * 60 * 1000, provider = defaultProvider(), budget = defaultBudgetUsd() } = {}) {
  let running = false;
  const startedAt = new Date();
  let lastTickAt = null;
  const tick = async () => {
    if (running) return;
    running = true;
    lastTickAt = new Date();
    try {
      await runDueJobs({ provider, budget });
    } catch (err) {
      console.error(err?.message ?? err);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  tick();
  return {
    stop() {
      clearInterval(timer);
    },
    intervalMs,
    startedAt,
    nextRunAt() {
      return new Date((lastTickAt ?? startedAt).valueOf() + intervalMs);
    },
    lastRunAt() {
      return lastTickAt;
    },
  };
}

async function isDue(pool, { tournamentId, job, asOf, trackUntil }) {
  const last = await latestRunFinishedAt(pool, { tournamentId, job });
  if (!last) return true;
  const lastAt = mysqlDateToUtc(last);
  const age = asOf - lastAt;
  if (job === 'accounts') return age >= 24 * 3600000;
  if (job === 'resnapshot') return age >= 3600000;
  const cadence = asOf <= trackUntil ? 3600000 : 24 * 3600000;
  return age >= cadence;
}

function parseArgs(argv) {
  const opts = { once: false, asOf: new Date(), provider: defaultProvider(), budget: defaultBudgetUsd() };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--once') opts.once = true;
    else if (arg === '--as-of') opts.asOf = new Date(argv[++i]);
    else if (arg === '--provider') opts.provider = argv[++i];
    else if (arg === '--budget') opts.budget = Number(argv[++i]);
    else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.once) {
    runDueJobs(opts).catch((err) => {
      console.error(err?.message ?? err);
      process.exitCode = 1;
    });
  } else {
    const scheduler = startScheduler(opts);
    process.once('SIGINT', () => {
      scheduler.stop();
      process.exit(0);
    });
  }
}
