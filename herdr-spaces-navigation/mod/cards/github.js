// The PR and CI rows of an agent card, from GitHub. Pure (no herdr import), so node can test it.
//
// One GraphQL request per repository (`gh api graphql -f query=...`) answers for every branch the
// cards show in it: each branch's newest PR (open, merged or closed) and the checks on the
// branch's tip on GitHub (check runs and commit statuses alike, as GitHub's own rollup lists them).

const s = (v) => JSON.stringify(String(v));

/** The query for these branches of owner/name: ref b<i> and pullRequests p<i> per branch. */
export function branchesQuery(owner, name, branches) {
  const parts = branches.map((b, i) => `
    b${i}: ref(qualifiedName: ${s(`refs/heads/${b}`)}) { target { ... on Commit { oid statusCheckRollup { contexts(first: 100) { nodes { __typename ... on CheckRun { name status conclusion } ... on StatusContext { context state } } } } } } }
    p${i}: pullRequests(headRefName: ${s(b)}, first: 1, states: [OPEN, MERGED, CLOSED], orderBy: {field: CREATED_AT, direction: DESC}) { nodes { number title url state isDraft reviewDecision mergeable headRefOid } }`);
  return `query { repository(owner: ${s(owner)}, name: ${s(name)}) {${parts.join("")}
  } }`;
}

// One check's phase: queued, running, passed, failed, cancelled or skipped.
function phase(n) {
  if (n?.__typename === "StatusContext") {
    return { SUCCESS: "passed", FAILURE: "failed", ERROR: "failed", PENDING: "running", EXPECTED: "queued" }[n.state] ?? "queued";
  }
  if (n?.status !== "COMPLETED") return n?.status === "IN_PROGRESS" ? "running" : "queued";
  return {
    SUCCESS: "passed", NEUTRAL: "passed", SKIPPED: "skipped", STALE: "skipped", CANCELLED: "cancelled",
    FAILURE: "failed", TIMED_OUT: "failed", ACTION_REQUIRED: "failed", STARTUP_FAILURE: "failed",
  }[n.conclusion] ?? "failed";
}

/** branch -> { oid, checks: [{ name, phase }] | null (not on GitHub), pr | null }. */
export function parseBranches(json, branches) {
  const repo = json?.data?.repository;
  if (!repo) return {};
  const out = {};
  branches.forEach((b, i) => {
    const target = repo[`b${i}`]?.target ?? null;
    const nodes = target?.statusCheckRollup?.contexts?.nodes;
    out[b] = {
      oid: target?.oid ?? null,
      checks: target ? (nodes ?? []).map((n) => ({ name: n.__typename === "StatusContext" ? n.context : n.name, phase: phase(n) })) : null,
      pr: repo[`p${i}`]?.nodes?.[0] ?? null,
    };
  });
  return out;
}

const tag = (text, tone) => ({ tone, parts: [{ text }] });

/** The PR row, or null without a PR. */
export function prRow(pr) {
  if (!pr) return null;
  const base = { kind: "pr", prefix: `#${pr.number}`, lead: pr.title, suffix: null, url: pr.url, number: pr.number };
  if (pr.state === "MERGED") return { ...base, icon: "pr-merged", iconTone: "purple", tag: tag("Merged", "purple") };
  if (pr.state === "CLOSED") return { ...base, icon: "pr-closed", iconTone: "red", tag: tag("Closed", "muted") };
  if (pr.isDraft) return { ...base, icon: "pr-draft", iconTone: "muted", tag: tag("Draft", "muted") };
  if (pr.reviewDecision === "CHANGES_REQUESTED") return { ...base, icon: "pr", iconTone: "red", tag: tag("Changes", "red") };
  if (pr.mergeable === "CONFLICTING") return { ...base, icon: "pr", iconTone: "red", tag: tag("Conflicts", "red") };
  if (pr.reviewDecision === "APPROVED") return { ...base, icon: "pr", iconTone: "green", tag: tag("Approved", "green") };
  return { ...base, icon: "pr", iconTone: "green", tag: tag("Open", "green") };
}

const checks = (n) => `${n} check${n === 1 ? "" : "s"}`;

/** The CI row for a branch's checks, or null when it has none. `chip`: the few words the card's CI
 *  chip shows after "CI" (design C2): "12 passed", "3 of 12", "2 failed", "queued", "cancelled". */
export function ciRow(list) {
  if (!list?.length) return null;
  const base = { kind: "ci", prefix: "CI", suffix: null };
  const counted = list.filter((c) => c.phase !== "skipped");
  const failed = counted.filter((c) => c.phase === "failed");
  if (failed.length) return { ...base, icon: "fail", iconTone: "red", lead: failed[0].name, suffix: failed.length > 1 ? `+${failed.length - 1}` : null, tag: tag("Failed", "red"), chip: `${failed.length} failed` };
  const done = counted.filter((c) => ["passed", "cancelled"].includes(c.phase)).length;
  const running = counted.some((c) => c.phase === "running");
  if (running || (done && done < counted.length)) return { ...base, icon: "run", iconTone: "yellow", lead: `${done} of ${counted.length} checks`, tag: tag("Running", "yellow"), chip: `${done} of ${counted.length}` };
  if (counted.length && !done) return { ...base, icon: "queued", iconTone: "muted", lead: "waiting for a runner", tag: tag("Queued", "muted"), chip: "queued" };
  const cancelled = counted.find((c) => c.phase === "cancelled");
  if (cancelled) return { ...base, icon: "cancel", iconTone: "muted", lead: cancelled.name, tag: tag("Cancelled", "muted"), chip: "cancelled" };
  return { ...base, icon: "ok", iconTone: "green", lead: checks(counted.length || list.length), tag: tag("Passed", "green"), chip: `${counted.length || list.length} passed` };
}
