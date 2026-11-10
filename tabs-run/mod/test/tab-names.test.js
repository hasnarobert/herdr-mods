// Tests for tab-names.js, the automatic tab names. Run from the mod folder: node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanTitle, folderName, pickName, nextState, RESEND_MS, GONE_MS } from "../tab-names.js";

// Panes as panes() gives them (only the fields the naming reads).
let n = 0;
const shell = (tab, cwd, title = "zsh") => ({ pane: `p${++n}`, terminal: `t${n}`, tab, title, cwd, app: null, program: { key: "shell", name: "zsh", shell: true, agent: false } });
const claude = (tab, title = "✳ Claude Code") => ({ pane: `p${++n}`, terminal: `t${n}`, tab, title, cwd: "/home/robert/repos/bloom", app: "claude-code", program: { key: "claude", name: "Claude Code", shell: false, agent: true } });
const program = (tab, key, name, title = "", app = null) => ({ pane: `p${++n}`, terminal: `t${n}`, tab, title, cwd: "/home/robert/repos/bloom", app, program: { key, name, shell: false, agent: false } });
const modPane = (tab) => ({ pane: `p${++n}`, terminal: null, mod: "files", tab, title: "files" });
const tab = (id, name, named = true) => ({ id, name, named });

// One run of the naming, with renames recorded (and failing for the ids in `fail`).
function step({ tabs, panes, notes = {}, now = 100000, fail = [] }) {
  const sent = [];
  const r = nextState({ tabs, panes, notes, now, rename: (id, name) => { if (fail.includes(id)) throw new Error(`no ${id}`); sent.push([id, name]); return true; } });
  return { ...r, sent };
}

test("a shell is named after its last folder, home is ~", () => {
  assert.equal(folderName("/home/robert/repos/acme-api"), "acme-api");
  assert.equal(folderName("/home/robert/repos/acme-api/"), "acme-api");
  assert.equal(folderName("/home/robert"), "~");
  assert.equal(folderName("/root"), "~");
  assert.equal(folderName("/Users/ana"), "~");
  assert.equal(folderName("C:\\Users\\ana"), "~");
  assert.equal(folderName("/"), "/");
  assert.equal(folderName("C:\\"), "C:\\");
  assert.equal(folderName("D:\\work\\api"), "api");
  assert.equal(folderName(null), null);
  assert.equal(folderName("  "), null);
});

test("spinner symbols in front of a title are removed", () => {
  assert.equal(cleanTitle("✳ Fix login redirect"), "Fix login redirect");
  assert.equal(cleanTitle("⠂ Fix login redirect"), "Fix login redirect");
  assert.equal(cleanTitle("⠐  Fix login"), "Fix login");
  assert.equal(cleanTitle("· Fix login"), "Fix login");
  assert.equal(cleanTitle("◐ Fix login"), "Fix login");
  assert.equal(cleanTitle("  Fix login  "), "Fix login");
  // A symbol that is part of the name, or in the middle, stays.
  assert.equal(cleanTitle("·dot"), "·dot");
  assert.equal(cleanTitle("Fix ✳ login"), "Fix ✳ login");
  // Nothing but a spinner says nothing.
  assert.equal(cleanTitle("✳"), "");
  assert.equal(cleanTitle("⠂ "), "");
  assert.equal(cleanTitle(undefined), "");
});

test("a program's title wins, else its name, else its app", () => {
  assert.equal(pickName([claude("a", "✳ Fix login redirect")]).name, "Fix login redirect");
  assert.equal(pickName([program("a", "lazygit", "Lazygit", "")]).name, "Lazygit");
  assert.equal(pickName([program("a", "program", "", "", "my-agent")]).name, "my-agent");
  assert.equal(pickName([program("a", "nvim", "Neovim", "main.rs (~/x) - NVIM")]).name, "main.rs (~/x) - NVIM");
});

test("a title that only repeats the program's name counts as no title", () => {
  assert.equal(pickName([claude("a", "✳ Claude Code")]).name, "Claude Code");
  assert.equal(pickName([claude("a", "claude")]).name, "Claude Code");
  assert.equal(pickName([claude("a", "CLAUDE-CODE")]).name, "Claude Code");
  assert.equal(pickName([claude("a", "⠂")]).name, "Claude Code");
});

test("a shell ignores its title, so a program's leftover title doesn't stick", () => {
  assert.equal(pickName([shell("a", "/home/robert/repos/acme-api", "✳ Old topic")]).name, "acme-api");
});

