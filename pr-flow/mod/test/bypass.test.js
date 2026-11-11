// Bypass rules and merge (the user's ask, 2026-11-11: "I have admin level rights and can bypass
// rules and merge ... same as GitHub UI does"). GitHub's viewerCanMergeAsAdmin stays false when the
// bypass comes from a ruleset, so whether you may bypass is read as GitHub's UI decides it: every
// ruleset with a rule that can block the merge lets you bypass it, and classic branch protection is
// absent or leaves admins out. Then a box like GitHub's, a red button, Confirm, `gh pr merge --admin`.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register(new URL("./loader.mjs", import.meta.url));
const { createGh } = await import("../gh.js");
const { createTracker } = await import("../tracker.js");
const { translator } = await import("../i18n.js");
const { default: PrFlow } = await import("../main.js");

const R = "acme/orchard";
// The rules on develop as GitHub gives them: two org rulesets you can't bypass, holding only rules
// that don't block a merge, and the repo's own ruleset with the ones that do.
const RULES = [
  { type: "copilot_code_review", ruleset_id: 1 }, { type: "deletion", ruleset_id: 2 }, { type: "non_fast_forward", ruleset_id: 2 },
  { type: "copilot_code_review", ruleset_id: 2 }, { type: "deletion", ruleset_id: 3 }, { type: "non_fast_forward", ruleset_id: 3 },
  { type: "pull_request", ruleset_id: 3 }, { type: "required_status_checks", ruleset_id: 3 },
];
function fakeGh({ rules = RULES, can = { 1: "never", 2: "never", 3: "pull_requests_only" }, protection = { enforce_admins: { enabled: false } } } = {}) {
  const asked = [];
  const gh = createGh(async (cmd, args) => {
    const path = args[1] ?? "";
    asked.push(path);
    if (/\/rules\/branches\//.test(path)) return { code: 0, stdout: JSON.stringify(rules), stderr: "" };
    const rs = /\/rulesets\/(\d+)$/.exec(path);
    if (rs) return { code: 0, stdout: JSON.stringify({ id: Number(rs[1]), current_user_can_bypass: can[rs[1]] }), stderr: "" };
    if (/\/protection$/.test(path)) return typeof protection === "string" ? { code: 1, stdout: "", stderr: protection } : { code: 0, stdout: JSON.stringify(protection), stderr: "" };
    return { code: 1, stdout: "", stderr: "unexpected" };
  });
  return { gh, asked };
}

test("canBypass: the blocking rules' ruleset lets you bypass on pull requests, classic protection leaves admins out", async () => {
  const { gh, asked } = fakeGh();
  assert.equal(await gh.canBypass(R, "develop"), true);
  assert.deepEqual(asked.filter((p) => /rulesets\//.test(p)), [`repos/${R}/rulesets/3`], "only rulesets with a rule that can block a merge are asked");
  assert.equal(await fakeGh({ can: { 3: "always" } }).gh.canBypass(R, "develop"), true);
});

test("canBypass: no, when a blocking ruleset won't let you, or classic protection includes admins", async () => {
  assert.equal(await fakeGh({ can: { 3: "never" } }).gh.canBypass(R, "develop"), false);
  assert.equal(await fakeGh({ protection: { enforce_admins: { enabled: true } } }).gh.canBypass(R, "develop"), false);
  assert.equal(await fakeGh({ protection: "gh: Not Found (HTTP 404)" }).gh.canBypass(R, "develop"), false, "can't read it: not an admin");
});

test("canBypass: a branch without classic protection is up to the rulesets", async () => {
  assert.equal(await fakeGh({ protection: "gh: Branch not protected (HTTP 404)" }).gh.canBypass(R, "develop"), true);
  assert.equal(await fakeGh({ rules: [], protection: "gh: Branch not protected (HTTP 404)" }).gh.canBypass(R, "develop"), true);
});

test("merge: --admin only when bypassing, always pinned to the commit shown", async () => {
  const runs = [];
  const gh = createGh(async (cmd, args) => { runs.push(args); return { code: 0, stdout: "", stderr: "" }; });
  await gh.merge("https://github.com/acme/orchard/pull/12", "squash", "abc123");
  await gh.merge("https://github.com/acme/orchard/pull/12", "squash", "abc123", { admin: true });
  assert.deepEqual(runs[0], ["pr", "merge", "https://github.com/acme/orchard/pull/12", "--squash", "--match-head-commit", "abc123"]);
  assert.deepEqual(runs[1], ["pr", "merge", "https://github.com/acme/orchard/pull/12", "--squash", "--match-head-commit", "abc123", "--admin"]);
});

test("the PR query asks viewerCanMergeAsAdmin too, and a refreshed PR carries it", async () => {
  const asked = [];
  const THREADS = JSON.stringify({ data: { repository: { mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true, viewerDefaultMergeMethod: "SQUASH",
    pullRequest: { viewerCanUpdateBranch: false, viewerCanMergeAsAdmin: true, reviewThreads: { nodes: [] }, commits: { totalCount: 1, nodes: [] }, closingIssuesReferences: { nodes: [] }, latestReviews: { nodes: [] }, reviewRequests: { nodes: [] } } } } });
  const gh = createGh(async (cmd, args) => { asked.push(args.join(" ")); return { code: 0, stdout: THREADS, stderr: "" }; });
  const extra = await gh.fetchThreads("https://github.com/acme/orchard/pull/12");
  assert.match(asked[0], /viewerCanMergeAsAdmin/);
  assert.equal(extra.canMergeAsAdmin, true);
  const URL = "https://github.com/acme/orchard/pull/12";
  const tracker = createTracker({ gh: { discover: async () => null, mine: async () => [], mineIn: async () => [],
    fetchPr: async () => ({ state: "OPEN", headRefOid: "x", headRefName: "orc-12", statusCheckRollup: [], updatedAt: "2026-11-11T00:00:00Z" }), fetchThreads: async () => extra },
  remoteOf: async () => null, settings: { pollMs: 30_000, mine: false }, store: { load: () => ({ [URL]: { url: URL, repo: R, number: 12, branch: "orc-12" } }), save() {} } });
  await tracker.refresh(URL);
  assert.equal(tracker.cards()[0].pr.viewerCanMergeAsAdmin, true);
});

// ---- the merge button ----
const t = new Proxy({}, { get: (_t, key) => `#${String(key)}` });
const text = (n) => (typeof n === "string" ? n : (n?.kids ?? []).map(text).join(" "));
const find = (root, id) => { if (root?.key === id) return root; for (const c of root?.kids ?? []) { const f = typeof c === "object" && find(c, id); if (f) return f; } return null; };
const cx = { notify() {}, spawn(fn) { return fn(cx); } };
const blocked = (pr = {}) => ({ url: "https://github.com/acme/orchard/pull/12", repo: R, number: 12, agent: null,
  status: { name: "ci_running", ci: { kind: "running", failed: [], ai: [] }, review: "approved" },
  repoMeta: { merge: true, squash: true, rebase: true, default: "SQUASH", commits: 2 },
  pr: { state: "OPEN", isDraft: false, mergeable: "MERGEABLE", mergeStateStatus: "UNSTABLE", title: "Sort the orders", headRefName: "orc-12", baseRefName: "develop", headRefOid: "abc123", latestReviews: [], ...pr }, threads: [] });
const ready = () => ({ ...blocked({ mergeStateStatus: "CLEAN" }), status: { name: "ready", ci: { kind: "passed", failed: [], ai: [] }, review: "approved" } });
function panel(can = true) {
  const p = new PrFlow(), merges = [], asks = [];
  Object.assign(p, { t: translator("en"), reviewBusy: null, reviewNote: null, copilotAsked: new Map(), opened: new Set(),
    mergeMenu: null, mergeConfirm: null, mergeBusy: null, mergeFail: null, mergeBypass: null, bypass: new Map() });
  p.gh = { canBypass: async (repo, base) => { asks.push(`${repo} ${base}`); return can; }, merge: async (...a) => { merges.push(a); } };
  p.tracker = { refresh: async () => {} };
  p.subRows = () => null;
  return { p, merges, asks };
}
const endRow = { end: true, label: "Merge", tone: "todo", note: "" };
// The merge button sits in its own Merge section under Progress (the user's call, 2026-11-11).
const draw = (p, card) => p.mergeSection(card, t);

test("a blocked PR you may bypass: GitHub's box, the button off until it's ticked", async () => {
  const { p, asks } = panel(true), card = blocked();
  p.ensureBypass(card, cx);
  await Promise.resolve();
  assert.deepEqual(asks, [`${R} develop`]);
  const row = draw(p, card), box = find(row, "merge-bypass");
  assert.ok(box, "the box is there");
  assert.match(text(box), /Merge without waiting for requirements to be met \(bypass rules\)/);
  assert.equal(find(row, "merge-main").events.on_click, undefined, "nothing merges before the box is ticked");
});

test("ticked: a red Bypass rules and squash, then Confirm merges with --admin", async () => {
  const { p, merges } = panel(true), card = blocked();
  p.ensureBypass(card, cx);
  await Promise.resolve();
  find(draw(p, card), "merge-bypass").events.on_click({}, cx);
  const row = draw(p, card), main = find(row, "merge-main");
  assert.match(text(main), /Bypass rules and squash/);
  main.events.on_click({}, cx);
  const confirm = find(draw(p, card), "merge-confirm");
  assert.match(text(confirm), /Confirm bypass and squash/);
  assert.match(text(draw(p, card)), /bypass/i, "the confirm text says the rules are bypassed");
  confirm.events.on_click({}, cx);
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(merges, [[card.url, "squash", "abc123", { admin: true }]]);
});

test("unticking takes the button back, and the merge command waits for the box too", async () => {
  const { p } = panel(true), card = blocked();
  p.ensureBypass(card, cx);
  await Promise.resolve();
  p.current = () => card; p.shown = () => [card]; p.url = card.url;
  p.command("merge", cx);
  assert.equal(p.mergeConfirm, null, "not ticked: the key does nothing");
  find(draw(p, card), "merge-bypass").events.on_click({}, cx);
  p.command("merge", cx);
  assert.equal(p.mergeConfirm, card.url);
  find(draw(p, card), "merge-bypass").events.on_click({}, cx);
  assert.equal(p.mergeConfirm, null, "unticking closes Confirm");
  assert.equal(find(draw(p, card), "merge-main").events.on_click, undefined);
});

test("no bypass right, a conflict or a draft: no merge button on a blocked PR", async () => {
  const { p } = panel(false);
  p.ensureBypass(blocked(), cx);
  await Promise.resolve();
  assert.equal(find(draw(p, blocked()), "merge-main"), null);
  const { p: q } = panel(true);
  for (const card of [blocked({ mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" }), blocked({ isDraft: true })]) {
    q.ensureBypass(card, cx);
    await Promise.resolve();
    assert.equal(find(draw(q, card), "merge-main"), null);
  }
});

test("GitHub's own viewerCanMergeAsAdmin is enough on its own, without reading the rules", async () => {
  const { p, asks } = panel(false), card = blocked({ viewerCanMergeAsAdmin: true });
  p.ensureBypass(card, cx);
  assert.deepEqual(asks, []);
  assert.ok(find(draw(p, card), "merge-bypass"));
});

test("the rules are read once per repository and base, not on every draw", async () => {
  const { p, asks } = panel(true);
  for (let i = 0; i < 3; i++) { p.ensureBypass(blocked(), cx); await Promise.resolve(); }
  assert.equal(asks.length, 1);
});

test("a PR ready to merge keeps the green button, no box, and merges without --admin", async () => {
  const { p, merges, asks } = panel(true), card = ready();
  p.ensureBypass(card, cx);
  assert.deepEqual(asks, [], "nothing to bypass: nothing read");
  const row = draw(p, card);
  assert.equal(find(row, "merge-bypass"), null);
  find(row, "merge-main").events.on_click({}, cx);
  find(draw(p, card), "merge-confirm").events.on_click({}, cx);
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(merges, [[card.url, "squash", "abc123", { admin: false }]]);
});

test("the merge button has its own Merge section, not under the Behind base step with Update branch", async () => {
  const { p } = panel(true), card = blocked({ mergeStateStatus: "BEHIND", viewerCanUpdateBranch: true });
  p.ensureBypass(card, cx);
  await Promise.resolve();
  const end = p.timelineRow(card, { ...endRow, label: "Behind base", tone: "warn" }, true, t);
  assert.ok(find(end, "update-branch"), "Update branch stays with Behind base");
  assert.equal(find(end, "merge-main"), null, "no merge button under the step");
  assert.equal(find(end, "merge-bypass"), null);
  const section = p.mergeSection(card, t);
  assert.equal(text(section.kids[0]), "Merge", "headed like the other sections");
  assert.ok(find(section, "merge-bypass") && find(section, "merge-main"));
  const readyEnd = p.timelineRow(ready(), { ...endRow, label: "Ready to merge" }, true, t);
  assert.equal(find(readyEnd, "merge-main"), null, "a ready PR's green button moves there too");
  assert.ok(find(p.mergeSection(ready(), t), "merge-main"));
});

test("the details put the Merge section right after Progress", () => {
  const { p } = panel(true), card = { ...ready(), issues: [], flow: null };
  card.status = { ...card.status, ci: { ...card.status.ci, checks: [], total: 0 } }; // as the tracker gives it
  card.pr = { ...card.pr, files: [], changedFiles: 0, additions: 0, deletions: 0, body: "" };
  Object.assign(p, { logBlock: () => null, linearKeyOf: () => null, filesOpen: () => false, issueData: new Map() });
  const body = find(p.detail(card, t), "detail");
  const at = (label) => body.kids.findIndex((k) => text(k).trim() === label || text(k?.kids?.[0]).trim() === label);
  const progress = at("Progress"), merge = at("Merge");
  assert.ok(progress >= 0 && merge > progress, `Merge (${merge}) comes after Progress (${progress})`);
  assert.equal(merge, progress + 2, "straight after the timeline");
});
