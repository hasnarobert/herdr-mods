// Spaces as cards (the user's design "C2", chosen from browser mockups on 2026-12-16): every space
// is a card holding its agent cards; its name in its colour, no letter tile, no repo or branch;
// the space you're in outlined; 12 px between cards. Folders (Work, Personal) are headings with no
// tile: the chevron, the name, a thin rule, + and the count, 14 px above the next one; they fold.
import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, textOf, THEME } from "./harness/index.js";

const claude = { key: "claude", name: "Claude Code", agent: true, icon: "icons/claude.svg", tint: false };
const tab = (id, o = {}) => ({ id, index: 1, name: id, named: true, active: false, status: "idle", panes: 1, zoomed: false, settled: false, settled_at: null, changed_at: Date.now(), working_since: null, ...o });
const space = (id, name, tabs, o = {}) => ({ id, index: 1, name, named: true, folder: "/r/orchard", machine: null, active: false, status: "idle", tabs, ...o });
const pane = (n, tabId, status = "idle") => ({ pane: `p${n}`, terminal: `t${n}`, tab: tabId, cwd: "/r/orchard", status, app: "claude-code", program: claude, focused: false });

function setup() {
  const spacesList = [
    space("s1", "Alerts", [tab("a1", { active: true })], { active: true }),
    space("s2", "Shop", [tab("b1", { active: true, status: "working" }), tab("b2", { status: "done" }), tab("b3")], { status: "working" }),
    space("s3", "Notes", [tab("c1", { status: "done" })], { status: "done" }),
  ];
  const panesList = [pane(1, "a1"), pane(2, "b1", "working"), pane(3, "b2", "done"), pane(4, "c1", "done"), pane(5, "b3")];
  const sharedState = {
    "space-folders": { "": { list: [{ id: "f1", name: "Work", folded: false }, { id: "f2", name: "Personal", folded: false }], of: { s1: "f1", s2: "f1", s3: "f2" }, at: 1 } },
    "space.colors": { s1: "ansi5", s2: "#e5534b", s3: "ansi2" },
  };
  return harness({ spacesList, panesList, sharedState });
}

const kids = (n) => (n.children ?? []).filter((c) => c && typeof c === "object").map((c) => c.__data ?? c);
const all = (n) => [n, ...kids(n).flatMap(all)];
const ids = (n) => all(n).map((x) => x.id).filter(Boolean);
const srcs = (n) => all(n).map((x) => x.src).filter(Boolean);
const lum = (hex) => { const n = parseInt(String(hex).slice(1, 7), 16); return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114; };
const named = (n, text) => all(n).find((x) => (x.children ?? []).includes(text));

test("every space is a card holding its agents' cards: its name in its colour, no letter tile, no repo or branch", async () => {
  const h = setup();
  await h.start();
  h.render();
  const card = h.byId("space-card-s1");
  assert.ok(card, "Alerts is a card");
  assert.ok(ids(card).includes("space-s1"), "its heading is in it");
  assert.ok(ids(card).includes("card-a1"), "so is its agent's card");
  assert.ok(ids(h.byId("space-card-s2")).includes("card-b1") && ids(h.byId("space-card-s2")).includes("card-b2"));
  const head = h.byId("space-s1");
  assert.match(textOf(head), /^\s*Alerts\b/, "the name comes first: no letter tile before it");
  assert.deepEqual(named(head, "Alerts").calls.text_color, ["#8b7cf6"], "the name in the space's colour (ansi5)");
  assert.deepEqual(named(h.byId("space-s2"), "Shop").calls.text_color, ["#e5534b"], "a picked hex colour too");
  assert.ok(named(head, "Alerts").calls.font_semibold, "and a little heavier");
  assert.doesNotMatch(textOf(head), /orchard|develop/, "no repo or branch");
});

test("the space you're in has the outline; the others a quiet border; 12 px between cards", async () => {
  const h = setup();
  await h.start();
  h.render();
  const on = h.byId("space-card-s1"), off = h.byId("space-card-s2");
  for (const c of [on, off]) {
    assert.ok(c.calls.border_1, "a border on every card, so nothing shifts as the selection moves");
    assert.deepEqual(c.calls.rounded, [10]);
    assert.deepEqual(c.calls.mb, [12]);
  }
  assert.ok(lum(on.calls.border_color[0]) - lum(off.calls.border_color[0]) >= 15, `outlined: ${on.calls.border_color[0]} vs ${off.calls.border_color[0]}`);
  assert.ok(lum(off.calls.border_color[0]) > lum(off.calls.bg[0]), "the others' border still shows");
  assert.ok(lum(off.calls.bg[0]) > lum(THEME.chrome), "a card stands off the sidebar");
});

