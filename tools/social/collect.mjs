// CLI social collector for Star Tournaments.
// Run: node tools/social/collect.mjs --provider fixture --tournament "MTB VAL Draft: Effloresce" --job all
import { fileURLToPath } from 'node:url';
import { createPool, loadTournamentContext, beginRun, finishRun, updateAccountIdentity, ensureExternalAccount, upsertPost, insertPostSnapshot, insertAccountSnapshot, postsDueForResnapshot, knownOrgPosts, postHighWaterMarks, mentionHighWaterMark } from './lib/db.mjs';
import { defaultBudgetUsd, defaultProvider } from './lib/env.mjs';
import { chunk, classify, estimateCost, normalizeHandle, sinceFor, toAccountSnapshotRow, toPostSnapshotRow, toSocialPostRow, truncateToMinute } from './lib/ingest.mjs';
import { createFixtureProvider } from './lib/provider-fixture.mjs';
import { createXProvider } from './lib/provider-x.mjs';

export const JOBS = ['accounts', 'org_posts', 'participant_posts', 'mentions', 'conversation', 'resnapshot'];

export async function runCollectJob({ pool, tournament, job, providerName = defaultProvider(), asOf = new Date(), budget = defaultBudgetUsd(), dryRun = false, quiet = false }) {
  const capturedAt = truncateToMinute(asOf);
  const ctx = await loadTournamentContext(pool, tournament);
  const provider = createProvider(providerName, { asOf: capturedAt, dryRun, ownedAccountIds: ctx.orgAccountIds });
  const state = { postsNew: 0, postsUpdated: 0, snapshotsWritten: 0, status: 'ok', errorText: null };
  let runId = null;

  try {
    if (!dryRun) runId = await beginRun(pool, { provider: provider.name, job, tournamentId: ctx.tournamentId });
    await runJob(job, { pool, ctx, provider, capturedAt, budget, dryRun, runId, state });
  } catch (err) {
    state.status = err?.partial ? 'partial' : 'failed';
    state.errorText = errorText(err);
    if (runId) await finishRun(pool, runId, finishPayload(provider, state));
    if (!quiet) printSummary(job, state, provider);
    if (err?.partial) return { job, ...state, usage: { ...provider.usage }, estCost: estimateCost(provider.usage), plan: provider.plan() };
    throw err;
  }

  if (runId) await finishRun(pool, runId, finishPayload(provider, state));
  if (!quiet) printSummary(job, state, provider);
  return { job, ...state, usage: { ...provider.usage }, estCost: estimateCost(provider.usage), plan: provider.plan() };
}

export async function runJobs(options) {
  const jobs = options.job === 'all' ? JOBS : [options.job];
  const results = [];
  for (const job of jobs) {
    results.push(await runCollectJob({ ...options, job }));
  }
  return results;
}

async function runJob(job, args) {
  if (job === 'accounts') return collectAccounts(args);
  if (job === 'org_posts') return collectTimelines(args, args.ctx.orgAccounts, 'org_posts');
  if (job === 'participant_posts') return collectTimelines(args, args.ctx.participantAccounts, 'participant_posts');
  if (job === 'mentions') return collectMentions(args);
  if (job === 'conversation') return collectConversation(args);
  if (job === 'resnapshot') return collectResnapshot(args);
  throw new Error(`unknown job: ${job}`);
}

async function collectAccounts({ pool, ctx, provider, capturedAt, budget, dryRun, runId, state }) {
  const accounts = [...ctx.orgAccounts, ...ctx.participantAccounts];
  const byHandle = new Map(accounts.map((a) => [normalizeHandle(a.handle), a]));
  for (const group of chunk(accounts.map((a) => a.handle), 100)) {
    checkBudget(provider, budget, { userReads: group.length });
    const { data = [] } = await provider.resolveUsers(group);
    for (const user of data) {
      const account = byHandle.get(normalizeHandle(user.username));
      if (!account) continue;
      account.platform_user_id = String(user.id);
      if (account.owner_type === 'org') ctx.orgAccountIds.add(String(user.id));
      if (account.owner_type === 'player') ctx.participantAccountIds.add(String(user.id));
      if (!dryRun) {
        await updateAccountIdentity(pool, account.social_account_id, { platform_user_id: user.id, display_name: user.name });
        const written = await insertAccountSnapshot(pool, toAccountSnapshotRow(user, { socialAccountId: account.social_account_id, capturedAt, collectorRunId: runId }));
        if (written) state.snapshotsWritten += 1;
      } else {
        state.snapshotsWritten += 1;
      }
    }
  }
}

