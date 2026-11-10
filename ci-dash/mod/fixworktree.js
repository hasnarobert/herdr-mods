// The worktree a failed run's fix is made in (a local addition to ci-dash): a new branch
// from the run's branch as `origin` has it now, checked out where Herdr's own worktree
// feature puts checkouts (investigate.js worktreePath), so it shows as that repository's
// worktree. `exec` is herdr's, passed in so the steps can be tested with real git.

import { fixBranch, worktreePath } from "./investigate.js";

/**
 * Makes the worktree: { path, branch, base, repoName }. The base is the run's branch fetched
 * from origin (`origin/<branch>`, so the fix starts from where that branch is now), else the
 * run's own commit, fetched if needed. The branch doesn't track anything, so a later push
 * can't land on the run's branch by accident. Throws with git's words when it can't.
 */
export async function createFixWorktree(exec, { root, on = null, home, run }) {
  const git = async (args, cwd) => {
    const r = await exec("git", args, { cwd, on });
    return { ok: r.code === 0, out: String(r.stdout ?? "").trim(), err: String(r.stderr || r.stdout || "").trim() };
  };
  // The repository's main checkout, also when the focused folder is itself a worktree.
  const common = await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], root);
  if (!common.ok) throw new Error(common.err || `${root} is not a git repository.`);
  const main = common.out.endsWith("/.git") ? common.out.slice(0, -5) : common.out;
  const repoName = main.split("/").pop();

  let base = null, label = null;
  if (run.head_branch) {
    const ref = `refs/remotes/origin/${run.head_branch}`;
    const fetched = await git(["fetch", "--quiet", "origin", `+refs/heads/${run.head_branch}:${ref}`], main);
    if (fetched.ok) { base = ref; label = `origin/${run.head_branch} (fetched just now)`; }
  }
  if (!base && run.head_sha) {
    const have = (await git(["cat-file", "-e", `${run.head_sha}^{commit}`], main)).ok
      || (await git(["fetch", "--quiet", "origin", run.head_sha], main)).ok;
    if (have) { base = run.head_sha; label = `the run's own commit ${run.head_sha.slice(0, 12)} (its branch is gone from origin)`; }
  }
  if (!base) throw new Error(`Couldn't fetch ${run.head_branch || run.head_sha || "the run's branch"} from origin.`);

  // The first fix/<workflow>-<run number>[-n] that is neither a branch nor a folder yet.
  for (let n = 1; n <= 50; n++) {
    const branch = fixBranch(run, n);
    const path = worktreePath(home, repoName, branch);
    if ((await git(["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], main)).ok) continue;
    if ((await exec("test", ["-e", path], { on })).code === 0) continue;
    const added = await git(["worktree", "add", "--no-track", "-b", branch, path, base], main);
    if (!added.ok) throw new Error(added.err || "git worktree add failed.");
    return { path, branch, base: label, repoName };
  }
  throw new Error(`fix branches up to ${fixBranch(run, 50)} are all taken.`);
}
