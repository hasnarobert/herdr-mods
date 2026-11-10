// Tests for nvim.js, the nvim button's folder. Run from the mod folder: node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { nvimFolder, nvimTab } from "../nvim.js";

// focused(), panes() and the active space as Herdr gives them (only the fields read).
const term = (pane, tab, cwd, focused = false) => ({ pane, terminal: `t-${pane}`, tab, cwd, focused });
const modPane = (pane, tab, focused = false) => ({ pane, terminal: null, mod: "files", tab, cwd: null, focused });
const space = { id: "s1", folder: "/home/me/repos/space", tabs: [{ id: "tab1", active: true }, { id: "tab2", active: false }] };
const panes = [term("p1", "tab1", "/home/me/repos/api"), term("p2", "tab1", "/home/me/repos/web", true), term("p3", "tab2", "/home/me/repos/other")];

test("the focused terminal's folder", () => {
  const focus = { space: "s1", tab: "tab1", pane: "p1", terminal: "t-p1", cwd: "/home/me/repos/api" };
  assert.equal(nvimFolder({ focus, last: null, panes, space }), "/home/me/repos/api");
});

test("a focused agent block (no pane) counts like a terminal", () => {
  const focus = { space: "s1", tab: "tab1", pane: null, terminal: "t-agent", cwd: "/home/me/repos/agent" };
  assert.equal(nvimFolder({ focus, last: null, panes, space }), "/home/me/repos/agent");
});

test("while a panel holds the keyboard, the terminal last focused in the same tab", () => {
  const focus = { space: "s1", tab: "tab1", pane: null, terminal: null, cwd: null };
  const last = { space: "s1", tab: "tab1", pane: "p1", terminal: "t-p1", cwd: "/home/me/repos/api" };
  assert.equal(nvimFolder({ focus, last, panes, space }), "/home/me/repos/api");
});

test("a last focus in another tab or space is not used: the tab's focused terminal is", () => {
  const focus = { space: "s1", tab: "tab1", pane: null, terminal: null, cwd: null };
  assert.equal(nvimFolder({ focus, last: { space: "s1", tab: "tab2", cwd: "/home/me/repos/other" }, panes, space }), "/home/me/repos/web");
  assert.equal(nvimFolder({ focus, last: { space: "s2", tab: "tab1", cwd: "/elsewhere" }, panes, space }), "/home/me/repos/web");
});

test("a mod pane focused: a terminal in its tab, the focused one first", () => {
  const focus = { space: "s1", tab: "tab1", pane: "m1", terminal: null, cwd: null };
  const withMod = [modPane("m1", "tab1", true), ...panes];
  assert.equal(nvimFolder({ focus, last: null, panes: withMod, space }), "/home/me/repos/web");
  const unfocused = [modPane("m1", "tab1", true), term("p1", "tab1", "/home/me/repos/api")];
  assert.equal(nvimFolder({ focus, last: null, panes: unfocused, space }), "/home/me/repos/api");
});

test("no terminal with a folder: the space's folder, else none", () => {
  const focus = { space: "s1", tab: "tab1", pane: "m1", terminal: null, cwd: null };
  assert.equal(nvimFolder({ focus, last: null, panes: [modPane("m1", "tab1", true)], space }), "/home/me/repos/space");
  assert.equal(nvimFolder({ focus: null, last: null, panes: [], space: { id: "s1", folder: null, tabs: [] } }), null);
  assert.equal(nvimFolder({ focus: null, last: null, panes: [], space: null }), null);
});

test("nothing focused: the active tab of the active space", () => {
  assert.equal(nvimFolder({ focus: null, last: null, panes, space }), "/home/me/repos/web");
});

// "exec": quitting nvim closes its tab. Herdr runs argv as bash -lic '...; "$@"; exec "$0" -i'
// bash <argv>, so a program that exits normally leaves a shell behind; with "exec" first, that
// shell becomes nvim (after .bashrc, so the same PATH), and when nvim ends the terminal ends.
test("the tab: born named Vim, running nvim in place of its shell, in the folder when there is one", () => {
  assert.deepEqual(nvimTab("/home/me/repos/api"), { name: "Vim", argv: ["exec", "nvim"], folder: "/home/me/repos/api" });
  assert.deepEqual(nvimTab(null), { name: "Vim", argv: ["exec", "nvim"] });
});