test("in a split tab a title beats a program name beats a folder; the first pane wins a tie", () => {
  assert.equal(pickName([shell("a", "/x/api"), claude("a", "✳ Topic"), program("a", "lazygit", "Lazygit")]).name, "Topic");
  assert.equal(pickName([shell("a", "/x/api"), program("a", "lazygit", "Lazygit")]).name, "Lazygit");
  assert.equal(pickName([shell("a", "/x/api"), shell("a", "/x/web")]).name, "api");
  assert.equal(pickName([claude("a", "✳ First"), claude("a", "✳ Second")]).name, "First");
});

test("panels and empty panes give no name", () => {
  assert.equal(pickName([modPane("a")]).name, null);
  assert.equal(pickName([shell("a", null)]).name, null);
  assert.equal(pickName([]).name, null);
});

test("an unnamed tab is renamed, and waits for Herdr to show the name", () => {
  const r = step({ tabs: [tab("a", "1", false)], panes: [shell("a", "/x/acme-api")] });
  assert.deepEqual(r.sent, [["a", "acme-api"]]);
  assert.equal(r.notes.a.mode, "pending");
  assert.equal(r.changed, true);
});

test("the rename showing up makes the tab automatic", () => {
  const first = step({ tabs: [tab("a", "1", false)], panes: [shell("a", "/x/acme-api")] });
  const r = step({ tabs: [tab("a", "acme-api")], panes: [shell("a", "/x/acme-api")], notes: first.notes });
  assert.deepEqual(r.sent, []);
  assert.deepEqual(r.notes.a, { mode: "auto", applied: "acme-api" });
});

test("nothing is sent or saved while the name is already right", () => {
  const notes = { a: { mode: "auto", applied: "acme-api" } };
  const r = step({ tabs: [tab("a", "acme-api")], panes: [shell("a", "/x/acme-api")], notes });
  assert.deepEqual(r.sent, []);
  assert.equal(r.changed, false);
  assert.deepEqual(r.notes, notes);
});

test("a new title renames an automatic tab, and exiting to the shell brings the folder back", () => {
  const notes = { a: { mode: "auto", applied: "acme-api" } };
  const r = step({ tabs: [tab("a", "acme-api")], panes: [claude("a", "✳ Fix login redirect")], notes });
  assert.deepEqual(r.sent, [["a", "Fix login redirect"]]);
  const back = step({ tabs: [tab("a", "Fix login redirect")], panes: [shell("a", "/x/acme-api", "✳ Fix login redirect")], notes: { a: { mode: "auto", applied: "Fix login redirect" } } });
  assert.deepEqual(back.sent, [["a", "acme-api"]]);
});

test("a rename that hasn't shown up is sent again after 5 s, not before", () => {
  const first = step({ tabs: [tab("a", "1", false)], panes: [shell("a", "/x/api")], now: 1000 });
  const early = step({ tabs: [tab("a", "1", false)], panes: [shell("a", "/x/api")], notes: first.notes, now: 1000 + RESEND_MS - 1 });
  assert.deepEqual(early.sent, []);
  assert.equal(early.changed, false);
  const late = step({ tabs: [tab("a", "1", false)], panes: [shell("a", "/x/api")], notes: first.notes, now: 1000 + RESEND_MS });
  assert.deepEqual(late.sent, [["a", "api"]]);
  assert.equal(late.notes.a.mode, "pending");
});

test("a new name while waiting is sent at once, and the older one landing isn't taken for yours", () => {
  const first = step({ tabs: [tab("a", "1", false)], panes: [claude("a", "✳ Old")], now: 1000 });
  const second = step({ tabs: [tab("a", "1", false)], panes: [claude("a", "✳ New")], notes: first.notes, now: 2000 });
  assert.deepEqual(second.sent, [["a", "New"]]);
  const older = step({ tabs: [tab("a", "Old")], panes: [claude("a", "✳ New")], notes: second.notes, now: 3000 });
  assert.deepEqual(older.sent, []);
  assert.equal(older.notes.a.mode, "pending");
  const landed = step({ tabs: [tab("a", "New")], panes: [claude("a", "✳ New")], notes: older.notes, now: 4000 });
  assert.deepEqual(landed.notes.a, { mode: "auto", applied: "New" });
});