async function collectTimelines({ pool, ctx, provider, capturedAt, budget, dryRun, runId, state }, accounts, mode) {
  await resolveMissingAccountIds({ pool, ctx, provider, capturedAt, budget, dryRun, runId, state }, accounts);
  const marks = await postHighWaterMarks(pool, ctx.tournamentId);
  const endTime = minDate(capturedAt, ctx.trackUntil);
  for (const account of accounts) {
    const userId = account.platform_user_id ?? (dryRun ? account.handle : null);
    if (!userId) continue;
    const startTime = sinceFor({ trackFrom: ctx.trackFrom, highWater: marks.get(account.social_account_id) });
    if (startTime > endTime) continue;
    checkBudget(provider, budget, { postReads: mode === 'org_posts' ? 24 : 8 });
    for await (const page of provider.userTimeline(userId, { startTime, endTime })) {
      await processTweetPage(page, { pool, ctx, provider, capturedAt, dryRun, runId, state, knownAccount: account });
    }
  }
}

async function collectMentions({ pool, ctx, provider, capturedAt, budget, dryRun, runId, state }) {
  await resolveMissingAccountIds({ pool, ctx, provider, capturedAt, budget, dryRun, runId, state }, ctx.orgAccounts);
  const highWater = await mentionHighWaterMark(pool, ctx.tournamentId);
  const startTime = sinceFor({ trackFrom: ctx.trackFrom, highWater });
  const endTime = minDate(capturedAt, ctx.trackUntil);
  if (startTime > endTime) return;
  for (const account of ctx.orgAccounts) {
    const userId = account.platform_user_id ?? (dryRun ? account.handle : null);
    if (!userId) continue;
    checkBudget(provider, budget, { postReads: 20 });
    for await (const page of provider.mentions(userId, { startTime, endTime })) {
      await processTweetPage(page, { pool, ctx, provider, capturedAt, dryRun, runId, state });
    }
  }
}

async function collectConversation({ pool, ctx, provider, capturedAt, budget, dryRun, runId, state }) {
  const known = await knownOrgPosts(pool, ctx);
  ctx.orgPostIds = known.postIds;
  ctx.orgConversationIds = known.conversationIds;
  const recentCutoff = new Date(capturedAt.valueOf() - 72 * 3600000);
  const endTime = minDate(capturedAt, ctx.trackUntil);
  for (const post of known.posts.filter((p) => p.posted_at >= recentCutoff && p.posted_at <= endTime)) {
    const postId = post.platform_post_id;
    checkBudget(provider, budget, { postReads: 10 });
    for await (const page of provider.quoteTweets(postId)) {
      await processTweetPage(page, { pool, ctx, provider, capturedAt, dryRun, runId, state });
    }
    checkBudget(provider, budget, { postReads: 10 });
    const startTime = maxDate(ctx.trackFrom, post.posted_at);
    if (startTime > endTime) continue;
    for await (const page of provider.searchRecent(`conversation_id:${postId}`, { startTime, endTime })) {
      await processTweetPage(page, { pool, ctx, provider, capturedAt, dryRun, runId, state });
    }
  }
}

async function collectResnapshot({ pool, ctx, provider, capturedAt, budget, dryRun, runId, state }) {
  const due = await postsDueForResnapshot(pool, ctx, capturedAt);
  const orgSocialAccountIds = new Set(ctx.orgAccounts.map((a) => a.social_account_id));
  await lookupAndSnapshot(due.filter((p) => orgSocialAccountIds.has(p.social_account_id)), { pool, ctx, provider, capturedAt, budget, dryRun, runId, state, owned: true });
  await lookupAndSnapshot(due.filter((p) => !orgSocialAccountIds.has(p.social_account_id)), { pool, ctx, provider, capturedAt, budget, dryRun, runId, state, owned: false });
}

