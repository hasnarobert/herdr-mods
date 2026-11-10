// Action execution is separate from the UI so context checks can be tested
// against disposable repositories. exec has Herdr's (program, argv, options) shape.
import { READ, commandsFor, gitError } from "./git.js";
import { operationOf } from "./scm.js";
import { rewriteCommands } from "./rewrite.js";
import { parseWorktrees, LIST } from "./worktrees.js";

const NETWORK = new Set(["fetch", "pull", "push"]);
// Commands that can stop half way on a conflict, leaving an operation for the banner.
const STOPS = new Set(["pull", "merge", "rebase", "cherry-pick", "revert"]);
// The git subcommand, past any leading `-c key=value`.
const verb = (args) => { let i = 0; while (args[i] === "-c") i += 2; return args[i]; };
const NEEDS_BRANCH = new Set(["sync", "publish", "pullRebase", "pullMerge"]);
// Actions that don't touch the current branch: no HEAD check (a worktree's delete checks its own).
const ANY_HEAD = new Set(["fetch", "removeWorktree", "pruneWorktrees"]);

export async function executeAction(action, values, ctx, exec) {
  // A worktree is deleted from the main checkout: the panel may be showing the one that goes.
  const cwd = action.type === "removeWorktree" ? action.main : ctx.root;
  const git = (args) => exec("git", args, { cwd, on: ctx.on });
  // Never pull or push a detached HEAD, nor guess a branch for it.
  if (NEEDS_BRANCH.has(action.type) && !ctx.current) return { ok: false, message: "Not on a branch. Check out a branch first." };
  let commands = commandsFor(action, values, ctx);
  // A dialog/menu describes this snapshot, not whatever HEAD happens to be
  // when the user confirms it. Fetch does not operate on the current branch.
  if (!ANY_HEAD.has(action.type)) {
    const head = await git([...READ, "rev-parse", "--verify", "-q", "HEAD"]);
    const branch = await git([...READ, "symbolic-ref", "-q", "--short", "HEAD"]);
    // Exit 1 means unborn HEAD or detached HEAD, respectively. Other failures
    // are not empty states and must not authorize a mutation.
    if (![0, 1].includes(head.code) || ![0, 1].includes(branch.code)) {
      return { ok: false, message: "Cannot verify the repository state. Close this action and refresh the graph." };
    }
    const actualHead = head.code === 0 ? head.stdout.trim() : null;
    const actualBranch = branch.code === 0 ? branch.stdout.trim() : null;
    if (actualHead !== ctx.head || actualBranch !== ctx.current) {
      return { ok: false, stale: true, message: "The repository's branch or HEAD changed. Close this action, refresh the graph, and review it again." };
    }
  }
  // The worktree must still be there, at the commit the dialog showed (its changes were counted then).
  if (action.type === "removeWorktree") {
    commandsFor(action, values, ctx);
    const r = await git(LIST);
    const now = r.code === 0 ? parseWorktrees(r.stdout).find((w) => w.path === action.path) : null;
    if (!now || now.head !== action.head) return { ok: false, stale: true, message: "The worktree changed since this opened. Close this, refresh, and look again." };
  }
  // Abort/continue act on whatever operation is running: it must be the one the panel showed.
  if (["abortOperation", "continueOperation", "skipOperation"].includes(action.type)) {
    const isDir = async (p) => (await exec("test", ["-d", p], { cwd: ctx.root, on: ctx.on })).code === 0;
    if (await operationOf(git, isDir) !== action.op) return { ok: false, stale: true, message: "The operation in progress changed. Close this action and refresh the graph." };
  }
  // Staging everything would mark unresolved conflicts resolved and commit their markers.
  if ((action.type === "commit" || action.type === "amend") && values.all) {
    const unmerged = await git([...READ, "ls-files", "--unmerged"]);
    if (unmerged.code !== 0 || unmerged.stdout.trim()) {
      return { ok: false, message: "There are unresolved merge conflicts. Resolve them first, or untick \"Stage every change\" to let git decide." };
    }
    // The commit box chose "everything" because nothing was staged when it last read
    // the repo. If something is staged now, committing all of it isn't what it showed.
    if (values.smart) {
      const staged = await git([...READ, "diff", "--cached", "--quiet"]);
      if (staged.code === 1) return { ok: false, stale: true, message: "Changes were staged since the panel last read the repository. Review them and commit again." };
      if (staged.code !== 0) return { ok: false, message: "Cannot verify the repository state. Close this action and refresh the graph." };
    }
  }
  // stash@{n} shifts when a stash is pushed or dropped elsewhere: it must still be the one the menu showed.
  if (["stashApply", "stashPop", "stashDrop"].includes(action.type)) {
    const at = await git([...READ, "rev-parse", "-q", "--verify", `${action.ref}^{commit}`]);
    if (at.code !== 0 || at.stdout.trim() !== action.hash) {
      return { ok: false, stale: true, message: "The stash list changed. Close this menu, refresh the graph, and pick the stash again." };
    }
  }
  // A rewrite's rebase is planned from the repository as it is now (rewrite.js).
  if (action.type === "rewrite") {
    const plan = await rewriteCommands(action, values, git);
    if (plan.error) return { ok: false, message: plan.error };
    commands = plan.commands;
  }
  // Git has no transaction spanning these commands and other terminals. This
  // preflight detects an already changed context; it cannot lock out future edits.
  for (const command of commands) {
    // A command is git's argv, or { env, args } when git needs settings from the environment.
    const { env = {}, args } = Array.isArray(command) ? { args: command } : command;
    // Never prompt for credentials: nobody can answer in a background exec.
    const vars = { ...(NETWORK.has(args[0]) ? { GCM_INTERACTIVE: "0", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "" } : {}), ...env };
    const result = Object.keys(vars).length
      ? await exec("env", [...Object.entries(vars).map(([k, v]) => `${k}=${v}`), "git", ...args], { cwd, on: ctx.on })
      : await git(args);
    if (result.code !== 0) {
      if (!STOPS.has(verb(args))) return { ok: false, message: gitError(result) };
      // A pull, merge, rebase or rewrite that stopped on a conflict: the banner takes it from here.
      const isDir = async (p) => (await exec("test", ["-d", p], { cwd: ctx.root, on: ctx.on })).code === 0;
      return { ok: false, message: gitError(result), conflict: (await operationOf(git, isDir)) !== null };
    }
  }
  return { ok: true };
}
