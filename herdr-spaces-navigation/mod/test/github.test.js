// Tests for cards/github.js: the PR and CI rows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { branchesQuery, parseBranches, prRow, ciRow } from "../cards/github.js";

test("one query per repository, each branch as aliases, strings escaped", () => {
  const q = branchesQuery("acme", "orchard", ["orc-113", 'we"ird']);
  assert.match(q, /repository\(owner: "acme", name: "orchard"\)/);
  assert.match(q, /b0: ref\(qualifiedName: "refs\/heads\/orc-113"\)/);
  assert.match(q, /p0: pullRequests\(headRefName: "orc-113", first: 1, states: \[OPEN, MERGED, CLOSED\], orderBy: \{field: CREATED_AT, direction: DESC\}\)/);
  assert.match(q, /b1: ref\(qualifiedName: "refs\/heads\/we\\"ird"\)/);
  assert.match(q, /statusCheckRollup/);
  assert.match(q, /headRefOid/);
});

const pr = (o = {}) => ({ number: 482, title: "Requirements for the import flow", url: "https://github.com/acme/orchard/pull/482", state: "OPEN", isDraft: false, reviewDecision: null, mergeable: "MERGEABLE", headRefOid: "abc", ...o });

test("parseBranches: each branch's PR and its tip's checks, normalised", () => {
  const data = { data: { repository: {
    b0: { target: { oid: "abc", statusCheckRollup: { contexts: { nodes: [
      { __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "SUCCESS" },
      { __typename: "CheckRun", name: "test", status: "IN_PROGRESS", conclusion: null },
      { __typename: "CheckRun", name: "lint", status: "QUEUED", conclusion: null },
      { __typename: "StatusContext", context: "vercel", state: "PENDING" },
      { __typename: "CheckRun", name: "docs", status: "COMPLETED", conclusion: "SKIPPED" },
    ] } } } },
    p0: { nodes: [pr()] },
    b1: null,
    p1: { nodes: [] },
  } } };
  const out = parseBranches(data, ["orc-113", "gone"]);
  assert.equal(out["orc-113"].oid, "abc");
  assert.deepEqual(out["orc-113"].checks.map((c) => [c.name, c.phase]), [["build", "passed"], ["test", "running"], ["lint", "queued"], ["vercel", "running"], ["docs", "skipped"]]);
  assert.equal(out["orc-113"].pr.number, 482);
  assert.equal(out.gone.checks, null);
  assert.equal(out.gone.pr, null);
});

test("parseBranches: a commit with no checks has an empty list; nothing readable is empty", () => {
  const out = parseBranches({ data: { repository: { b0: { target: { oid: "x", statusCheckRollup: null } }, p0: { nodes: [] } } } }, ["a"]);
  assert.deepEqual(out.a.checks, []);
  assert.deepEqual(parseBranches(null, ["a"]), {});
});

const view = (row) => ({ icon: row.icon, iconTone: row.iconTone, prefix: row.prefix, lead: row.lead, tag: row.tag.parts.map((p) => p.text).join(""), tone: row.tag.tone });

test("PR row: draft, open, approved, changes requested, conflicts", () => {
  assert.deepEqual(view(prRow(pr({ isDraft: true }))), { icon: "pr-draft", iconTone: "muted", prefix: "#482", lead: "Requirements for the import flow", tag: "Draft", tone: "muted" });
  assert.deepEqual(view(prRow(pr())), { icon: "pr", iconTone: "green", prefix: "#482", lead: "Requirements for the import flow", tag: "Open", tone: "green" });
  assert.equal(view(prRow(pr({ reviewDecision: "APPROVED" }))).tag, "Approved");
  assert.deepEqual(view(prRow(pr({ reviewDecision: "CHANGES_REQUESTED" }))), { icon: "pr", iconTone: "red", prefix: "#482", lead: "Requirements for the import flow", tag: "Changes", tone: "red" });
  assert.deepEqual(view(prRow(pr({ mergeable: "CONFLICTING" }))), { icon: "pr", iconTone: "red", prefix: "#482", lead: "Requirements for the import flow", tag: "Conflicts", tone: "red" });
  // A draft stays a draft whatever else is true of it.
  assert.equal(view(prRow(pr({ isDraft: true, mergeable: "CONFLICTING" }))).tag, "Draft");
  assert.equal(prRow(pr()).url, "https://github.com/acme/orchard/pull/482");
  assert.equal(prRow(null), null);
});

test("PR row: merged and closed", () => {
  assert.deepEqual(view(prRow(pr({ state: "MERGED" }))), { icon: "pr-merged", iconTone: "purple", prefix: "#482", lead: "Requirements for the import flow", tag: "Merged", tone: "purple" });
  assert.deepEqual(view(prRow(pr({ state: "CLOSED" }))), { icon: "pr-closed", iconTone: "red", prefix: "#482", lead: "Requirements for the import flow", tag: "Closed", tone: "muted" });
});

const c = (name, phase) => ({ name, phase });

test("CI row: running counts finished checks out of all but skipped ones", () => {
  const row = ciRow([c("a", "passed"), c("b", "passed"), c("c", "running"), c("d", "queued"), c("e", "queued"), c("f", "skipped")]);
  assert.deepEqual(view(row), { icon: "run", iconTone: "yellow", prefix: "CI", lead: "2 of 5 checks", tag: "Running", tone: "yellow" });
});

test("CI row: passed, failed (first failure and how many more), queued, cancelled", () => {
  assert.deepEqual(view(ciRow([c("a", "passed"), c("b", "passed"), c("x", "skipped")])), { icon: "ok", iconTone: "green", prefix: "CI", lead: "2 checks", tag: "Passed", tone: "green" });
  const failed = ciRow([c("build", "passed"), c("migrate-db", "failed"), c("e2e", "failed"), c("lint", "running")]);
  assert.deepEqual(view(failed), { icon: "fail", iconTone: "red", prefix: "CI", lead: "migrate-db", tag: "Failed", tone: "red" });
  assert.equal(failed.suffix, "+1");
  assert.equal(ciRow([c("only", "failed")]).suffix, null);
  assert.deepEqual(view(ciRow([c("a", "queued"), c("b", "queued")])), { icon: "queued", iconTone: "muted", prefix: "CI", lead: "waiting for a runner", tag: "Queued", tone: "muted" });
  assert.deepEqual(view(ciRow([c("build", "cancelled"), c("lint", "passed")])), { icon: "cancel", iconTone: "muted", prefix: "CI", lead: "build", tag: "Cancelled", tone: "muted" });
  assert.equal(ciRow([c("one", "passed")]).lead, "1 check");
});

test("CI row: none when there are no checks, or only skipped ones count as passed", () => {
  assert.equal(ciRow(null), null);
  assert.equal(ciRow([]), null);
  assert.equal(view(ciRow([c("a", "skipped")])).tag, "Passed");
});

// The card's CI chip (design C2, 2026-12-16) says it in a few words, in the row's colour.
test("CI chip: how many passed, how far the run is, how many failed", () => {
  assert.equal(ciRow([c("a", "passed"), c("b", "passed"), c("x", "skipped")]).chip, "2 passed");
  assert.equal(ciRow([c("a", "passed"), c("b", "running"), c("c", "queued")]).chip, "1 of 3");
  assert.equal(ciRow([c("a", "failed"), c("b", "failed"), c("c", "passed")]).chip, "2 failed");
  assert.equal(ciRow([c("a", "queued"), c("b", "queued")]).chip, "queued");
  assert.equal(ciRow([c("a", "cancelled"), c("b", "passed")]).chip, "cancelled");
});