async function lookupAndSnapshot(posts, { pool, ctx, provider, capturedAt, budget, dryRun, runId, state, owned }) {
  for (const group of chunk(posts, 100)) {
    checkBudget(provider, budget, owned ? { ownedReads: group.length } : { postReads: group.length });
    const { data = [] } = await provider.lookupTweets(group.map((p) => p.platform_post_id), { owned });
    const byId = new Map(group.map((p) => [String(p.platform_post_id), p]));
    for (const tweet of data) {
      const post = byId.get(String(tweet.id));
      if (!post) continue;
      if (!dryRun) {
        const written = await insertPostSnapshot(pool, toPostSnapshotRow(tweet, { socialPostId: post.social_post_id, capturedAt, source: snapshotSource(provider, tweet, ctx), collectorRunId: runId }));
        if (written) state.snapshotsWritten += 1;
      } else {
        state.snapshotsWritten += 1;
      }
    }
  }
}

async function resolveMissingAccountIds({ pool, ctx, provider, capturedAt, budget, dryRun, runId, state }, accounts) {
  if (dryRun) return;
  const missing = accounts.filter((a) => !a.platform_user_id);
  if (!missing.length) return;
  const byHandle = new Map(missing.map((a) => [normalizeHandle(a.handle), a]));
  for (const group of chunk(missing.map((a) => a.handle), 100)) {
    checkBudget(provider, budget, { userReads: group.length });
    const { data = [] } = await provider.resolveUsers(group);
    for (const user of data) {
      const account = byHandle.get(normalizeHandle(user.username));
      if (!account) continue;
      account.platform_user_id = String(user.id);
      if (account.owner_type === 'org') ctx.orgAccountIds.add(String(user.id));
      if (account.owner_type === 'player') ctx.participantAccountIds.add(String(user.id));
      await updateAccountIdentity(pool, account.social_account_id, { platform_user_id: user.id, display_name: user.name });
      const written = await insertAccountSnapshot(pool, toAccountSnapshotRow(user, { socialAccountId: account.social_account_id, capturedAt, collectorRunId: runId }));
      if (written) state.snapshotsWritten += 1;
    }
  }
}

async function processTweetPage(page, { pool, ctx, provider, capturedAt, dryRun, runId, state, knownAccount = null }) {
  const users = new Map((page.includes?.users ?? []).map((u) => [String(u.id), u]));
  const knownByPlatformId = new Map(ctx.allKnownAccounts.map((a) => [String(a.platform_user_id), a]).filter(([id]) => id && id !== 'null' && id !== 'undefined'));
  for (const tweet of page.data ?? []) {
    const user = users.get(String(tweet.author_id));
    if (user) tweet.author_username = user.username;
    let account = knownAccount && String(knownAccount.platform_user_id ?? knownAccount.handle) === String(tweet.author_id) ? knownAccount : knownByPlatformId.get(String(tweet.author_id));
    if (!account && user && !dryRun) {
      const socialAccountId = await ensureExternalAccount(pool, user);
      account = { social_account_id: socialAccountId, handle: normalizeHandle(user.username), platform_user_id: String(user.id), owner_type: 'external' };
      ctx.allKnownAccounts.push(account);
    }
    if (!account && dryRun) {
      account = { social_account_id: 0, handle: normalizeHandle(user?.username ?? tweet.author_username ?? 'unknown'), platform_user_id: String(tweet.author_id), owner_type: 'external' };
    }
    if (!account) continue;

    const classification = classify(tweet, ctx);
    const row = toSocialPostRow(tweet, account.social_account_id, classification, ctx.orgHandles);
    if (!dryRun) {
      const result = await upsertPost(pool, row);
      if (result.inserted) state.postsNew += 1;
      else state.postsUpdated += 1;
      if (result.inserted) {
        const written = await insertPostSnapshot(pool, toPostSnapshotRow(tweet, { socialPostId: result.socialPostId, capturedAt, source: snapshotSource(provider, tweet, ctx), collectorRunId: runId }));
        if (written) state.snapshotsWritten += 1;
      }
    } else {
      state.postsNew += 1;
      state.snapshotsWritten += 1;
    }
  }
}

