// The panel on a real folder (see harness.mjs): what this build changes from upstream's filetree.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { harness, walk, text, THEME } from "./harness.mjs";

// Icon paths are relative to the Herdr home, two folders above this mod.
const HERDR_HOME = fileURLToPath(new URL("../../../", import.meta.url));

function folder(t, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), "filetree-panel-")), root = join(dir, "project"), home = join(dir, "home");
  mkdirSync(root); mkdirSync(home);
  for (const [path, body] of Object.entries(files)) { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, path), body); }
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { root, home };
}
async function panel(t, files, setup) {
  const where = folder(t, files);
  setup?.(where.root);
  const h = harness(where);
  await h.start();
  return h;
}
const rels = h => h.mod.rows().map(r => r.rel);
const key = (h, key, modifiers = {}) => {
  h.state.stopped = false;
  h.byId("filetree").events.on_key_down({ key, modifiers }, h.cx);
};

test("a link to a folder is a folder: it opens and lists what is inside", async t => {
  const h = await panel(t, { "real/inside.txt": "x\n", "file.txt": "y\n" }, root => symlinkSync(join(root, "real"), join(root, "link")));
  const link = h.mod.rows().find(r => r.rel === "link");
  assert.ok(link, "the link is listed");
  assert.equal(link.e.dir, true, "listed as a folder");
  assert.equal(link.e.link, true, "and marked as a link");
  h.mod.press("link", h.cx); await h.drain();
  assert.ok(rels(h).includes("link/inside.txt"), `opened: ${rels(h).join(", ")}`);
});

test("copying a path puts it on the clipboard without a toast", async t => {
  const h = await panel(t, { "file.txt": "y\n" });
  h.mod.press("file.txt", h.cx); h.render();
  key(h, "y");
  assert.equal(h.state.clipboard, "file.txt");
  key(h, "y", { shift: true });
  assert.equal(h.state.clipboard, join(h.mod.root, "file.txt"));
  assert.deepEqual(h.state.toasts, []);
});

test("Super+V and Super+C (Ctrl+Shift+V / C under Omarchy) paste into and copy from the filter box", async t => {
  const h = await panel(t, { "file.txt": "y\n" });
  h.mod.input.focus(); h.render();
  h.state.clipboard = "file";
  key(h, "v", { control: true, shift: true });
  assert.equal(h.mod.input.value(), "file");
  assert.equal(h.state.stopped, true, "the key goes no further");
  h.mod.input.set_value("hello world"); h.mod.input.set_selected_range({ start: 0, end: 5 });
  key(h, "c", { control: true, shift: true });
  assert.equal(h.state.clipboard, "hello");
  assert.equal(h.mod.input.value(), "hello world", "copying leaves the text as it was");
});

test("nothing moves when a row is selected: the footer is always there", async t => {
  const h = await panel(t, { "file.txt": "y\n" });
  const before = h.byId("ft-footer");
  assert.ok(before, "a footer before anything is selected");
  assert.match(text(before), /project/, "showing the folder");
  h.mod.press("file.txt", h.cx); h.render();
  const after = h.byId("ft-footer");
  assert.deepEqual(after.calls.h, before.calls.h, "the same height");
  assert.match(text(after), /file\.txt/, "now showing the selection");
});

test("the entry limit is noted at the end of the list, not as a line under it", async t => {
  const files = Object.fromEntries(Array.from({ length: 2005 }, (_, i) => [`f${i}.txt`, ""]));
  const h = await panel(t, files);
  const note = /first 2000 entries/;
  assert.doesNotMatch(text(h.state.tree), note, "no line outside the list");
  const last = h.rows().at(-1);
  assert.match(text(last), note, "the list's last row says it");
  h.mod.press(h.state.virtual.key(h.state.virtual.count - 1), h.cx);
  assert.equal(h.mod.cursor, "", "the note is not a row you can select");
});

