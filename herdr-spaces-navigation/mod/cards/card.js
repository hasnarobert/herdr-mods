// One agent tab's card: its state (the left border's colour), its age and its rows, in the
// user's order: Model (always first), Git, PR, CI, Linear, Todos, Subagents. A row is there only
// when it has something to show. Pure (no herdr import), so node can test it.

import { gitRow } from "./git.js";
import { prRow, ciRow } from "./github.js";
import { linearRow } from "./linear.js";
import { todoRow, subagentsRow } from "./agent.js";
import { modelRow } from "./model.js";
import { age } from "./time.js";

const STATES = ["working", "blocked", "done", "idle"];

/** The branch to ask GitHub about, or null: never the repo's default branch (an old merged PR
 *  would show), main or master, a detached HEAD, or a repo not on GitHub. */
export function prBranch(git) {
  if (!git?.repo || git.detached || !git.branch) return null;
  if (git.branch === git.defaultBranch || git.branch === "main" || git.branch === "master") return null;
  return git.branch;
}

/** The branch whose checks GitHub is asked for: any branch of a GitHub repo, the default one too
 *  (its PRs are another matter, see prBranch), never a detached HEAD. */
export function ciBranch(git) {
  return git?.repo && !git.detached && git.branch ? git.branch : null;
}

/** Where a Linear key is looked for: the branch, the tab's own name, the PR's title. */
export function keyTexts({ git, tab, pr }) {
  return [git?.branch, tab?.named ? tab.name : null, pr?.title].filter(Boolean);
}

const parentOf = (c) => String(c?.parent?.address ?? c?.parent ?? "");

/** Is this pane a Claude Code agent (whose tasks and subagents can be read)? */
export const isClaude = (p) => p?.app === "claude-code" || String(p?.program?.key ?? "").startsWith("claude");

/** Is this pane a Codex agent (whose model row its status line keeps, per process)? */
export const isCodex = (p) => p?.app === "codex" || String(p?.program?.key ?? "") === "codex";

/**
 * One card per tab that has an agent in it: { tab, space, pane, on, cwd, claude, codex }. The card is
 * about the tab's root agent: not one another agent in the tab started (Herdr's `parent`), the
 * focused one first, else the first. `on`: the space's machine (null for this computer).
 */
export function cardTargets(sp, ps, ts) {
  const children = new Set((ts ?? []).filter((c) => parentOf(c)).map((c) => String(c.address)));
  const out = [];
  for (const space of sp) {
    for (const tab of space.tabs ?? []) {
      const agents = ps.filter((p) => p.tab === tab.id && p.terminal && p.program?.agent);
      if (!agents.length) continue;
      const roots = agents.filter((p) => !children.has(String(p.terminal)));
      const pick = (list) => list.find((p) => p.focused) ?? list[0];
      const pane = pick(roots.length ? roots : agents);
      out.push({ tab, space, pane, on: space.machine ?? null, cwd: pane.cwd ?? null, claude: isClaude(pane), codex: isCodex(pane) });
    }
  }
  return out;
}

// A Herdr terminal the agent started (hc run), as a subagent line.
const child = (c) => ({
  id: c.address, name: c.name || c.title || c.program?.name || c.address, summary: c.name ? c.title ?? "" : "",
  status: STATES.includes(c.status) ? c.status : "idle", since: c.changed_at ?? null, born: 0, terminal: c.address,
});

/**
 * @param {{ tab, pane, shown?: boolean, now: number, data: { git?, gh?: { pr, checks }, issue?,
 *   agent?: { tasks, subs }, children?: object[] } }} input
 */
export function cardModel({ tab, pane, shown = false, now, data = {} }) {
  const status = pane?.status ?? tab.status;
  const state = STATES.includes(status) ? status : "unknown";
  const base = { id: tab.id, title: tab.name, state, selected: Boolean(shown), settled: Boolean(tab.settled) };
  if (tab.settled) return { ...base, age: `settled · ${age(now - (tab.settled_at ?? now))}`, rows: [] };
  const since = state === "working" ? tab.working_since : tab.changed_at;
  const when = state === "unknown" ? "starting…" : since ? age(now - since) : "";
  // An open PR always shows; a merged or closed one only while the branch is still its head (a
  // finished worktree), not on a long-lived branch that has moved on since (develop's old PRs).
  const found = prBranch(data.git) ? data.gh?.pr ?? null : null;
  const pr = found && (found.state === "OPEN" || (found.headRefOid && found.headRefOid === data.git?.oid)) ? found : null;
  const subs = [...(data.agent?.subs ?? []), ...(data.children ?? []).map(child)];
  const rows = [
    modelRow(data.model ?? null),
    data.git ? gitRow(data.git, { pr }) : null,
    data.git ? prRow(pr) : null,
    data.git ? ciRow(data.gh?.checks) : null,
    linearRow(data.issue ?? null),
    todoRow(data.agent?.tasks ?? null),
    subagentsRow(subs),
  ].filter(Boolean);
  return { ...base, age: when, rows };
}