test("a tab you rename keeps your name through title changes", () => {
  const r = step({ tabs: [tab("a", "Mine")], panes: [claude("a", "✳ Topic")], notes: { a: { mode: "auto", applied: "Old topic" } } });
  assert.deepEqual(r.sent, []);
  assert.deepEqual(r.notes.a, { mode: "manual" });
  const later = step({ tabs: [tab("a", "Mine")], panes: [claude("a", "✳ Another topic")], notes: r.notes });
  assert.deepEqual(later.sent, []);
  assert.equal(later.changed, false);
});

test("a rename of yours while one of ours is waiting wins", () => {
  const first = step({ tabs: [tab("a", "1", false)], panes: [claude("a", "✳ Topic")] });
  const r = step({ tabs: [tab("a", "Mine")], panes: [claude("a", "✳ Topic")], notes: first.notes });
  assert.deepEqual(r.sent, []);
  assert.deepEqual(r.notes.a, { mode: "manual" });
});

test("clearing your name hands the tab back", () => {
  const r = step({ tabs: [tab("a", "2", false)], panes: [claude("a", "✳ Topic")], notes: { a: { mode: "manual" } } });
  assert.deepEqual(r.sent, [["a", "Topic"]]);
  assert.equal(r.notes.a.mode, "pending");
});

test("an existing tab named after the program in it is taken over, ignoring capitals", () => {
  for (const name of ["claude", "Claude", "Claude Code", "CLAUDE-CODE"]) {
    const r = step({ tabs: [tab("a", name)], panes: [claude("a", "✳ Fix login")] });
    assert.deepEqual(r.sent, [["a", "Fix login"]], name);
  }
  const git = step({ tabs: [tab("a", "Lazygit")], panes: [program("a", "lazygit", "Lazygit")] });
  assert.deepEqual(git.sent, []);
  assert.deepEqual(git.notes.a, { mode: "auto", applied: "Lazygit" });
});

test("an existing tab with a name of its own stays yours, and no note is kept for it", () => {
  for (const [name, panes] of [["api · dev:up", [shell("a", "/x/api")]], ["ci-test-db-image", [claude("a", "✳ Topic")]], ["Terminal", [shell("a", "/x/api")]]]) {
    const r = step({ tabs: [tab("a", name)], panes });
    assert.deepEqual(r.sent, [], name);
    assert.deepEqual(r.notes, {}, name);
    assert.equal(r.changed, false, name);
  }
});

test("the Vim button's tab, born named Vim, keeps its name whatever nvim does", () => {
  // nvim is Herdr's "nvim" program, named Neovim: "Vim" isn't its name, key or app.
  const nvim = (title) => { const p = program("a", "nvim", "Neovim", title); if (title === null) p.title = p.terminal; return p; };
  for (const panes of [[nvim(null)], [nvim("")], [nvim("main.js (~/repos/bloom) - NVIM")], [nvim("Neovim")], [shell("a", "/home/robert/repos/bloom")]]) {
    const r = step({ tabs: [tab("a", "Vim")], panes });
    assert.deepEqual(r.sent, [], panes[0].title);
    assert.deepEqual(r.notes, {}, panes[0].title);
  }
});

test("a tab named after a program that has exited stays as it is", () => {
  const r = step({ tabs: [tab("a", "Claude")], panes: [shell("a", "/x/api", "✳ Old topic")] });
  assert.deepEqual(r.sent, []);
});

test("a tab started from the + menu is taken over once its program is running", () => {
  const starting = step({ tabs: [tab("a", "Claude Code")], panes: [shell("a", "/x/api")] });
  assert.deepEqual(starting.sent, []);
  const running = step({ tabs: [tab("a", "Claude Code")], panes: [claude("a", "✳ Topic")], notes: starting.notes });
  assert.deepEqual(running.sent, [["a", "Topic"]]);
});

test("a tab whose panes aren't known keeps its note", () => {
  const notes = { away: { mode: "auto", applied: "x" } };
  const r = step({ tabs: [tab("away", "x")], panes: [], notes });
  assert.deepEqual(r.notes, notes);
  assert.equal(r.changed, false);
});

