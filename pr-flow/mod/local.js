// Local additions to PR Flow that don't touch the app (see main.js's header): the Linear key a
// PR belongs to, what needs you for the PRs button's dot, Copilot's latest review, and the
// prompt that asks the PR's Claude session to address the comments. Plain functions, tested
// with node.
import { sanitize } from "./text.js";

// The Linear workspace's team keys and its URL name, through the `linear` CLI (mods/linear).
export const LINEAR_TEAMS = "query { teams(first: 250) { nodes { key } } organization { urlKey } }";

const KEY = /(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9]{0,9})-(\d+)(?![0-9])/g;

/**
 * A Linear issue key in a PR's title ("… (OPS-1684)"), else its branch
 * ("feature/ops-1684-…"), upper-cased. Only keys of the workspace's teams count, so UTF-8,
 * SHA-256 or CVE-2024 never do; without team keys, none.
 */
export function linearKey(title, branch, teamKeys) {
  const teams = new Set((teamKeys ?? []).map((k) => String(k).toUpperCase()));
  if (!teams.size) return null;
  for (const text of [title, branch]) {
    for (const m of String(text ?? "").matchAll(KEY)) {
      const team = m[1].toUpperCase();
      if (teams.has(team)) return `${team}-${m[2]}`;
    }
  }
  return null;
}

/**
 * What needs you, from the tracker's cards: open PRs (drafts too) whose CI failed, that have a
 * merge conflict, or where a reviewer asked for changes. `failed` turns the dot red.
 */
export function attention(cards) {
  const items = [];
  let failed = false;
  for (const c of cards ?? []) {
    if (!c?.pr || String(c.pr.state).toUpperCase() !== "OPEN" || !c.status) continue;
    const why = [];
    if (c.status.ci?.kind === "failed") { why.push("CI failed"); failed = true; }
    if (c.pr.mergeable === "CONFLICTING") why.push("merge conflict");
    if (c.status.review === "changes") why.push("changes requested");
    if (why.length) items.push(`${String(c.repo).split("/").pop()} #${c.number}: ${why.join(", ")}`);
  }
  return { count: items.length, failed, items: items.slice(0, 5) };
}

// ---- Copilot's code review ----------------------------------------------------------------

/** Copilot's reviewer: `copilot-pull-request-reviewer` (GraphQL, gh) or `Copilot` (REST). */
export const isCopilot = (login) => /copilot/i.test(String(login ?? ""));

