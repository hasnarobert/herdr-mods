// The Runs tab's filters (a local addition to ci-dash): which runs to ask GitHub for, and
// which of those to show. Plain functions with no herdr or gpui, so they can be tested
// with node.
//
// A filter is { branches: [name], workflows: [{ id, name }], statuses: [id], triggers: [id],
// actors: [login], hideBots, follow }. Within one filter any choice matches (OR); across
// filters each must match (AND); nothing chosen means everything. `follow` replaces the
// branches with the branch of the focused terminal.

export const EMPTY = Object.freeze({ branches: [], workflows: [], statuses: [], triggers: [], actors: [], hideBots: false, follow: false });

/** Statuses as the person thinks of them. `api`: GitHub's own value, when one covers the group. */
export const STATUSES = [
  { id: "running", label: "Running", api: "in_progress" },
  { id: "queued", label: "Queued / waiting" },
  { id: "failed", label: "Failed" },
  { id: "approval", label: "Needs approval", api: "action_required" },
  { id: "passed", label: "Passed", api: "success" },
  { id: "cancelled", label: "Cancelled", api: "cancelled" },
  { id: "skipped", label: "Skipped" },
];

export function statusOf(run) {
  const s = run?.status, c = run?.conclusion;
  if (s === "in_progress") return "running";
  if (s && s !== "completed") return "queued"; // queued, waiting, pending, requested
  if (c === "failure" || c === "timed_out" || c === "startup_failure") return "failed";
  if (c === "action_required") return "approval";
  if (c === "success") return "passed";
  if (c === "cancelled") return "cancelled";
  return "skipped"; // skipped, neutral, stale, or none
}

export const TRIGGERS = [
  { id: "push", label: "Push" },
  { id: "pull_request", label: "Pull request" },
  { id: "workflow_dispatch", label: "Manual" },
  { id: "schedule", label: "Schedule" },
  { id: "other", label: "Other (Copilot, dynamic, …)" },
];
const NAMED_TRIGGERS = new Set(TRIGGERS.map((x) => x.id).filter((id) => id !== "other"));
export const triggerOf = (run) => (NAMED_TRIGGERS.has(run?.event) ? run.event : "other");

/** GitHub marks bot accounts with type "Bot" (Copilot, dependabot[bot], github-actions[bot]). */
export const isBot = (actor) => actor?.type === "Bot" || /\[bot\]$/i.test(String(actor?.login ?? ""));

/** A saved filter read back, with anything malformed dropped. */
export function normalize(saved) {
  const s = saved && typeof saved === "object" ? saved : {};
  const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x) : []);
  const known = (v, list) => strings(v).filter((x) => list.some((o) => o.id === x));
  const workflows = Array.isArray(s.workflows)
    ? s.workflows.filter((w) => w && Number.isFinite(Number(w.id))).map((w) => ({ id: Number(w.id), name: String(w.name ?? w.id) }))
    : [];
  return {
    branches: strings(s.branches), workflows,
    statuses: known(s.statuses, STATUSES), triggers: known(s.triggers, TRIGGERS), actors: strings(s.actors),
    hideBots: s.hideBots === true, follow: s.follow === true,
  };
}

/** The branches the filter asks for: the focused terminal's when following, else the chosen ones. */
export const branchesOf = (f, current) => (f.follow ? (current ? [current] : []) : f.branches);

export const isActive = (f) => f.follow || f.hideBots || [f.branches, f.workflows, f.statuses, f.triggers, f.actors].some((l) => l.length > 0);

/** Whether a run passes every filter and the search text `q` (lower case). */
export function matches(run, f, branches, q = "") {
  if (branches.length && !branches.includes(run.head_branch)) return false;
  if (f.workflows.length && !f.workflows.some((w) => w.id === run.workflow_id)) return false;
  if (f.statuses.length && !f.statuses.includes(statusOf(run))) return false;
  if (f.triggers.length && !f.triggers.includes(triggerOf(run))) return false;
  if (f.actors.length && !f.actors.includes(run.actor?.login)) return false;
  if (f.hideBots && isBot(run.actor)) return false;
  if (q) {
    const hay = [run.display_title, run.name, run.head_branch, run.actor?.login, run.event, `#${run.run_number}`, String(run.head_sha ?? "").slice(0, 7)];
    if (!hay.filter(Boolean).join(" ").toLowerCase().includes(q)) return false;
  }
  return true;
}

/** How many runs each choice of one filter would show, with the other filters as they are. */
export function counts(runs, f, branches, q, key, valueOf) {
  const others = { ...f, [key]: key === "hideBots" ? false : [] };
  const out = new Map();
  for (const run of runs) {
    if (!matches(run, others, key === "branches" ? [] : branches, q)) continue;
    const v = valueOf(run);
    out.set(v, (out.get(v) ?? 0) + 1);
  }
  return out;
}

