// "Investigate" on a failed run (a local addition to ci-dash): a new git worktree on a new
// branch for the fix (fixworktree.js), opened as a new space with Claude Code asked to find
// the root cause and fix it there. Plain functions with no herdr or gpui, so they can be
// tested with node.

// <WorkGitHubOrg>'s repositories get the work account; every other one the personal account.
// Both are agents Herdr knows (programs.json has claude-<work>).
export const WORK_ORG = "<WorkGitHubOrg>", WORK_CLAUDE = "claude-<work>", PERSONAL_CLAUDE = "claude";

/** The agent (a knownAgents key) for a repository: { owner } as gh reports it. */
export const agentFor = (repo) => (String(repo?.owner ?? "").toLowerCase() === WORK_ORG.toLowerCase() ? WORK_CLAUDE : PERSONAL_CLAUDE);

const FAILED = new Set(["failure", "timed_out", "startup_failure"]);
export const failedJobs = (jobs) => (jobs ?? []).filter((j) => FAILED.has(j?.conclusion));

/** Whether a run gets the button: it failed, or one of its jobs did (a run still going). */
export const canInvestigate = (run, jobs) => FAILED.has(run?.conclusion) || failedJobs(jobs).length > 0;

// Worktrees go where Herdr's own worktree feature puts them (mods/worktree):
// ~/.herdr/worktrees/<repo>/<branch, slashes as dashes>, so its Open and Remove find them.
const slug = (s) => String(s).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");

/** The fix's branch: fix/<workflow>-<run number>, then -2, -3… when that one is taken. */
export const fixBranch = (run, n = 1) => {
  // "PS - Regenerate Cross Sells" → ps-regenerate-cross-sells (no runs of dashes).
  const name = slug(String(run?.name || "ci").toLowerCase()).replace(/-{2,}/g, "-") || "ci";
  return `fix/${name}-${run?.run_number ?? run?.id}${n > 1 ? `-${n}` : ""}`;
};

export const worktreePath = (home, repoName, branch) => `${home}/.herdr/worktrees/${repoName}/${slug(branch)}`;

/** `-R` for gh: OWNER/REPO, with the host when it isn't github.com. */
const repoArg = (repo) => (repo.host && repo.host !== "github.com" ? `${repo.host}/${repo.slug}` : repo.slug);

/**
 * The first message: what failed, where to look, and what to do. `wt`: the worktree it runs
 * in, { path, branch, base } (base: what the branch started from, as words).
 */
export function investigatePrompt(repo, run, jobs = [], wt = {}) {
  const R = repoArg(repo);
  const sha = String(run.head_sha ?? "");
  const failed = failedJobs(jobs);
  const lines = [
    `Investigate why this GitHub Actions run failed and find the root cause.`,
    ``,
    `- Run: ${run.name || "workflow"} #${run.run_number} (run id ${run.id}${(run.run_attempt ?? 1) > 1 ? `, attempt ${run.run_attempt}` : ""}), ${run.conclusion || run.status}`,
    `- Repository: ${R}`,
    ...(run.html_url ? [`- URL: ${run.html_url}`] : []),
    `- Branch: ${run.head_branch || "?"}${sha ? ` at commit ${sha.slice(0, 12)}` : ""}${run.event ? ` (triggered by ${run.event.replace(/_/g, " ")})` : ""}`,
    ...(run.display_title ? [`- Title: ${run.display_title}`] : []),
  ];
  if (failed.length) {
    lines.push(`- Failed jobs:`);
    for (const j of failed) {
      const steps = (j.steps ?? []).filter((s) => FAILED.has(s?.conclusion)).map((s) => `"${s.name}"`);
      lines.push(`  - ${j.name} (job id ${j.id})${steps.length ? `: failed at ${steps.join(", ")}` : ""}${j.conclusion !== "failure" ? ` [${j.conclusion.replace(/_/g, " ")}]` : ""}`);
    }
  }
  const short = sha.slice(0, 12);
  const branch = wt.branch ? `\`${wt.branch}\`` : "a new branch";
  lines.push(
    ``,
    `Read the failed logs first: \`gh run view ${run.id} -R ${R} --log-failed\`` +
      (failed.length ? ` (one job: \`gh run view -R ${R} --job ${failed[0].id} --log\`).` : "."),
    `You are in a new git worktree${wt.path ? ` (${wt.path})` : ""} on ${branch}, made for this fix from ${wt.base || "the run's branch"}.` +
      (short ? ` The run itself was at commit ${short}: compare with \`git show ${short}\` and what changed since (\`git log --oneline ${short}..HEAD\`).` : ""),
    `The worktree is fresh: install dependencies first if a check needs them.`,
    ``,
    `1. Find the root cause, not only the failing line: what failed, why, and the evidence (log lines, code, config, recent changes). ` +
      `Say whether it is a real bug, a flaky test or an infrastructure problem.`,
    `2. Then fix it here on ${branch}, and run the failing test or check locally to show the fix works. ` +
      `If it is flaky or infrastructure rather than the code, explain what would fix it instead of changing code.`,
    `3. Commit the fix on ${branch} once it is verified. Work only in this worktree: don't touch the main checkout or other branches.`,
    ``,
    `Don't push, open a pull request or rerun the workflow unless I ask. End with the root cause, the fix, its commit, and how you verified it.`,
  );
  return lines.join("\n");
}