const LEVELS = ["Critical", "High", "Medium", "Low"];
// The verdict heading's mark: "### 🟡 Changes recommended", "### 🔵 Needs a closer look".
const MARKS = { "🔴": "bad", "🟠": "warn", "🟡": "warn", "🔵": "info", "🟢": "ok", "✅": "ok" };
const ENTITIES = { "&#39;": "'", "&quot;": '"', "&amp;": "&", "&lt;": "<", "&gt;": ">" };
// One line of text from GitHub: no control codes, entities decoded, whitespace collapsed. Code
// in it (`d_12_5`) stays as written, for the prompt.
const plain = (s) => sanitize(s).replace(/&(#39|quot|amp|lt|gt);/g, (m) => ENTITIES[m]).replace(/\s+/g, " ").trim();
// For showing Copilot's verdict and summary: bold and code marks dropped too.
const prose = (s) => plain(s).replace(/\*\*|`/g, "");

/**
 * Reads a Copilot review body. The current format (`<!-- ccr-overview-v2 -->`) has a verdict
 * heading and a summary line (not always), "N open issues" with each issue's severity
 * (`alt="High severity"`) or "No open issues", and "N resolved since last review". The older
 * one says "Copilot reviewed 5 out of 6 changed files … and generated 3 comments.", no levels.
 * `open` is null when the body says neither.
 */
export function parseCopilot(body) {
  const text = String(body ?? "");
  const out = { verdict: null, summary: "", open: null, levels: [], resolved: 0 };
  const head = /^#{2,4}[ \t]+([^\w\s]+)[ \t]+(.+?)[ \t]*$/mu.exec(text);
  if (head) {
    out.verdict = { tone: MARKS[head[1]] ?? "info", text: prose(head[2]) };
    // The summary: the paragraph right under the heading, when it's prose.
    const rest = text.slice(head.index + head[0].length).replace(/^\s+/, "");
    const para = rest.split(/\n\s*\n/)[0] ?? "";
    if (para && !/^[<*>#|-]/.test(para)) out.summary = prose(para);
  }
  const open = /<strong>\s*(\d+)\s+open issues?\s*<\/strong>/i.exec(text);
  if (open) {
    out.open = Number(open[1]);
    const end = text.indexOf("</details>", open.index);
    const section = text.slice(open.index, end < 0 ? undefined : end);
    const counts = new Map();
    for (const m of section.matchAll(/alt="([A-Za-z]+) severity"/g)) {
      const level = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
      counts.set(level, (counts.get(level) ?? 0) + 1);
    }
    const rank = (l) => (LEVELS.includes(l) ? LEVELS.indexOf(l) : LEVELS.length);
    out.levels = [...counts].map(([level, count]) => ({ level, count })).sort((a, b) => rank(a.level) - rank(b.level));
  } else if (/no open issues/i.test(text)) out.open = 0;
  else {
    const old = /generated (\d+|no) (?:new )?comments?/i.exec(text);
    if (old) out.open = old[1] === "no" ? 0 : Number(old[1]);
  }
  const resolved = /(\d+)\s+resolved since last review/i.exec(text);
  if (resolved) out.resolved = Number(resolved[1]);
  return out;
}

/**
 * Copilot's latest review of a card's PR, or null when it never reviewed and isn't asked to.
 * `card.pr.latestReviews` has the body; `card.reviewMeta` (the threads query) has the commit
 * each review was on and the pending review requests. `askedAt`: when this panel last asked
 * for one, in case GitHub doesn't list the request. `stale`: the PR has moved on since.
 */
export function copilotReview(card, { askedAt = null, now = Date.now() } = {}) {
  const pr = card?.pr;
  if (!pr) return null;
  const review = (pr.latestReviews ?? []).filter((r) => isCopilot(r.author?.login))
    .sort((a, b) => (Date.parse(b.submittedAt) || 0) - (Date.parse(a.submittedAt) || 0))[0] ?? null;
  const at = review?.submittedAt ?? null, reviewedAt = Date.parse(at) || 0;
  const meta = card.reviewMeta ?? {};
  const requested = (meta.requests ?? []).some((r) => isCopilot(r?.requestedReviewer?.login ?? r?.login));
  const pending = requested || (askedAt != null && askedAt > reviewedAt && now - askedAt < 30 * 60_000);
  if (!review && !pending) return null;
  const commit = (meta.reviews ?? []).filter((r) => isCopilot(r.author?.login))
    .sort((a, b) => (Date.parse(b.submittedAt) || 0) - (Date.parse(a.submittedAt) || 0))[0]?.commit?.oid ?? null;
  const stale = Boolean(review && !pending && commit && pr.headRefOid && commit !== pr.headRefOid);
  return { ...parseCopilot(review?.body), at, pending, stale };
}

const levelsText = (levels) => levels.map(({ level, count }) => `${count} ${level}`).join(", ");

/**
 * The prompt the "Address comments" button sends to the PR's Claude session: what the open
 * review threads are, where to read everything, and what to do. It commits, and leaves pushing
 * and anything on GitHub to you.
 */
export function addressPrompt(card, copilot = null, { maxThreads = 15, maxChars = 400 } = {}) {
  const pr = card.pr, R = card.repo, n = card.number, branch = pr.headRefName;
  const threads = (card.threads ?? []).filter((x) => !x.isResolved && !x.isOutdated);
  const lines = [
    `Address the review comments on pull request #${n} in ${R}: ${pr.url ?? card.url}`,
    `It's "${plain(pr.title)}", on ${branch}.`,
  ];
  if (copilot && !copilot.pending && copilot.open !== null) {
    const issues = copilot.open === 0 ? "no open issues" : `${copilot.open} open issue${copilot.open === 1 ? "" : "s"}${copilot.levels.length ? ` (${levelsText(copilot.levels)})` : ""}`;
    lines.push(`Copilot's latest review${copilot.verdict ? `, "${copilot.verdict.text}"` : ""}: ${issues}${copilot.stale ? ", on an older commit" : ""}.` + (copilot.summary ? ` It says: ${copilot.summary}` : ""));
  }
  if (threads.length) {
    lines.push("", `Open review threads (${threads.length}):`);
    for (const x of threads.slice(0, maxThreads)) {
      const first = x.comments?.nodes?.[0];
      let body = plain(first?.body);
      if (body.length > maxChars) body = `${body.slice(0, maxChars - 1)}…`;
      lines.push(`- ${x.path}${x.line ? `:${x.line}` : ""} (${first?.author?.login ?? "someone"}): ${body}`);
    }
    if (threads.length > maxThreads) lines.push(`- and ${threads.length - maxThreads} more on the PR.`);
  }
  lines.push(
    "",
    `Read them in full first: \`gh pr view ${n} -R ${R} --comments\` (reviews and the conversation) and \`gh api repos/${R}/pulls/${n}/comments\` (the comments on lines).`,
    `For each comment, decide whether it's right. Fix the ones that are, run the tests or checks that cover them, and commit the fixes on ${branch}. If you disagree with one, say why instead of changing the code.`,
    "Don't push, reply on GitHub or resolve threads until I say so. End with each comment, what you did about it, and the commit.",
  );
  return lines.join("\n");
}

// ---- CI failed: the prompt the "Fix CI" button sends ------------------------------------------

const FAILED_STEP = new Set(["failure", "timed_out", "cancelled", "startup_failure"]);
const runOf = (url) => /\/actions\/runs\/(\d+)/.exec(String(url ?? ""))?.[1] ?? null;
const jobOf = (url) => /\/job\/(\d+)/.exec(String(url ?? ""))?.[1] ?? null;

/** A card's failed checks (AI review jobs aren't CI), with their Actions run and job. */
export function failedChecks(card) {
  return (card?.status?.ci?.failed ?? []).map((c) => ({ name: c.name, url: c.url ?? "", runId: runOf(c.url), jobId: jobOf(c.url), steps: [] }));
}

/** The steps each failed check failed at, from `jobsByRun` ({ runId: gh.fetchJobs(...) }). */
export function withSteps(checks, jobsByRun) {
  return checks.map((c) => {
    const jobs = jobsByRun?.[c.runId] ?? [];
    const job = jobs.find((j) => String(j.id) === c.jobId) ?? jobs.find((j) => j.name === c.name);
    return { ...c, steps: (job?.steps ?? []).filter((s) => FAILED_STEP.has(s.conclusion)).map((s) => s.name) };
  });
}

/**
 * The prompt that asks the PR's Claude session why CI failed and to fix it: the failed checks,
 * the steps they failed at, where the logs are. It commits; pushing and reruns stay with you.
 */
export function ciFixPrompt(card, checks) {
  const pr = card.pr, R = card.repo, n = card.number, branch = pr.headRefName;
  const sha = String(pr.headRefOid ?? "").slice(0, 12), total = card.status?.ci?.total ?? 0;
  const lines = [
    `CI failed on pull request #${n} in ${R}: ${pr.url ?? card.url}`,
    `It's "${plain(pr.title)}", on ${branch}${sha ? ` at commit ${sha}` : ""}.`,
    "",
    `Failed checks (${checks.length}${total ? ` of ${total}` : ""}):`,
    ...checks.map((c) => `- ${plain(c.name)}${c.steps.length ? `: failed at ${c.steps.map((s) => `"${plain(s)}"`).join(", ")}` : ""}`
      + (c.runId ? ` (run ${c.runId}${c.jobId ? `, job ${c.jobId}` : ""})` : c.url ? ` (${c.url})` : "")),
    "",
  ];
  const runs = [...new Set(checks.map((c) => c.runId).filter(Boolean))], first = checks.find((c) => c.runId);
  if (first) {
    lines.push(`Read the failed logs first: \`gh run view ${first.runId} -R ${R} --log-failed\``
      + (first.jobId ? ` (one job: \`gh run view -R ${R} --job ${first.jobId} --log\`)` : "")
      + (runs.length > 1 ? `, and the same for run${runs.length > 2 ? "s" : ""} ${runs.slice(1).join(", ")}` : "")
      + `. \`gh pr checks ${n} -R ${R}\` lists every check.`);
  } else lines.push(`\`gh pr checks ${n} -R ${R}\` lists every check with its link.`);
  lines.push(
    "",
    "1. Find the root cause, not only the failing line: what failed, why, and the evidence (log lines, code, config, what changed on this branch). Say whether it is a real bug, a flaky test or an infrastructure problem.",
    `2. Then fix it on ${branch}, and run the failing test or check locally to show the fix works. If it is flaky or infrastructure rather than the code, explain what would fix it instead of changing code.`,
    `3. Commit the fix on ${branch} once it is verified.`,
    "",
    "Don't push or rerun the workflow until I say so. End with the root cause, the fix, its commit, and how you verified it.",
  );
  return lines.join("\n");
}

// ---- Behind its base: the prompt the "Update branch" button sends -----------------------------

/**
 * The open PR's branch is behind its base: GitHub's merge state says BEHIND, or GitHub would offer
 * its own Update branch button (viewerCanUpdateBranch), which also holds while a running check
 * ("UNSTABLE") or a review rule ("BLOCKED") outranks BEHIND in the one-word merge state.
 */
export function isBehind(card) {
  const pr = card?.pr;
  return Boolean(pr && String(pr.state).toUpperCase() === "OPEN" && (pr.mergeStateStatus === "BEHIND" || pr.viewerCanUpdateBranch === true));
}

/**
 * The prompt that asks the PR's Claude session to bring its branch up to date with the base: merge
 * the base in, as GitHub's own Update branch button does (no rebase, so no force push), resolve
 * the conflicts or ask, verify, commit. Pushing stays with you, as in the other prompts.
 */
export function updatePrompt(card) {
  const pr = card.pr, R = card.repo, n = card.number, branch = pr.headRefName, base = pr.baseRefName;
  return [
    `Pull request #${n} in ${R} is behind its base branch, ${base}: ${pr.url ?? card.url}`,
    `It's "${plain(pr.title)}", on ${branch}. ${base} has moved on since, and GitHub wants the branch up to date before it can merge.`,
    "",
    `1. Fetch: \`git fetch origin ${base}\`. Work on ${branch}; if there are uncommitted changes, commit or stash them first and tell me which.`,
    `2. Merge the base in: \`git merge origin/${base}\`, as GitHub's Update branch button does. Don't rebase: the PR keeps its history and needs no force push.`,
    `3. If it conflicts, resolve each conflict so both sides' changes keep doing what they meant. If one needs a decision the code can't tell you, stop and ask me.`,
    `4. Check what came in from ${base} against this branch's changes: build, and run the tests that cover both. Fix what the merge broke, and commit on ${branch}.`,
    "",
    `Don't push until I say so. End with what came in from ${base}, each conflict and how you resolved it, and how you verified it.`,
  ].join("\n");
}

// ---- Merging, as GitHub's merge button does it -------------------------------------------------

const commitsText = (n) => (n == null ? "The commits" : `The ${n} commit${n === 1 ? "" : "s"}`);
/** GitHub's three ways, with its words. `gql`: the repo's viewerDefaultMergeMethod value. */
export const MERGE_INFO = [
  { key: "merge", gql: "MERGE", label: "Create a merge commit", action: "Merge pull request", confirm: "Confirm merge",
    desc: () => "All commits from this branch will be added to the base branch via a merge commit." },
  { key: "squash", gql: "SQUASH", label: "Squash and merge", action: "Squash and merge", confirm: "Confirm squash and merge",
    desc: (n) => (n === 1 ? "The 1 commit from this branch will be added to the base branch." : `${commitsText(n)} from this branch will be combined into one commit in the base branch.`) },
  { key: "rebase", gql: "REBASE", label: "Rebase and merge", action: "Rebase and merge", confirm: "Confirm rebase and merge",
    desc: (n) => `${commitsText(n)} from this branch will be rebased and added to the base branch.` },
];

/** The ways this repo allows (all three while its settings aren't known yet). */
export function mergeOptions(repoMeta) {
  if (!repoMeta) return MERGE_INFO;
  const allowed = { merge: repoMeta.merge, squash: repoMeta.squash, rebase: repoMeta.rebase };
  return MERGE_INFO.filter((m) => allowed[m.key] !== false);
}

/** The way the button offers: your last pick for this repo, else GitHub's default for you, else the first allowed. */
export function mergeChoice(options, saved, viewerDefault) {
  const keys = options.map((o) => o.key);
  if (keys.includes(saved)) return saved;
  const byDefault = options.find((o) => o.gql === viewerDefault)?.key;
  return byDefault ?? keys[0] ?? null;
}
