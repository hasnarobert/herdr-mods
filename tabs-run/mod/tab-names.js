// Automatic tab names: each tab is named after what runs in it. The behaviour of
// benjaminsicard/herdr-mods' universal-auto-tabs, for tabs only (spaces are never renamed),
// written fresh here. No Herdr imports, so `node --test test/` runs it; main.js feeds it
// Herdr's live tabs and panes every 3 s and sends the renames it asks for.
//
// The name (the tab's best pane wins, the first one on a tie):
//   3. the title a program sets (Claude Code: the conversation's topic), spinner symbols in
//      front removed. A title that only repeats the program's name doesn't count, nor one the
//      shell left before the program started ("robert@omarchy:~/repos/bloom", a path): a
//      program that sets no title of its own (Lazygit) keeps the shell's. Nor the terminal's own
//      address ("t3y"): Herdr shows it while nothing has set a title, e.g. nvim started by the
//      Vim button (tab.new {argv}) before any prompt ran.
//   2. the program's name ("Claude Code", "Lazygit"), else its app.
//   1. a shell's last folder, ~ at home. A shell's title is ignored: a program that exited
//      leaves its title behind.
//
// Who owns a tab's name: a note per tab id, kept in shared NOTES_KEY (across restarts too):
//   {mode: "auto", applied}   the name follows what runs; `applied`: the last one that showed.
//   {mode: "pending", applied, from: {named, name}, sent: [names], at}
//                             renames went out (Herdr doesn't confirm them): `from` is the tab
//                             before them, the last of `sent` the one wanted, `at` when it went.
//   {mode: "manual"}          someone named it: left alone until the name is cleared.
// - An unnamed tab ("1", "2") is automatic, also once someone clears its name.
// - An automatic tab showing a name other than the one applied was renamed by someone: manual.
// - A named tab with no note is taken over only when its name is the program running in it
//   (its name, key or app, any case: "claude", "Claude", "Claude Code"), or already the name
//   it would get (a lost note). Otherwise it's left alone without a note, so a tab the + menu
//   named is taken over once its program runs.
// - A missing tab's note is kept for GONE_MS (a machine away, Herdr starting), marked `gone`;
//   with no tabs at all (still loading, `herdr-app check`) nothing changes.
// - Pending: the wanted name showing makes the tab automatic. The tab as it was, or showing an
//   earlier sent name, is still waiting: a new wanted name goes at once, the same one again
//   after RESEND_MS. Anything else is someone's rename: manual.

export const NOTES_KEY = "tabs-run.names";
export const RESEND_MS = 5000;
export const GONE_MS = 7 * 86400000;
const SENT_KEPT = 8;

// Titles shells set: "user@host:folder", "user@host", or a folder.
const SHELL_TITLE = /^[\w.-]+@[\w.-]+(:|\s|$)|^~|^\/|^[A-Za-z]:\\/;

// Spinners agents put in front of their titles: braille dots, Claude Code's stars, ◐◑◒◓.
const SPINNER = /[\u2800-\u28ff·✢✳✶✻✽◐-◓]/;
const LEAD = /^[\s\u2800-\u28ff·✢✳✶✻✽◐-◓]+/;

const text = (value) => (typeof value === "string" ? value.trim() : "");

/** A program's title without the spinner in front: "✳ Fix login" → "Fix login"; "✳" → "". */
export function cleanTitle(value) {
  const title = text(value);
  const lead = title.match(LEAD)?.[0] ?? "";
  if (!SPINNER.test(lead)) return title;
  if (lead.length === title.length) return "";
  // A symbol stuck to a word is part of the name ("·dot").
  return /\s$/.test(lead) ? title.slice(lead.length) : title;
}

/** A shell's name: its last folder; ~ for a home folder, / or C:\ for a root; null without one. */
export function folderName(value) {
  const cwd = text(value);
  if (!cwd) return null;
  const path = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
  if (/^(\/home\/[^/]+|\/Users\/[^/]+|\/root)$/.test(path) || /^[a-z]:\/Users\/[^/]+$/i.test(path)) return "~";
  if (!path) return "/";
  if (/^[a-z]:$/i.test(path)) return `${path}\\`;
  return path.split("/").pop();
}

/**
 * A tab's automatic name from its panes (panes() entries of that tab), or null when nothing
 * names it; `own`: the names, keys and apps of what runs in it, lowercase (for the takeover).
 */