test("a missing tab's note is kept for a week (a machine away, Herdr starting), then dropped", () => {
  const here = tab("here", "1", false);
  const t0 = 1_000_000;
  const missed = step({ tabs: [here], panes: [], notes: { gone: { mode: "manual" } }, now: t0 });
  assert.deepEqual(missed.notes.gone, { mode: "manual", gone: t0 });
  assert.equal(missed.changed, true);
  const still = step({ tabs: [here], panes: [], notes: missed.notes, now: t0 + GONE_MS - 1 });
  assert.equal(still.changed, false);
  const back = step({ tabs: [here, tab("gone", "Mine")], panes: [claude("gone", "✳ Topic")], notes: missed.notes, now: t0 + 1000 });
  assert.deepEqual(back.notes.gone, { mode: "manual" });
  assert.deepEqual(back.sent, []);
  const dropped = step({ tabs: [here], panes: [], notes: missed.notes, now: t0 + GONE_MS });
  assert.equal("gone" in dropped.notes, false);
});

test("with no tabs at all (Herdr loading, herdr-app check) the notes stay as they are", () => {
  const notes = { a: { mode: "auto", applied: "x" } };
  const r = step({ tabs: [], panes: [], notes });
  assert.equal(r.changed, false);
  assert.deepEqual(r.notes, notes);
});

test("a named tab already showing the name it would get is taken over (its note was lost)", () => {
  const r = step({ tabs: [tab("a", "BLO-113 requirements")], panes: [claude("a", "✳ BLO-113 requirements")] });
  assert.deepEqual(r.sent, []);
  assert.deepEqual(r.notes.a, { mode: "auto", applied: "BLO-113 requirements" });
  const later = step({ tabs: [tab("a", "BLO-113 requirements")], panes: [claude("a", "✳ BLO-114")], notes: r.notes });
  assert.deepEqual(later.sent, [["a", "BLO-114"]]);
});

test("a title the shell left (user@host:folder, a path) isn't the program's", () => {
  for (const title of ["robert@omarchy:~/repos/bloom", "robert@omarchy: ~/repos/bloom", "robert@omarchy", "~/repos/bloom", "/home/robert/repos/bloom", "C:\\Users\\ana"]) {
    assert.equal(pickName([program("a", "lazygit", "Lazygit", title)]).name, "Lazygit", title);
  }
  assert.equal(pickName([claude("a", "✳ Fix @mention parsing")]).name, "Fix @mention parsing");
  assert.equal(pickName([claude("a", "✳ Email ana@example.com")]).name, "Email ana@example.com");
});

test("a title that is only the terminal's address (no title was ever set) counts as no title", () => {
  // A program started straight from tab.new {argv} (the Vim button's nvim) before any prompt set
  // a title: Herdr shows the terminal's address ("t3y") in its place.
  const nvim = program("a", "nvim", "Neovim");
  nvim.title = nvim.terminal;
  assert.equal(pickName([nvim]).name, "Neovim");
  const remote = { ...program("a", "nvim", "Neovim"), terminal: "bloom-box/t9k", title: "t9k" };
  assert.equal(pickName([remote]).name, "Neovim");
  assert.equal(pickName([remote, { ...program("a", "nvim", "Neovim"), title: "t9k" }]).name, "t9k", "another terminal's address is a real title");
});

test("a tab with only a panel, or nothing to name it by, is never renamed", () => {
  const r = step({ tabs: [tab("a", "1", false), tab("b", "2", false)], panes: [modPane("a"), shell("b", null)] });
  assert.deepEqual(r.sent, []);
});

test("a failed rename leaves the tab automatic and the others still go", () => {
  const r = step({ tabs: [tab("a", "1", false), tab("b", "2", false)], panes: [shell("a", "/x/api"), shell("b", "/x/web")], fail: ["a"] });
  assert.deepEqual(r.sent, [["b", "web"]]);
  assert.deepEqual(r.notes.a, { mode: "auto", applied: null });
  assert.equal(r.notes.b.mode, "pending");
  assert.equal(r.errors.length, 1);
});

test("a note it can't read counts as none", () => {
  const r = step({ tabs: [tab("a", "1", false)], panes: [shell("a", "/x/api")], notes: { a: "api", b: null } });
  assert.deepEqual(r.sent, [["a", "api"]]);
  assert.equal("b" in r.notes, false);
});

test("the notes passed in are not changed", () => {
  const notes = { a: { mode: "auto", applied: "old" } };
  const frozen = JSON.stringify(notes);
  step({ tabs: [tab("a", "old")], panes: [shell("a", "/x/api")], notes });
  assert.equal(JSON.stringify(notes), frozen);
});