test("it looks like the Linear, PRs, CI and Changes panels", async t => {
  const h = await panel(t, { "file.txt": "y\n" });
  const root = h.byId("filetree");
  assert.equal(root.calls.bg?.[0], THEME.background, "the lighter background");
  assert.deepEqual(root.calls.rounded, [10]);
  assert.ok(root.calls.border_1, "a bordered frame");
  const header = h.byId("ft-header");
  assert.deepEqual(header.calls.h, [42]);
  assert.deepEqual(header.calls.px, [14]);
  assert.match(text(header), /^Files\b/, "titled like its tab-bar button");
  assert.equal(h.nodes.some(n => n.calls.bg?.[0] === THEME.chrome), false, "never the darker chrome colour");
  for (const id of ["ft-up", "ft-follow", "ft-collapse", "ft-options-face"]) {
    const button = h.byId(id);
    assert.ok(button, `${id} is there`);
    assert.deepEqual(button.calls.size, [26], `${id} is a 26 px icon button`);
    assert.ok(walk(button).some(n => n.src?.endsWith(".svg")), `${id} draws an icon, not a text glyph`);
  }
  const view = h.byId("ft-view");
  assert.ok(view, "Tree | Recent is the segmented switch");
  assert.match(text(view), /Tree.*Recent/);
});

test("hidden files and sizes are in a view-options menu", async t => {
  const h = await panel(t, { ".env": "x\n", "file.txt": "y\n" });
  assert.ok(rels(h).includes(".env"), "dotfiles show by default");
  h.byId("ft-options").events.on_open_change(true, h.cx); h.render();
  const hidden = h.byId("ft-opt-hidden"), sizes = h.byId("ft-opt-size");
  assert.ok(hidden && sizes, "both options are in the menu");
  hidden.events.on_click({}, h.cx); h.render();
  assert.equal(rels(h).includes(".env"), false, "dotfiles hidden");
  assert.ok(h.byId("ft-opt-hidden"), "the menu stays open");
  h.byId("ft-opt-size").events.on_click({}, h.cx);
  assert.equal(h.mod.showSize, true);
  assert.deepEqual(JSON.parse(h.state.storage.get("prefs")), { showHidden: false, showSize: true, view: "tree" }, "remembered");
});

test("every icon the panel draws is in its folder", async t => {
  const h = await panel(t, { "dir/a.txt": "x\n", "file.txt": "y\n" });
  h.mod.press("dir", h.cx); await h.drain(); h.render(); h.rows();
  h.byId("ft-options").events.on_open_change(true, h.cx); h.render(); h.rows();
  const seen = new Set(h.nodes.filter(n => n.src && !n.image).map(n => n.src));
  h.mod.show("file.txt", h.cx); await h.drain(); h.render();
  for (const n of h.nodes) if (n.src && !n.image) seen.add(n.src);
  for (const src of ["mods/filetree/at-sign.svg", "mods/filetree/external.svg", "mods/filetree/copy.svg", "mods/filetree/chevron-left.svg", "mods/filetree/locate.svg", "mods/filetree/check.svg"])
    assert.ok(seen.has(src), `${src} is drawn somewhere in this walk`);
  for (const src of seen) assert.ok(existsSync(join(HERDR_HOME, src)), `${src} exists`);
  // The tab bar's button for this panel.
  assert.ok(existsSync(join(HERDR_HOME, "mods/filetree/folder-tree.svg")));
});

test("ui.js is the Changes panel's, apart from the folder its icons come from", () => {
  const ours = readFileSync(new URL("../ui.js", import.meta.url), "utf8");
  const theirs = readFileSync(new URL("../../annotator/ui.js", import.meta.url), "utf8");
  const same = s => s.replace(/^(\/\/.*\n)+/, "").replace(/mods\/(annotator|filetree)\//g, "mods/<mod>/");
  assert.equal(same(ours), same(theirs));
});