export function pickName(tabPanes) {
  let name = null, rank = 0;
  const own = new Set();
  for (const p of tabPanes) {
    if (!p?.terminal) continue;
    const program = p.program ?? {};
    const display = text(program.name);
    const ids = [display, text(program.key), text(p.app)].filter(Boolean).map((s) => s.toLowerCase());
    for (const id of ids) own.add(id);
    let mine, r;
    if (program.shell) {
      mine = folderName(p.cwd); r = 1;
    } else {
      const title = cleanTitle(p.title), address = String(p.terminal);
      const placeholder = title === address || title === address.split("/").pop();
      if (title && !placeholder && !ids.includes(title.toLowerCase()) && !SHELL_TITLE.test(title)) { mine = title; r = 3; }
      else { mine = display || text(p.app) || null; r = 2; }
    }
    if (mine && r > rank) { name = mine; rank = r; }
  }
  return { name, own };
}

// A note as kept, or null for anything else (a hand edit, an older shape).
function readNote(note) {
  if (!note || typeof note !== "object") return null;
  if (note.mode === "manual") return note;
  if (note.mode === "auto" && (typeof note.applied === "string" || note.applied === null)) return note;
  if (note.mode === "pending" && note.from && typeof note.from === "object" && Array.isArray(note.sent)
    && note.sent.length > 0 && typeof note.at === "number") return note;
  return null;
}

const asBefore = (tab, from) => tab.named === from.named && (!tab.named || tab.name === from.name);

// Sends `name` and returns the pending note, or `note` as it was when the rename failed.
function sendName(tab, note, name, now, send) {
  if (!send(tab.id, name)) return note;
  const base = note.mode === "pending" ? note : { applied: note.applied, from: { named: tab.named, name: tab.name }, sent: [] };
  return { mode: "pending", applied: base.applied, from: base.from, sent: [...base.sent.filter((s) => s !== name), name].slice(-SENT_KEPT), at: now };
}

// The tab's next note (null: none, the name is someone's own), sending a rename if it wants one.
function decide(tab, note, pick, now, send) {
  const want = pick.name;
  if (!tab.named && !(note?.mode === "pending" && !note.from.named)) note = { mode: "auto", applied: null };
  if (note?.mode === "pending") {
    const last = note.sent.at(-1);
    if (tab.named && tab.name === last) {
      note = { mode: "auto", applied: last };
    } else if (asBefore(tab, note.from) || (tab.named && note.sent.includes(tab.name))) {
      const name = want ?? last;
      if (name !== last || now - note.at >= RESEND_MS) return sendName(tab, note, name, now, send);
      return note;
    } else {
      return { mode: "manual" };
    }
  }
  if (note?.mode === "manual") return note;
  if (note?.mode === "auto" && tab.named && tab.name !== note.applied) return { mode: "manual" };
  if (!note) {
    if (tab.named && tab.name !== want && !pick.own.has(tab.name.toLowerCase())) return null;
    note = { mode: "auto", applied: tab.named ? tab.name : null };
  }
  if (!want || (tab.named && tab.name === want)) return note;
  return sendName(tab, note, want, now, send);
}

const sameNotes = (a, b) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && JSON.stringify(a[k]) === JSON.stringify(b[k]));
};

/**
 * One round of naming. `tabs`: every tab (spaces().flatMap(s => s.tabs)); `panes`: panes();
 * `notes`: the kept notes (not changed); `rename(id, name)`: sends tab.rename, false or a throw
 * when it didn't go. Returns the new notes, whether they differ from the old ones (save only
 * then), and the errors renames threw.
 */
export function nextState({ tabs, panes, notes = {}, now = Date.now(), rename }) {
  // No tabs at all: Herdr hasn't loaded them (or this is `herdr-app check`), not all closed.
  if (!tabs?.length) return { notes: notes ?? {}, changed: false, errors: [] };
  const byTab = new Map();
  for (const p of panes ?? []) {
    if (!p?.terminal) continue;
    if (!byTab.has(p.tab)) byTab.set(p.tab, []);
    byTab.get(p.tab).push(p);
  }
  const errors = [];
  const send = (id, name) => {
    try { return rename(id, name) !== false; } catch (error) { errors.push(error); return false; }
  };
  const out = {};
  const present = new Set();
  for (const tab of tabs) {
    present.add(tab.id);
    let before = readNote(notes?.[tab.id]);
    if (before && "gone" in before) { before = { ...before }; delete before.gone; }
    const tabPanes = byTab.get(tab.id);
    // No terminal known in it (a panel-only tab, a machine that's away): leave its note be.
    if (!tabPanes) { if (before) out[tab.id] = before; continue; }
    const note = decide(tab, before, pickName(tabPanes), now, send);
    if (note) out[tab.id] = note;
  }
  // Tabs not listed now: kept a week from when they went missing, then forgotten.
  for (const [id, raw] of Object.entries(notes ?? {})) {
    const note = present.has(id) ? null : readNote(raw);
    if (!note) continue;
    if (typeof note.gone !== "number") out[id] = { ...note, gone: now };
    else if (now - note.gone < GONE_MS) out[id] = note;
  }
  return { notes: out, changed: !sameNotes(out, notes ?? {}), errors };
}