test("a folded space shows one mark per agent instead of its cards", async () => {
  const h = setup();
  await h.start();
  h.render();
  h.click("space-tabs-s2");
  h.render();
  const card = h.byId("space-card-s2");
  assert.ok(!ids(card).includes("card-b1") && !ids(card).includes("card-b2"), "its cards are folded away");
  assert.ok(!srcs(h.byId("space-s2")).includes("mods/workspace-chrome/spinner.svg"), "no spinning wheel");
  const working = all(h.byId("space-s2")).find((x) => x.calls.bg?.[0] === THEME.working);
  assert.ok(working, "the working agent: a dot in the working colour");
  const marks = all(h.byId("space-s2")).filter((x) => [THEME.working, THEME.done].includes(x.calls.bg?.[0]) || x.calls.border_color?.[0] === THEME.idle);
  assert.equal(marks.length, 3, "working, done and idle: one mark each");
  for (const m of marks) assert.deepEqual(m.calls.size, [9], "every mark the same 9 px circle");
  assert.deepEqual(working.calls.loop, ["opacity", { from: 1, to: 0.25, period: 2200 }], "breathing, as the card's state bar does");
  assert.ok(all(h.byId("space-s2")).some((x) => x.calls.bg?.[0] === THEME.done), "the finished one: a dot in the done colour");
  assert.ok(all(h.byId("space-s2")).some((x) => x.calls.border_color?.[0] === THEME.idle && !x.calls.bg), "the idle one: a ring");
  assert.ok(srcs(h.byId("space-s2")).includes("mods/workspace-chrome/chevron-right.svg"));
});

test("Work and Personal are headings: the chevron, the name, a rule, + and the count; no folder tile", async () => {
  const h = setup();
  await h.start();
  h.render();
  const work = h.byId("folder-f1"), personal = h.byId("folder-f2");
  assert.ok(!srcs(work).includes("mods/workspace-chrome/folder.svg"), "no folder tile");
  assert.equal(kids(work)[0].src, "mods/workspace-chrome/chevron-down.svg", "the chevron comes first");
  assert.match(textOf(work), /Work\s+\+\s+2/);
  assert.ok(all(work).some((x) => x.calls.h?.[0] === 1 && x.calls.flex_1), "a thin rule runs to the + and the count");
  assert.equal(work.calls.mt, undefined, "the first heading sits at the top");
  assert.deepEqual(personal.calls.mt, [14], "the next one 14 px below the cards above");
  assert.deepEqual(work.calls.mb, [6], "6 px above its first card");
});

test("a heading still folds its spaces away, its chevron turned", async () => {
  const h = setup();
  await h.start();
  h.render();
  h.click("folder-f1");
  h.render();
  assert.ok(!h.ids().includes("space-card-s1") && !h.ids().includes("space-card-s2"), "Work's spaces are folded away");
  assert.ok(h.ids().includes("space-card-s3"), "Personal's stay");
  assert.equal(kids(h.byId("folder-f1"))[0].src, "mods/workspace-chrome/chevron-right.svg");
  const work = h.byId("folder-f1");
  assert.ok(!srcs(work).includes("mods/workspace-chrome/spinner.svg"), "folded, Shop's working agent shows no spinning wheel");
  const dot = all(work).find((x) => x.calls.bg?.[0] === THEME.working);
  assert.ok(dot, "but a dot in the working colour");
  assert.deepEqual(dot.calls.size, [9], "the same size as a space's marks");
  assert.deepEqual(dot.calls.loop, ["opacity", { from: 1, to: 0.25, period: 2200 }], "breathing");
});

test("a folded heading whose space is done shows a 9 px dot in the done colour, not a text glyph", async () => {
  const h = setup();
  await h.start();
  h.render();
  h.click("folder-f2");
  h.render();
  const personal = h.byId("folder-f2");
  assert.ok(!textOf(personal).includes("●"), "no text glyph");
  const dot = all(personal).find((x) => x.calls.bg?.[0] === THEME.done);
  assert.ok(dot, "a dot in the done colour");
  assert.deepEqual(dot.calls.size, [9]);
});

test("Work and Personal's menu has no colours: New space here, Edit folder…, Delete folder", async () => {
  const h = setup();
  await h.start();
  h.render();
  h.click("folder-f1", "on_mouse_down:right");
  const popup = h.state.overlays.at(-1);
  assert.deepEqual(popup.props, { folderMenu: "f1", machine: null });
  assert.equal(popup.height, 104, "sized to its three items: 3 × 30 + gaps, padding and the frame");

  const m = setup();
  globalThis.__herdr.props = () => ({ ...popup.props, overlay: "overlay-1" });
  await m.start();
  m.render();
  const menu = m.byId("folder-menu");
  assert.ok(menu, "the folder menu");
  assert.ok(!ids(menu).some((x) => x.startsWith("folder-color")), "no colour dots");
  assert.deepEqual(kids(menu).map((x) => x.id), ["folder-space", "folder-edit", "folder-delete"]);
  assert.match(textOf(menu), /New space here\s*Edit folder…\s*Delete folder/);
});

test("folding leaves the list where you scrolled it: one scroll handle for the view's life, under a fixed id", async () => {
  const h = setup();
  await h.start();
  h.render();
  const list = h.byId("spaces-list");
  assert.ok(list, "the scroll area is named, so its identity doesn't hang on its place in the tree");
  assert.ok(list.calls.overflow_y_scrollbar, "and it still scrolls with a bar");
  const handle = list.calls.track_scroll?.[0];
  assert.ok(handle, "its position lives in a handle the view keeps");
  h.click("folder-f1");
  h.render();
  h.click("folder-f1");
  h.render();
  h.click("space-tabs-s3");
  h.render();
  assert.equal(h.byId("spaces-list").calls.track_scroll?.[0], handle, "the same handle after folding, so the same position");
  assert.equal(handle.jumps, 0, "nothing scrolls the list but you");
});
