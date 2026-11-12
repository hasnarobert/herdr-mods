// Finds PRs from live agents and keeps their data fresh. It only reads. Everything it touches
// is passed in, so the loop runs against fakes in tests and has no timers of its own.
import { parsePrUrl } from './gh.js';
import { prState } from './status.js';
import { sanitize } from './text.js';
import { flowActive } from './flow.js';

const DISCOVER_WORKING_MS = 30_000;
const DISCOVER_IDLE_MS = 120_000;
const REMOTE_TTL_MS = 60_000;
const SETTLED_FACTOR = 4;
const MERGED_KEEP_MS = 24 * 3_600_000;
const CONCURRENCY = 4;
const FLOW_POLL_MS = 15_000;
const MINE_MS = 5 * 60_000;

function clean(pr) {
  return { ...pr, title: sanitize(pr.title), body: sanitize(pr.body) };
}

export function createTracker({ gh, remoteOf, store, settings, now = Date.now }) {
  const tracked = store.load();
  const live = new Map(); // url -> { pr, threads, issues, fetchedAt, error }
  const flows = new Map(); // url -> { runs, jobs: { runId: { jobs, final } }, checkedAt }
  const discovered = new Map(); // repo:branch -> at
  const previous = new Map(); // address -> status
  const remotes = new Map(); // on:cwd -> { at, repo }
  let agents = [];
  let lastError = '';
  let mineAt = -Infinity;
  const repoChecked = new Map(); // repo -> at: when your open PRs there were last listed (local change)

  // Local change: another copy of the mod may have found or dropped PRs since (main.js keeps the
  // list in shared state), so each round starts from the saved list when the store offers one.
  function reload() {
    const fresh = store.fresh?.();
    if (!fresh) return;
    for (const url of Object.keys(tracked)) if (!(url in fresh)) delete tracked[url];
    Object.assign(tracked, fresh);
  }

  async function repoOf(agent) {
    const key = `${agent.on ?? ''}:${agent.cwd}`;
    const hit = remotes.get(key);
    if (hit && now() - hit.at < REMOTE_TTL_MS) return hit.repo;
    const repo = await remoteOf(agent.cwd, agent.on).catch(() => null);
    remotes.set(key, { at: now(), repo });
    return repo;
  }

  function track(url, branch) {
    const parsed = parsePrUrl(url);
    if (!parsed) return null;
    const entry = (tracked[parsed.url] ??= { url: parsed.url, repo: parsed.repo, number: parsed.number, branch: '', headSha: '', headSeenAt: now() });
    if (branch) entry.branch = branch;
    return entry;
  }

  // A working agent may open a PR at any moment; an idle one rarely does.
  async function discover(agent) {
    const { repo, branch } = agent;
    if (Object.values(tracked).some((t) => t.repo === repo && t.branch === branch)) return;
    const key = `${repo}:${branch}`;
    const wait = agent.status === 'working' ? DISCOVER_WORKING_MS : DISCOVER_IDLE_MS;
    if (now() - (discovered.get(key) ?? -Infinity) < wait) return;
    discovered.set(key, now());
    const url = await gh.discover(repo, branch).catch((error) => { lastError = error.message; return null; });
    if (!url) return;
    const entry = track(url, branch);
    store.save(tracked);
    await refresh(entry.url);
  }

  // With `mine`, every open PR you authored is listed too, agent or not. One search every few minutes;
  // once listed, a PR refreshes like any other and leaves when it closes or 24 hours after a merge.
  async function discoverMine() {
    if (!settings.mine || now() - mineAt < MINE_MS) return;
    mineAt = now();
    const urls = await gh.mine().catch((error) => { lastError = error.message; return []; });
    let added = false;
    for (const url of urls) {
      const parsed = parsePrUrl(url);
      if (parsed && !tracked[parsed.url]) { track(url); added = true; }
    }
    if (added) store.save(tracked);
  }

  // Local change: your open PRs in a repo an agent is in, whatever branch they're on. An agent may
  // open one from a new branch and go back to `develop`, so its own branch isn't enough.
  async function discoverRepo(repo, working) {
    if (!gh.mineIn) return;
    const wait = working ? DISCOVER_WORKING_MS : DISCOVER_IDLE_MS;
    if (now() - (repoChecked.get(repo) ?? -Infinity) < wait) return;
    repoChecked.set(repo, now());
    const found = await gh.mineIn(repo).catch((error) => { lastError = error.message; return null; });
    let added = false;
    for (const p of found ?? []) {
      const parsed = parsePrUrl(p.url);
      if (parsed && !tracked[parsed.url]) { track(p.url, p.headRefName); added = true; }
    }
    if (added) store.save(tracked);
  }

  // Local change, for Refresh: look for new PRs now and reload every listed one.
  function force() {
    discovered.clear(); repoChecked.clear(); mineAt = -Infinity;
    for (const data of live.values()) data.fetchedAt = -Infinity;
    for (const flow of flows.values()) flow.checkedAt = -Infinity;
  }

  async function refresh(url) {
    const entry = tracked[url];
    if (!entry) return;
    try {
      const [pr, extra] = await Promise.all([gh.fetchPr(url), gh.fetchThreads(url)]);
      if (pr.headRefOid !== entry.headSha) {
        entry.headSha = pr.headRefOid;
        // A PR first seen long after its last commit should not wait for CI to appear.
        const committed = extra.headCommittedAt ? Date.parse(extra.headCommittedAt) : now();
        entry.headSeenAt = Math.min(committed, now());
      }
      entry.branch ||= pr.headRefName;
      const issues = (extra.issues ?? []).map((i) => ({ ...i, title: sanitize(i.title) }));
      // Local change: GitHub's Update branch condition rides on the PR (gh.js fetchThreads).
      live.set(url, { pr: { ...clean(pr), viewerCanUpdateBranch: extra.canUpdateBranch ?? null, viewerCanMergeAsAdmin: extra.canMergeAsAdmin ?? null }, threads: extra.threads, issues, reviewMeta: extra.reviewMeta ?? null, repoMeta: extra.repoMeta ?? null, fetchedAt: now() });
      lastError = '';
      if (pr.state === 'MERGED') await refreshFlow(url);
      prune();
    } catch (error) {
      lastError = error.message;
      live.set(url, { ...live.get(url), error: error.message, fetchedAt: now() });
    }
    store.save(tracked);
  }

  // After a merge only Actions changes, so this is all a merged PR costs. Jobs are fetched for
  // unfinished runs; a finished run's jobs are fetched once, when someone opens it.
  async function refreshFlow(url) {
    const entry = tracked[url];
    const sha = live.get(url)?.pr?.mergeCommit?.oid;
    if (!entry || !sha) return;
    const old = flows.get(url) ?? { runs: [], jobs: {} };
    const runs = await gh.fetchRuns(entry.repo, sha).catch(() => old.runs);
    const jobs = { ...old.jobs };
    await Promise.all(runs.filter((r) => r.status !== 'completed' || (old.runs.some((o) => o.id === r.id && o.status !== 'completed') && !jobs[r.id]?.final)).map(async (r) => {
      const list = await gh.fetchJobs(entry.repo, r.id).catch(() => null);
      if (list) jobs[r.id] = { jobs: list, final: r.status === 'completed' };
    }));
    flows.set(url, { runs, jobs, checkedAt: now() });
  }

  const flowBusy = (url) => {
    const pr = live.get(url)?.pr;
    return pr?.state === 'MERGED' && Boolean(pr.mergeCommit?.oid) && flowActive(flows.get(url)?.runs, pr.mergedAt, now());
  };

  async function loadJobs(url, runId) {
    const entry = tracked[url], flow = flows.get(url);
    if (!entry || !flow || flow.jobs[runId]?.final) return;
    const run = flow.runs.find((r) => r.id === runId);
    const list = await gh.fetchJobs(entry.repo, runId).catch(() => null);
    if (list) flow.jobs[runId] = { jobs: list, final: run?.status === 'completed' };
  }

  function prune() {
    for (const entry of Object.values(tracked)) {
      const pr = live.get(entry.url)?.pr;
      if (!pr) continue;
      const mergedAt = pr.mergedAt ? Date.parse(pr.mergedAt) : 0;
      if (pr.state === 'CLOSED' || (pr.state === 'MERGED' && now() - mergedAt > MERGED_KEEP_MS && !flowBusy(entry.url))) {
        delete tracked[entry.url];
        live.delete(entry.url);
        flows.delete(entry.url);
      }
    }
  }

  const agentFor = (entry) => {
    const mine = agents.filter((a) => a.repo === entry.repo && a.branch === entry.branch);
    return mine.find((a) => a.status === 'working') ?? mine[0] ?? null;
  };

  async function inBatches(items, fn) {
    for (let i = 0; i < items.length; i += CONCURRENCY) await Promise.all(items.slice(i, i + CONCURRENCY).map(fn));
  }

  // One round: `list` is what the app says about its agents right now. `also`: more repos to look
  // for your open PRs in (local change: the focused terminal's, which the panel lists).
  async function tick(list, also = []) {
    reload();
    const withRepo = await Promise.all(list.filter((a) => a.cwd).map(async (a) => ({ ...a, repo: await repoOf(a) })));
    agents = withRepo;
    // An agent that just finished has probably pushed or opened a PR, so look now.
    const finished = agents.filter((a) => previous.get(a.address) === 'working' && a.status !== 'working');
    for (const a of finished) if (a.repo && a.branch) discovered.delete(`${a.repo}:${a.branch}`);
    for (const a of finished) if (a.repo) repoChecked.delete(a.repo);
    for (const a of agents) previous.set(a.address, a.status);
    const seen = new Set();
    const unique = agents.filter((a) => {
      const key = `${a.repo}:${a.branch}`;
      if (!a.repo || !a.branch || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    await inBatches(unique, discover);
    const repos = new Map(); // repo -> whether an agent there is working
    for (const a of agents) if (a.repo) repos.set(a.repo, repos.get(a.repo) || a.status === 'working');
    for (const repo of also) if (repo && !repos.has(repo)) repos.set(repo, false);
    await inBatches([...repos], ([repo, working]) => discoverRepo(repo, working));
    await discoverMine();
    const fresh = new Set(finished.flatMap((a) => Object.values(tracked).filter((t) => t.repo === a.repo && t.branch === a.branch).map((t) => t.url)));
    const due = Object.values(tracked).filter((entry) => {
      const data = live.get(entry.url);
      if (!data) return true;
      if (['MERGED', 'CLOSED'].includes(data.pr?.state)) return false;
      if (fresh.has(entry.url)) return true;
      return now() - data.fetchedAt >= settings.pollMs * (agentFor(entry) ? 1 : SETTLED_FACTOR);
    });
    await inBatches(due, (e) => refresh(e.url));
    const flowing = Object.values(tracked).filter((e) => !due.includes(e) && flowBusy(e.url) && now() - (flows.get(e.url)?.checkedAt ?? -Infinity) >= FLOW_POLL_MS);
    await inBatches(flowing, (e) => refreshFlow(e.url));
    prune();
  }

  // Open PRs by latest activity, then merged ones.
  function cards() {
    const out = [];
    for (const entry of Object.values(tracked)) {
      const data = live.get(entry.url);
      const agent = agentFor(entry);
      // Local change: the branch it was found on, so the panel can open at a branch's PR before its data loads.
      const base = { key: entry.url, url: entry.url, repo: entry.repo, number: entry.number, branch: entry.branch, agent };
      if (!data?.pr) {
        out.push({ ...base, loading: true, error: data?.error });
        continue;
      }
      const status = prState(data.pr, { now: now(), headSeenAt: entry.headSeenAt, threads: data.threads }, settings);
      const flow = data.pr.state === 'MERGED' && data.pr.mergeCommit?.oid ? { ...(flows.get(entry.url) ?? { runs: [], jobs: {} }), active: flowBusy(entry.url) } : null;
      out.push({ ...base, pr: data.pr, threads: data.threads, issues: data.issues ?? [], reviewMeta: data.reviewMeta ?? null, repoMeta: data.repoMeta ?? null, status, flow });
    }
    const rank = (c) => (c.pr?.state === 'MERGED' && !c.flow?.active ? 1 : 0);
    const time = (c) => Date.parse(c.pr?.updatedAt ?? 0) || 0;
    return out.sort((a, b) => rank(a) - rank(b) || time(b) - time(a));
  }

  return {
    tick,
    refresh,
    loadJobs,
    refreshAll: () => inBatches(Object.values(tracked), (e) => refresh(e.url)),
    track,
    cards,
    lastError: () => lastError,
    force,
    repos: () => [...new Set(agents.map((a) => a.repo).filter(Boolean))],
  };
}