export const MAX_REQUESTS = 6;

/**
 * The GitHub requests that fetch a filter's runs: { requests: [path with query], local }.
 * GitHub filters by one branch, one event, one actor and one status per request, and by
 * workflow through its own endpoint; so each branch × workflow pair is one request (more
 * than MAX_REQUESTS: the latest runs, filtered here, `local` true). Event, actor and
 * status are asked for when exactly one is chosen; everything is also checked here.
 */
export function plan(repoPath, f, branches) {
  const common = new URLSearchParams();
  if (f.triggers.length === 1 && f.triggers[0] !== "other") common.set("event", f.triggers[0]);
  if (f.actors.length === 1) common.set("actor", f.actors[0]);
  const api = f.statuses.length === 1 ? STATUSES.find((s) => s.id === f.statuses[0])?.api : null;
  if (api) common.set("status", api);
  const bs = branches.length ? branches : [null];
  const ws = f.workflows.length ? f.workflows : [null];
  const pairs = bs.flatMap((b) => ws.map((w) => [b, w]));
  const at = ([b, w], perPage) => {
    const q = new URLSearchParams(common);
    if (b) q.set("branch", b);
    q.set("per_page", String(perPage));
    return `${repoPath}${w ? `/actions/workflows/${w.id}/runs` : "/actions/runs"}?${q}`;
  };
  if (pairs.length > MAX_REQUESTS) return { requests: [at([null, null], 100)], local: true };
  const narrowed = branches.length > 0 || f.workflows.length > 0;
  const perPage = !narrowed ? 100 : pairs.length <= 2 ? 50 : 30;
  return { requests: pairs.map((p) => at(p, perPage)), local: false };
}

/** The runs of several requests as one list: each once, newest first, at most `limit`. */
export function merge(lists, limit = 100) {
  const seen = new Map();
  for (const list of lists) for (const run of list ?? []) if (run && !seen.has(run.id)) seen.set(run.id, run);
  const when = (r) => Date.parse(r.run_started_at || r.created_at || "") || 0;
  return [...seen.values()].sort((a, b) => when(b) - when(a) || (b.id ?? 0) - (a.id ?? 0)).slice(0, limit);
}

/**
 * Branch choices, most useful first: the default branch, the focused terminal's, the chosen
 * ones, the ones with runs in the list (newest first), then the rest A–Z. Each with a tag.
 */
export function branchOptions(all, { defaultBranch, current, chosen = [], runs = [] }) {
  const recent = [...new Set(runs.map((r) => r.head_branch).filter(Boolean))];
  const rest = [...(all ?? [])].sort((a, b) => a.localeCompare(b));
  const names = [...new Set([defaultBranch, current, ...chosen, ...recent, ...rest].filter(Boolean))];
  return names.map((name) => ({
    name,
    tag: name === defaultBranch ? "default" : name === current ? "your terminal" : recent.includes(name) ? "recent" : "",
  }));
}

/** Workflow choices: the chosen ones, the ones with runs in the list, then the rest A–Z. */
export function workflowOptions(all, { chosen = [], runs = [] }) {
  const byId = new Map();
  for (const w of all ?? []) byId.set(w.id, { id: w.id, name: w.name, dynamic: !String(w.path ?? "").startsWith(".github/") });
  for (const w of chosen) if (!byId.has(w.id)) byId.set(w.id, { id: w.id, name: w.name, dynamic: false });
  for (const r of runs) if (r.workflow_id && !byId.has(r.workflow_id)) byId.set(r.workflow_id, { id: r.workflow_id, name: r.name, dynamic: false });
  const recent = [...new Set(runs.map((r) => r.workflow_id))];
  const rank = (w) => (chosen.some((c) => c.id === w.id) ? 0 : recent.includes(w.id) ? 1 : 2);
  return [...byId.values()].sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? recent.indexOf(a.id) - recent.indexOf(b.id) : a.name.localeCompare(b.name)));
}

/** People who started runs in the list, people first, then bots; the chosen ones and `me` always. */
export function actorOptions(runs, { me, chosen = [] }) {
  const seen = new Map();
  for (const r of runs) {
    const login = r.actor?.login;
    if (login && !seen.has(login)) seen.set(login, { login, bot: isBot(r.actor) });
  }
  for (const login of [me, ...chosen]) if (login && !seen.has(login)) seen.set(login, { login, bot: false });
  return [...seen.values()].sort((a, b) => (b.login === me) - (a.login === me) || a.bot - b.bot || a.login.localeCompare(b.login));
}

/** A short label for a filter's button: its name, the one choice, or the first and how many more. */
export function summary(name, labels) {
  if (!labels.length) return name;
  return labels.length === 1 ? labels[0] : `${labels[0]} +${labels.length - 1}`;
}