function createProvider(providerName, options) {
  if (providerName === 'fixture') return createFixtureProvider(options);
  if (providerName === 'x') return createXProvider(options);
  if (providerName === 'x_api') return createXProvider(options);
  throw new Error(`unknown provider: ${providerName}`);
}

function checkBudget(provider, budget, estimatedUsage) {
  const current = estimateCost(provider.usage);
  const next = estimateCost({
    postReads: estimatedUsage.postReads ?? 0,
    userReads: estimatedUsage.userReads ?? 0,
    ownedReads: estimatedUsage.ownedReads ?? 0,
  });
  if (current + next > budget) {
    const err = new Error(`budget reached at $${current.toFixed(4)}`);
    err.partial = true;
    throw err;
  }
}

function snapshotSource(provider, tweet, ctx) {
  if (provider.name === 'fixture') return 'fixture';
  if (provider.ownerMode && ctx.orgAccountIds.has(String(tweet.author_id))) return 'owner';
  return 'public';
}

function finishPayload(provider, state) {
  return {
    status: state.status,
    usage: provider.usage,
    estCost: estimateCost(provider.usage),
    postsUpserted: state.postsNew + state.postsUpdated,
    snapshotsWritten: state.snapshotsWritten,
    errorText: state.errorText,
  };
}

function printSummary(job, state, provider) {
  const reads = `requests=${provider.usage.requests} postReads=${provider.usage.postReads} userReads=${provider.usage.userReads} ownedReads=${provider.usage.ownedReads}`;
  console.log(`${job}: ${state.status} posts=${state.postsNew + state.postsUpdated} (${state.postsNew} new/${state.postsUpdated} updated) snapshots=${state.snapshotsWritten} ${reads} estCost=$${estimateCost(provider.usage).toFixed(4)}`);
}

function minDate(a, b) {
  return new Date(Math.min(new Date(a).valueOf(), new Date(b).valueOf()));
}

function maxDate(a, b) {
  return new Date(Math.max(new Date(a).valueOf(), new Date(b).valueOf()));
}

function errorText(err) {
  const stack = err?.stack ? `\n${String(err.stack).slice(0, 500)}` : '';
  return `${err?.message ?? err}${stack}`;
}

function parseArgs(argv) {
  const opts = {
    job: 'all',
    providerName: defaultProvider(),
    asOf: new Date(),
    budget: defaultBudgetUsd(),
    dryRun: false,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--tournament') opts.tournament = argv[++i];
    else if (arg === '--job') opts.job = argv[++i];
    else if (arg === '--provider') opts.providerName = argv[++i];
    else if (arg === '--as-of') opts.asOf = new Date(argv[++i]);
    else if (arg === '--budget') opts.budget = Number(argv[++i]);
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--quiet') opts.quiet = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!opts.tournament) throw new Error('--tournament is required');
  if (![...JOBS, 'all'].includes(opts.job)) throw new Error(`--job must be one of all, ${JOBS.join(', ')}`);
  if (Number.isNaN(opts.asOf.valueOf())) throw new Error('--as-of must be an ISO datetime');
  return opts;
}

function printPlan(results) {
  const plan = results.flatMap((r) => r.plan.map((p) => ({ job: r.job, ...p })));
  if (!plan.length) return;
  console.log('dry-run plan:');
  console.log('job\tendpoint\testimatedReads\testimatedCost\tparams');
  for (const row of plan) {
    const estimatedCost = estimateCost({ postReads: row.endpoint === '/users/by' ? 0 : row.estimatedReads, userReads: row.endpoint === '/users/by' ? row.estimatedReads : 0 });
    console.log(`${row.job}\t${row.endpoint}\t${row.estimatedReads}\t$${estimatedCost.toFixed(4)}\t${JSON.stringify(row.params)}`);
  }
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const pool = createPool();
  try {
    const results = await runJobs({ pool, ...opts });
    if (opts.dryRun && (opts.providerName === 'x' || opts.providerName === 'x_api')) printPlan(results);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err?.message ?? err);
    process.exitCode = 1;
  });
}
