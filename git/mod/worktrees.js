// The Worktrees view: a repository's worktrees (`git worktree list`), each with its uncommitted
// changes, whether its branch is merged into the main checkout's HEAD, and the Herdr space showing
// it; and what deleting one runs. No "herdr" import, so node tests run it against real repos.
import { READ } from "./git.js";

/**
 * `git worktree list --porcelain` (with -z, NUL-separated; without, one attribute per line),
 * the main checkout first: [{ path, head, branch, detached, bare, locked, lockReason, prunable, main }].
 */
export function parseWorktrees(text) {
  const z = text.includes("\0"), out = [];
  for (const block of text.split(z ? "\0\0" : "\n\n")) {
    const lines = block.split(z ? "\0" : "\n").filter(Boolean);
    if (!lines[0]?.startsWith("worktree ")) continue;
    const w = { path: lines[0].slice(9), head: null, branch: null, detached: false, bare: false, locked: false, lockReason: "", prunable: false, main: out.length === 0 };
    for (const l of lines.slice(1)) {
      if (l.startsWith("HEAD ")) w.head = l.slice(5);
      else if (l.startsWith("branch ")) w.branch = l.slice(7).replace(/^refs\/heads\//, "");
      else if (l === "detached") w.detached = true;
      else if (l === "bare") w.bare = true;
      else if (l === "locked" || l.startsWith("locked ")) { w.locked = true; w.lockReason = l.slice(7); }
      else if (l === "prunable" || l.startsWith("prunable ")) w.prunable = true;
    }
    out.push(w);
  }
  return out;
}

export const LIST = [...READ, "worktree", "list", "--porcelain", "-z"];

/**
 * Every worktree of the repository at `cwd`, with `dirty` (uncommitted files), and for a branch
 * other than the main checkout's: `unmerged` (its commits the main checkout's HEAD lacks) and `merged`.
 */
export async function readWorktrees(cwd, on, exec) {
  const git = (args, at = cwd) => exec("git", [...READ, ...args], { cwd: at, on });
  const r = await exec("git", LIST, { cwd, on });
  if (r.code !== 0) throw new Error((r.stderr || "git worktree list failed").trim());
  const list = parseWorktrees(r.stdout), main = list[0];
  await Promise.all(list.map(async (w) => {
    w.dirty = 0; w.unmerged = 0; w.merged = false;
    if (!w.prunable && !w.bare) {
      const st = await git(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=normal", "--ignore-submodules=dirty"], w.path).catch(() => null);
      if (st?.code === 0) w.dirty = st.stdout.split("\0").filter(Boolean).length;
    }
    if (w.branch && !w.main && main?.head) {
      const c = await git(["rev-list", "--count", `${main.head}..refs/heads/${w.branch}`]);
      if (c.code === 0) { w.unmerged = Number(c.stdout.trim()) || 0; w.merged = w.unmerged === 0; }
    }
  }));
  return list;
}

/**
 * The Herdr space showing the worktree at `path` on `machine` (null: this computer): the one whose
 * first terminal is in it, as Herdr names spaces. { id, name, terminals } or null.
 */
export function spaceFor(path, spaces, panes, machine = null) {
  const root = path.replace(/[\\/]+$/, ""), inside = (cwd) => cwd === root || cwd.startsWith(`${root}/`) || cwd.startsWith(`${root}\\`);
  for (const s of spaces ?? []) {
    if ((s.machine ?? null) !== machine) continue;
    const tabs = new Set((s.tabs ?? []).map((t) => t.id));
    const terminals = (panes ?? []).filter((p) => tabs.has(p.tab) && p.terminal && p.cwd);
    if (terminals.length && inside(terminals[0].cwd)) return { id: s.id, name: s.name, terminals: terminals.length };
  }
  return null;
}

/** The delete action for worktree `w` (from readWorktrees), given the main checkout and its space. */
export const removeAction = (w, main, space) => ({
  type: "removeWorktree", path: w.path, main: main.path, head: w.head, branch: w.branch,
  name: w.branch ?? w.path.split(/[\\/]/).filter(Boolean).pop(),
  dirty: w.dirty ?? 0, merged: Boolean(w.merged), unmerged: w.unmerged ?? 0, locked: Boolean(w.locked), space,
});
