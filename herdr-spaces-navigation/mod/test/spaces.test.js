// Space rows and worktrees (the user's ask, 2026-12-15): a space is never moved under another
// space's row because an agent in it works in a worktree. Every space keeps its place in Herdr's
// order, so dragging moves it. Since design C2 (2026-12-16) a space's card shows no repo or branch
// at all: the user's agents each work in their own worktree, so one space-wide branch says nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, textOf } from "./harness/index.js";
import { repoPlace } from "../logic.js";

const claude = { key: "claude", name: "Claude Code", agent: true, icon: "icons/claude.svg", tint: false };
const tab = (id, o = {}) => ({ id, index: 1, name: id, named: true, active: false, status: "idle", panes: 1, zoomed: false, settled: false, settled_at: null, changed_at: Date.now(), working_since: null, ...o });
const space = (id, name, tabs, o = {}) => ({ id, index: 1, name, named: true, folder: "/r/orchard", machine: null, active: false, status: "idle", tabs, ...o });
const pane = (n, tabId, cwd) => ({ pane: `p${n}`, terminal: `t${n}`, tab: tabId, cwd, status: "idle", app: "claude-code", program: claude, focused: false });

const MAIN = "/r/orchard", TREE = "/r/orchard/.claude/worktrees/orc-12", TREE2 = "/r/orchard/.claude/worktrees/orc-13";
const key = (path) => JSON.stringify([null, path]);
const info = (name, branch, linked) => ({ name, branch, ahead: 0, behind: 0, repo: JSON.stringify([null, `/r/${name}/.git`]), linked });

// Alerts (on orchard's checkout), Shop (another repo), then Various fixes, whose first agent
// works in a worktree of orchard: before, it was drawn under Alerts, above Shop.
function setup({ fixes = [TREE, MAIN] } = {}) {
  const spacesList = [
    space("s1", "Alerts", [tab("a1", { active: true })], { active: true }),
    space("s2", "Shop", [tab("b1", { active: true })], { folder: "/r/shop-api" }),
    space("s3", "Various fixes", fixes.map((_, n) => tab(`v${n + 1}`, { active: n === 0 }))),
  ];
  const panesList = [pane(1, "a1", MAIN), pane(2, "b1", "/r/shop-api"), ...fixes.map((cwd, n) => pane(n + 3, `v${n + 1}`, cwd))];
  const h = harness({ spacesList, panesList });
  return { h, spacesList };
}

// The sidebar's git cache as its looks would leave it.
function know(h) {
  h.mod.git[key(MAIN)] = info("orchard", "develop", false);
  h.mod.git[key(TREE)] = info("orchard", "feature/orc-12", true);
  h.mod.git[key(TREE2)] = info("orchard", "feature/orc-13", true);
  h.mod.git[key("/r/shop-api")] = info("shop-api", "main", false);
}

const rows = (h) => h.ids().filter((id) => /^space-s\d+$/.test(id));
const srcs = (n) => [n.src, ...n.children.filter((c) => c && typeof c === "object").flatMap((c) => srcs(c.__data ?? c))].filter(Boolean);

test("a space whose first agent works in a worktree keeps its own card, in Herdr's order", async () => {
  const { h } = setup();
  await h.start();
  know(h);
  h.render();
  assert.deepEqual(rows(h), ["space-s1", "space-s2", "space-s3"], "Various fixes stays below Shop, as Herdr orders them");
  const row = h.byId("space-s3");
  assert.ok(!srcs(row).includes("mods/workspace-chrome/branch.svg"), "no worktree branch glyph");
  assert.match(textOf(row), /^\s*Various fixes\b/, "its name comes first: no letter tile");
});

test("a space's heading names no repo or branch, its checkout's or a worktree's", async () => {
  const { h } = setup();
  await h.start();
  know(h);
  h.render();
  const text = textOf(h.byId("space-s3"));
  assert.doesNotMatch(text, /orchard|develop|orc-12/);
});

test("a space whose terminals are all in worktrees is a card of its own too, with no branch", async () => {
  const { h } = setup({ fixes: [TREE, TREE2] });
  await h.start();
  know(h);
  h.render();
  assert.deepEqual(rows(h), ["space-s1", "space-s2", "space-s3"]);
  assert.ok(!srcs(h.byId("space-s3")).includes("mods/workspace-chrome/branch.svg"));
  assert.doesNotMatch(textOf(h.byId("space-s3")), /orchard|orc-12/);
});

test("a space dragged above another stays where it was dropped, though its first agent works in a worktree", async () => {
  const { h, spacesList } = setup();
  await h.start();
  know(h);
  h.render();
  h.click("space-s3", "on_mouse_down:left");
  h.click("space-s1", "on_mouse_move");
  h.click("space-s1", "on_mouse_up:left");
  assert.deepEqual(h.state.runs.at(-1), { command: "space.move", args: { id: "s3", index: 1 } });
  spacesList.unshift(...spacesList.splice(2, 1)); // Herdr moves it
  h.render();
  assert.deepEqual(rows(h), ["space-s3", "space-s1", "space-s2"]);
});

test("repoPlace: the first folder not in a worktree; the first while one before it is unknown", () => {
  const s = space("s", "x", [tab("x1"), tab("x2"), tab("x3")]);
  const ps = [pane(1, "x1", TREE), pane(2, "x2", TREE), pane(3, "x2", MAIN), pane(4, "x3", "/r/shop-api"), pane(5, "other", "/elsewhere")];
  const linked = (map) => (p) => map[p];
  assert.equal(repoPlace(s, ps, linked({ [TREE]: true, [MAIN]: false })), MAIN, "worktrees skipped");
  assert.equal(repoPlace(s, ps, linked({ [TREE]: true, [MAIN]: true, "/r/shop-api": null })), "/r/shop-api", "a folder that is no repo isn't a worktree");
  assert.equal(repoPlace(s, ps, linked({ [TREE]: true, [MAIN]: true, "/r/shop-api": true })), TREE, "all worktrees: the first");
  assert.equal(repoPlace(s, ps, linked({ [MAIN]: false })), TREE, "the first not known yet: the first, so it doesn't jump");
  assert.equal(repoPlace(space("e", "e", [tab("e1")], { folder: "/made/here" }), ps, linked({})), "/made/here", "no terminal: where it was made");
});

test("git is asked once about each folder a space works in, so a worktree further down can't stay the pick", async () => {
  const { h, spacesList } = setup({ fixes: [TREE, TREE2, MAIN] });
  await h.start();
  const k = key(TREE2);
  assert.ok(h.mod.due(Date.now(), spacesList, globalThis.__herdr.panes()).has(k), "the second worktree is asked about");
  know(h);
  assert.ok(!h.mod.due(Date.now(), spacesList, globalThis.__herdr.panes()).has(k), "once answered, not again (only the place itself is looked at again)");
});
