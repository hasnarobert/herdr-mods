// "Behind its base" as GitHub's own Update branch button knows it (2026-11-11): GitHub's merge
// state is one word, and a running or failing check ("UNSTABLE") or a review rule ("BLOCKED")
// outranks "BEHIND", so a PR 6 commits behind a base that must be up to date showed a plain
// Merge step and no Update branch button. viewerCanUpdateBranch says it whatever else is going on.
import test from "node:test";
import assert from "node:assert/strict";
import { createGh } from "../gh.js";
import { createTracker } from "../tracker.js";
import { isBehind } from "../local.js";
import { steps } from "../present.js";
import { translator } from "../i18n.js";

const URL = "https://github.com/acme/orchard/pull/12";
const THREADS = (canUpdate) => JSON.stringify({ data: { repository: {
  mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: false, viewerDefaultMergeMethod: "SQUASH",
  pullRequest: { viewerCanUpdateBranch: canUpdate, reviewThreads: { nodes: [] }, commits: { totalCount: 2, nodes: [{ commit: { committedDate: "2026-11-11T08:00:00Z" } }] },
    closingIssuesReferences: { nodes: [] }, latestReviews: { nodes: [] }, reviewRequests: { nodes: [] } },
} } });

test("the PR query asks GitHub whether the branch can be updated from its base, and passes the answer on", async () => {
  const asked = [];
  const gh = createGh(async (cmd, args) => { asked.push(args.join(" ")); return { code: 0, stdout: THREADS(true), stderr: "" }; });
  const extra = await gh.fetchThreads(URL);
  assert.match(asked[0], /viewerCanUpdateBranch/);
  assert.equal(extra.canUpdateBranch, true);
});

test("a refreshed PR carries it as pr.viewerCanUpdateBranch", async () => {
  const gh = {
    discover: async () => null, mine: async () => [], mineIn: async () => [],
    fetchPr: async () => ({ state: "OPEN", headRefOid: "x", headRefName: "orc-12", baseRefName: "develop", mergeStateStatus: "UNSTABLE", statusCheckRollup: [], updatedAt: "2026-11-11T00:00:00Z" }),
    fetchThreads: async () => ({ threads: [], issues: [], canUpdateBranch: true }),
  };
  const tracker = createTracker({ gh, remoteOf: async () => null, settings: { pollMs: 30_000, mine: false },
    store: { load: () => ({ [URL]: { url: URL, repo: "acme/orchard", number: 12, branch: "orc-12" } }), save() {} } });
  await tracker.refresh(URL);
  const card = tracker.cards().find((c) => c.url === URL);
  assert.equal(card.pr.viewerCanUpdateBranch, true);
});

const card = (pr) => ({ url: URL, repo: "acme/orchard", number: 12,
  status: { name: "ci_running", ci: { kind: "running", failed: [], ai: [] }, review: "approved" },
  pr: { state: "OPEN", isDraft: false, mergeable: "MERGEABLE", latestReviews: [], baseRefName: "develop", headRefName: "orc-12", createdAt: "2026-11-11T00:00:00Z", ...pr } });

test("isBehind: GitHub's BEHIND, or a branch it can update while something else outranks BEHIND", () => {
  assert.equal(isBehind(card({ mergeStateStatus: "UNSTABLE", viewerCanUpdateBranch: true })), true, "a check still running");
  assert.equal(isBehind(card({ mergeStateStatus: "BLOCKED", viewerCanUpdateBranch: true })), true, "a review rule");
  assert.equal(isBehind(card({ mergeStateStatus: "BEHIND" })), true, "before the field is known");
  assert.equal(isBehind(card({ mergeStateStatus: "UNSTABLE", viewerCanUpdateBranch: false })), false, "up to date");
  assert.equal(isBehind(card({ state: "MERGED", mergeStateStatus: "UNKNOWN", viewerCanUpdateBranch: true })), false);
});

test("the end step says Behind base for such a branch, and Merge once it's up to date", () => {
  const t = translator("en"), end = (c) => steps(c, t, Date.now()).at(-1).label;
  assert.equal(end(card({ mergeStateStatus: "UNSTABLE", viewerCanUpdateBranch: true })), "Behind base");
  assert.equal(end(card({ mergeStateStatus: "UNSTABLE", viewerCanUpdateBranch: false })), "Merge");
});
