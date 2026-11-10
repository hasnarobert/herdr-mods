// The PRs panel follows the focused terminal's repository, as the CI panel does (2026-11-10).
import test from "node:test";
import assert from "node:assert/strict";
import { focusFolder, inRepo, sameRepo } from "../here.js";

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
