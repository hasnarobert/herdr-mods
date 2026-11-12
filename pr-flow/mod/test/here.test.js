// The PRs panel follows the focused terminal's repository, as the CI panel does (2026-11-10).
import test from "node:test";
import assert from "node:assert/strict";
import { associatedPr, focusFolder, inRepo, parseHead, sameRepo } from "../here.js";

const spaceList = [{ id: "s1", machine: null, folder: "/home/me/repos/orchard", tabs: [{ id: "t1" }, { id: "t2" }] },
  { id: "s2", machine: "box", folder: "/srv/api", tabs: [{ id: "t3" }] }];
const paneList = [
  { pane: "p1", tab: "t1", cwd: "/home/me/repos/orchard/web" },
  { pane: "m1", tab: "t1", cwd: null }, // a mod pane: no folder of its own
  { pane: "p2", tab: "t2", cwd: "/home/me/repos/orchard" },
  { pane: "p3", tab: "t3", cwd: "/srv/api" },
];

test("the folder is the focused terminal's, else its tab's, else its space's, else the last one", () => {
  assert.deepEqual(focusFolder({ focus: { space: "s1", tab: "t1", pane: "p1" }, spaceList, paneList }), { cwd: "/home/me/repos/orchard/web", on: null, found: true });
  assert.deepEqual(focusFolder({ focus: { space: "s1", tab: "t1", pane: "m1" }, spaceList, paneList }).cwd, "/home/me/repos/orchard/web", "a mod pane: a terminal in its tab");
  assert.deepEqual(focusFolder({ focus: { space: "s1", tab: "t9", pane: null }, spaceList, paneList }).cwd, "/home/me/repos/orchard/web", "nothing in the tab: the space's");
  assert.deepEqual(focusFolder({ focus: { space: "s2", tab: "t3", pane: "p3" }, spaceList, paneList }), { cwd: "/srv/api", on: "box", found: true }, "another machine");
  const none = focusFolder({ focus: null, spaceList: [], paneList: [], last: "/home/me/repos/orchard" });
  assert.deepEqual(none, { cwd: "/home/me/repos/orchard", on: null, found: false }, "nothing focused: the last folder, not a new find");
});

test("only the current repository's PRs, whatever the case of its name", () => {
  const cards = [{ url: "a", repo: "acme/orchard" }, { url: "b", repo: "acme/shop-api" }, { url: "c", repo: "Acme/Orchard" }];
  assert.deepEqual(inRepo(cards, "acme/orchard").map((c) => c.url), ["a", "c"]);
  assert.deepEqual(inRepo(cards, null), [], "not a GitHub repository: nothing");
  assert.equal(sameRepo("acme/orchard", "ACME/orchard"), true);
  assert.equal(sameRepo(null, null), false);
});

// Opening the panel shows the PR of the branch the focused terminal is on (the user's ask, 2026-11-12).
const pr = (number, o = {}) => ({ url: `https://github.com/acme/orchard/pull/${number}`, repo: "acme/orchard", number, branch: o.branch ?? "orc-7",
  pr: o.loading ? undefined : { state: "OPEN", headRefName: o.branch ?? "orc-7", headRefOid: "aaa", ...o.pr } });

test("parseHead: the tip and the branch, from git rev-parse HEAD --abbrev-ref HEAD", () => {
  assert.deepEqual(parseHead("f8f28cda\norc-7\n"), { oid: "f8f28cda", branch: "orc-7" });
  assert.deepEqual(parseHead("f8f28cda\nHEAD\n"), { oid: "f8f28cda", branch: null }, "detached: no branch");
  assert.equal(parseHead(""), null);
});

test("associatedPr: the open PR whose head is the branch you're on", () => {
  const cards = [pr(8, { branch: "orc-8" }), pr(7)];
  assert.equal(associatedPr(cards, { branch: "orc-7", oid: "zzz" })?.number, 7);
  assert.equal(associatedPr(cards, { branch: "develop", oid: "zzz" }), null, "no PR from this branch: none");
  assert.equal(associatedPr(cards, { branch: null, oid: "zzz" }), null, "detached HEAD: none");
  assert.equal(associatedPr(cards, null), null, "not known yet: none");
  assert.equal(associatedPr([], { branch: "orc-7" }), null);
});

test("associatedPr: one still loading counts, by the branch it was found on", () => {
  assert.equal(associatedPr([pr(7, { loading: true })], { branch: "orc-7", oid: "zzz" })?.number, 7);
});

test("associatedPr: a merged or closed PR only while the branch's tip is still its head", () => {
  const merged = pr(7, { pr: { state: "MERGED", headRefOid: "aaa" } });
  assert.equal(associatedPr([merged], { branch: "orc-7", oid: "aaa" })?.number, 7, "a finished worktree");
  assert.equal(associatedPr([merged], { branch: "orc-7", oid: "bbb" }), null, "the branch moved on (develop's old release PR)");
  const open = pr(9, { pr: { headRefOid: "ccc" } });
  assert.equal(associatedPr([merged, open], { branch: "orc-7", oid: "aaa" })?.number, 9, "an open one first");
});
