// herdr-spaces-navigation. Modified from the spaces mod that ships with Herdr
// (Apache License 2.0, see LICENSE-APACHE), by herdr-space-folders (folders,
// MIT) and by this fork (tab rows, tab navigation keys, space and folder
// colors, MIT). See NOTICE.
//
// Workspace spaces, in Herdr's order, grouped by machine when more than one is known. Each
// space is a card (the user's design C2, 2026-12-16; CARDS.md): its name in its stable colour,
// no letter tile, no repo or branch (the user's agents each work in their own worktree), then
// its agents' cards; 12 px between cards, the space you're in outlined.
// A space whose agents work in worktrees is a card like any other (the user's ask,
// 2026-12-15): it used to go under its checkout's space, where it couldn't be dragged.
// Click a space's heading to switch, right-click for its menu, drag it to reorder.
//
// Tabs (herdr-spaces-navigation): each space's agent tabs are cards in its card. Only
// agents show (the user's ask, 2026-11-08): terminals, script runs, Vim and other tabs don't,
// and a space with no agent is its heading alone. Click a card to show that space and tab,
// double-click to rename it, right-click for its menu. A space's chevron folds its cards away,
// leaving a mark per agent.
//
// Agent cards (the user's design, 2026-11-08, redrawn as C2 on 2026-12-16; CARDS.md): a state
// bar in the agent's state colour (breathing while it works), the title, the model line, then
// git, PR, CI and Linear as chips that open their panel, then todos and subagents (cards/).
//
// Folders (Herdr's own spaces mod, cloned), drawn as headings with no tile since C2: spaces
// dragged onto a folder's heading go in it, dropped on a space they join its folder, dropped
// below the list they leave. A folder folds; right-click colors, edits or deletes it.
// A folder can start its new spaces in a folder, and collect the spaces
// working in folders matching its rules. A folder on this computer collects
// another machine too, with its header and spaces, when a rule matches the
// machine's name or the folder one of its spaces works in.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { spaces, machines, panes, run, openOverlay, closeOverlay, props, exec, hc, theme, shared, setShared, watchFolder, window, layout, pickFolder, home, nextCommand, terminals } from "herdr";
import { localId, place, placesOf, repoPlace, collects, folderOf, lastPart, nextStop, nextTab, programsByTab, tabName } from "./logic.js";
import { CardData, statusDir, codexDir } from "./cards/data.js";
import { cardModel, cardTargets } from "./cards/card.js";
import { agentCard, palette } from "./cards/view.js";

// A machine's folders live in a file in its home, so every screen showing its
// spaces shows the same folders: { list: [{ id, name, folded }], of: { spaceId:
// folderId }, at }, with space ids as that machine knows them. While this runs,
// shared state holds them per machine ("" is this computer), so the sidebar, a
// folder's menu and its edit dialog see a change at once.
// The folders file and shared keys stay those of space-folders, so this mod and
// space-folders show the same folders.
const FILE = "~/.config/herdr-space-folders.json";
const MOD = "herdr-spaces-navigation";
const key = (machine) => machine ?? "";
const all = () => shared("space-folders") ?? {};
const folders = (machine) => all()[key(machine)] ?? { list: [], of: {} };
const URGENT = ["blocked", "done", "working"];

async function readFolders(machine) {
  const r = await exec("sh", ["-c", `cat ${FILE} 2>/dev/null`], { on: machine });
  try {
    const d = JSON.parse(r.stdout);
    return { list: d.list ?? [], of: d.of ?? {}, at: d.at ?? 0 };
  } catch { return null; }
}

// A machine's home, asked once, for a start folder written with "~".
const homes = {};
async function expand(machine, path) {
  if (!path?.startsWith("~")) return path;
  homes[key(machine)] ??= (await exec("sh", ["-c", 'printf %s "$HOME"'], { on: machine })).stdout.trim();
  return homes[key(machine)] + path.slice(1);
}

// A new space for a folder, in its start folder. Herdr names no id back, so the
// sidebar puts the first space that appears on that machine in it (see adopt).
async function newSpaceIn(machine, id) {
  setShared("space-folders.new", { machine, id, before: spaces().map((s) => s.id), until: Date.now() + 60000 });
  const path = folders(machine).list.find((f) => f.id === id)?.path;
  const folder = path ? await expand(machine, path).catch(() => null) : null;
  run("space.new", { ...(machine ? { machine } : {}), ...(folder ? { folder } : {}) });
}

// The folder on this computer that takes in another machine: the first whose
// rules match its name ("vm-*") or the folder one of its spaces works in. Not
// the deepest: a machine's name is no path, so its depth says nothing.
function machineFolder(m, rows, ps) {
  return folders(null).list.find((f) => collects(f, m) || rows.some((r) => collects(f, place(r.w, ps))))?.id ?? null;
}

function saveFolders(machine, data) {
  const next = { list: data.list, of: data.of, at: Date.now() };
  setShared("space-folders", { ...all(), [key(machine)]: next });
  exec("sh", ["-c", `mkdir -p ~/.config && printf '%s\\n' "$1" > ${FILE}.tmp && mv ${FILE}.tmp ${FILE}`, "sh", JSON.stringify(next)], { on: machine })
    .catch(() => null);
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// A space's place for git, as this.git keys it: its machine and repoPlace(), each folder's
// worktree-ness as git last said it (check); a folder git hasn't answered for is unknown.
const where = (s, ps, git) => {
  const at = (p) => JSON.stringify([s.machine ?? null, p]);
  return at(repoPlace(s, ps, (p) => (at(p) in git ? Boolean(git[at(p)]?.linked) : undefined)));
};
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
// More colors for spaces and folders, stored as their hex: strong enough for a
// white icon or letter in light and dark themes alike.
const MORE = ["#e5534b", "#d4a72c", "#84a33a", "#14a3c4", "#4f63d8", "#c05bd6", "#a0714f", "#64748b"];

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

// An agent's or a folded heading's status mark, the same 9 px circle for every state: breathing in
// the working colour while it works (as the agent card's state bar does), filled in the blocked or
// done colour, a ring when idle or not yet known.
function mark(status, t) {
  const dot = div().size(9).rounded(5).flex_none();
  if (status === "working") return dot.bg(t.working).loop("opacity", { from: 1, to: 0.25, period: 2200 });
  if (status === "blocked" || status === "done") return dot.bg(t[status]);
  return dot.border_1().border_color(status === "idle" ? t.idle : t.unknown);
}

const NEW_FOLDER = "New folder";

export default class Spaces extends View {
  init(_props, cx) {
    // As an overlay of the sidebar: a folder's or a space's menu, or the dialog editing a folder.
    const { folderMenu, spaceMenu, git = null, edit, machine = null, fresh = false, overlay } = props() ?? {};
    if (folderMenu) { this.folderMenu = { id: folderMenu, machine, overlay }; return; }
    if (spaceMenu) { this.spaceMenu = { id: spaceMenu, git, overlay }; return; }
    if (edit) {
      const f = folders(machine).list.find((x) => x.id === edit) ?? { name: NEW_FOLDER };
      this.editing = { id: edit, machine, fresh, overlay };
      this.name = InputState.new({ value: f.name ?? "" });
      this.path = InputState.new({ value: f.path ?? "", placeholder: "e.g. ~/Documents/github.com/owner/repo" });
      this.match = InputState.new({ value: f.match ?? "", placeholder: "e.g. wbso-ai, ~/code/client-*" });
      // The rules follow the start folder until they're given rules of their own.
      this.mirror = !f.match || f.match === f.path;
      this.path.on("change", (_e, cx) => { if (this.mirror) { this.match.set_value(this.path.value()); cx.notify(); } });
      this.match.on("change", () => { this.mirror = this.match.value() === this.path.value(); });
      // The name follows the start folder's last part while it's still the default
      // (or already that part); typing a name of its own stops that.
      const named = (n) => !n || n === NEW_FOLDER || n === lastPart(this.path.value());
      this.nameMirror = named(this.name.value());
      this.path.on("change", (_e, cx) => { this.follow(); cx.notify(); });
      this.name.on("change", () => { this.nameMirror = named(this.name.value()); });
      for (const input of [this.name, this.path, this.match]) input.on("submit", () => this.saveFolder());
      this.name.set_selected_range({ start: 0, end: this.name.value().length });
      this.name.focus();
      cx.timer.after(300, () => this.name.focus());
      return;
    }
    this.overFolder = null;
    this.moving = null; // a folder being dragged: { machine, id, index }
    this.overMove = null;
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Set(); // local repos' git folders
    // Spaces made while this runs wait (at most a moment) for their git, so they
    // appear with their repo and branch.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    // The list's scroll position, kept here rather than under the scroll area's place in the tree,
    // which moves when a folder or a space folds: then the list would start again at the top.
    // Nothing scrolls it but you (no bringing the active space into view, as Herdr's spaces does).
    this.scroll = ScrollHandle.new();
    this.machines = [];
    this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]"));
    // Spaces whose tabs are folded away.
    this.tabsFolded = new Set(JSON.parse(localStorage.getItem("tabs.folded") ?? "[]"));
    // Agent cards (CARDS-PLAN.md): each agent tab row is a card with its git, PR, CI, Linear
    // issue, todos and subagents. What's due is looked at every second; ages move every 30 s.
    this.cards = new CardData();
    this.unfolded = new Set(); // tabs whose subagents are unfolded
    this.targetsByTab = new Map();
    cx.timer.every(1000, (cx) => { try { this.cards.tick(cx, this.targets()); } catch (e) { console.log(`${MOD}: cards: ${e?.message ?? e}`); } });
    cx.timer.every(30000, (cx) => cx.notify());
    // The model rows follow Claude's status lines as they write (cards/data.js statusWrote): a new
    // session's model shows about 0.6 s after Claude starts, a /model or /effort at once.
    cx.spawn(async (cx) => {
      await exec("mkdir", ["-p", statusDir()]).catch(() => null);
      for (;;) {
        let paths;
        try { paths = await watchFolder(statusDir()); } catch { return; } // no watching: the 3 s / 20 s looks still follow it
        try { this.cards.statusWrote(cx, paths); this.cards.tick(cx, this.targets()); } catch (e) { console.log(`${MOD}: status lines: ${e?.message ?? e}`); }
      }
    });
    // Codex cards the same way, from the user's Codex status line (cards/data.js codexWrote).
    cx.spawn(async (cx) => {
      await exec("mkdir", ["-p", codexDir()]).catch(() => null);
      for (;;) {
        let paths;
        try { paths = await watchFolder(codexDir()); } catch { return; }
        try { this.cards.codexWrote(cx, paths); } catch (e) { console.log(`${MOD}: codex status lines: ${e?.message ?? e}`); }
      }
    });
    this.refreshMachines(cx);
    cx.timer.every(15000, cx => this.refreshMachines(cx));
    // Another screen may have changed them: read every machine's file again now and then.
    this.loadFolders(cx);
    cx.timer.every(15000, cx => this.loadFolders(cx));
    // `git status` walks the whole tree, on another machine a process there:
    // only when its answer could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
    // Keys (keys.json, the user's: Alt+arrows). "herdr-spaces-navigation.next" and ".prev"
    // (Alt+Down/Up): the next space down the list as it shows, never a tab in it (Herdr's own
    // space.next goes by its own order). ".next-tab" and ".prev-tab" (Alt+Right/Left): the next
    // tab in the space in front, as the tab bar orders them; nothing past either end.
    this.seen = [];
    cx.spawn(async (cx) => {
      for (;;) {
        const c = String(await nextCommand()).split(".").pop();
        if (c === "next" || c === "prev") this.step(c === "next" ? 1 : -1);
        if (c === "next-tab" || c === "prev-tab") this.stepTab(c === "next-tab" ? 1 : -1);
        cx.notify();
      }
    });
  }

  // One space down (1) or up (-1) from the one in front (see nextStop).
  step(dir) {
    const s = nextStop(this.seen, spaces().find((w) => w.active), dir);
    if (s) run("space.select", { id: s.id });
  }

  // One tab right (1) or left (-1) in the space in front (see nextTab).
  stepTab(dir) {
    const id = nextTab(spaces().find((w) => w.active), dir);
    if (id) run("tab.select", { id });
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    this.adopt(sp, now);
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id))) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps, this.git);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    // Each other folder a space works in, once: whether it's a worktree picks the place (where).
    for (const s of sp) for (const p of placesOf(s, ps)) {
      const k = JSON.stringify([s.machine ?? null, p]);
      if (!(k in this.git)) due.add(k);
    }
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        for (const key of keys) await this.check(key, cx);
      }
      const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, repo]) => repo));
      for (const repo of this.watching) if (!used.has(repo)) this.watching.delete(repo);
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // No optional locks: a status that touched the index would wake the watch again.
      // Writes nothing under .git (index lock, fsmonitor cookie): watch() would wake on it.
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"], { cwd, on });
      if (r.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.stderr)) this.unsure.add(key);
        this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
      const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on });
      const repo = common.stdout.trim();
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const info = { name, branch: null, ahead: 0, behind: 0, repo: JSON.stringify([on, repo]), linked: repo !== `${top.stdout.trim()}/.git` };
      for (const line of r.stdout.split("\n")) {
        if (line.startsWith("# branch.head ")) info.branch = line.slice(14);
        else if (line.startsWith("# branch.ab ")) {
          const [a, b] = line.slice(12).split(" ");
          info.ahead = Math.abs(parseInt(a, 10)) || 0;
          info.behind = Math.abs(parseInt(b, 10)) || 0;
        }
      }
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    this.watching.add(repo);
    cx.spawn(async (cx) => {
      try {
        while (this.watching.has(repo)) {
          await watchFolder(repo);
          this.cards?.markRepo(repo);
          const mine = JSON.stringify([null, repo]);
          if (this.watching.has(repo)) this.refreshGit(Object.keys(this.git).filter((k) => this.git[k]?.repo === mine), cx);
        }
      } catch { this.watching.delete(repo); }
    });
  }

  // Herdr's space menu with a color picker on top. `git`: "main" (a repo's own
  // checkout), "linked" (a worktree) or null, as the sidebar last saw it.
  menu(w, g) {
    // A popup is as tall as its items; height is only the most.
    const git = g ? (g.linked ? "linked" : "main") : null;
    openOverlay({ mod: MOD, kind: "popup", width: 236, height: 300, props: { spaceMenu: w.id, git } });
  }

  // ---- folders ----

  // Each machine's file, read again; a newer copy here (a save on its way) wins.
  loadFolders(cx) {
    const names = [null, ...this.machines.filter((m) => m.state === "connected").map((m) => m.name)];
    cx.spawn(async (cx) => {
      for (const m of names) {
        const read = await readFolders(m).catch(() => null), now = all()[key(m)];
        if (read && (!now || read.at > now.at)) setShared("space-folders", { ...all(), [key(m)]: read });
      }
      cx.notify();
    });
  }

  // A new folder is only made when its dialog is saved; cancelled, nothing's left.
  newFolder(machine) {
    const id = `f${Date.now().toString(36)}`;
    openOverlay({ mod: MOD, kind: "dialog", width: 460, props: { edit: id, machine, fresh: true } });
  }

  reorder(machine, from, to) {
    const f = folders(machine), list = [...f.list], i = list.findIndex((x) => x.id === from), j = list.findIndex((x) => x.id === to);
    if (i < 0 || j < 0) return;
    list.splice(j, 0, ...list.splice(i, 1));
    saveFolders(machine, { ...f, list });
  }

  toggleFolder(machine, id) {
    const f = folders(machine);
    saveFolders(machine, { ...f, list: f.list.map((x) => x.id === id ? { ...x, folded: !x.folded } : x) });
  }

  // A space dropped into a folder (or out of one, with null): only one of its own
  // machine's. Out of a folder its rules would put it in, it stays out ("").
  drop(index, id) {
    const s = spaces()[index], machine = s?.machine ?? null, f = folders(machine);
    if (!s || (id && !f.list.some((x) => x.id === id))) return;
    const of = { ...f.of };
    if (id) of[localId(s)] = id;
    else if (folderOf(s, f, panes())) of[localId(s)] = "";
    else delete of[localId(s)];
    saveFolders(machine, { ...f, of });
  }

  // A space made from a folder (its + or its menu) goes in it: the first new space
  // on that machine, once Herdr has made it.
  adopt(sp, now) {
    const want = shared("space-folders.new");
    if (!want) return;
    const before = new Set(want.before), fresh = sp.find((s) => !before.has(s.id) && (s.machine ?? null) === (want.machine ?? null));
    if (fresh || now > want.until) setShared("space-folders.new", null);
    if (!fresh) return;
    const f = folders(want.machine);
    if (f.list.some((x) => x.id === want.id)) saveFolders(want.machine, { ...f, of: { ...f.of, [localId(fresh)]: want.id } });
  }

  saveFolder() {
    const { id, machine, fresh, overlay } = this.editing, f = folders(machine);
    const name = this.name.value().trim(), path = this.path.value().trim() || null, match = this.match.value().trim() || null;
    // A folder deleted while its dialog was open isn't made again; a new one is made now.
    const list = fresh && !f.list.some((x) => x.id === id) ? [...f.list, { id, name: NEW_FOLDER, folded: false }] : f.list;
    saveFolders(machine, { ...f, list: list.map((x) => x.id === id ? { ...x, name: name || x.name, path, match } : x) });
    closeOverlay(overlay);
  }

  // The name, while it follows the start folder, set to that folder's last part.
  follow() {
    const part = lastPart(this.path.value());
    if (this.nameMirror && part && part !== this.name.value()) this.name.set_value(part);
  }

  // The system's folder picker, for this computer: home written as "~".
  choose(cx) {
    cx.spawn(async (cx) => {
      const picked = await pickFolder({ prompt: "Start new spaces in" });
      if (!picked) return;
      this.path.set_value(picked.startsWith(home()) ? `~${picked.slice(home().length)}` : picked);
      if (this.mirror) this.match.set_value(this.path.value());
      this.follow();
      cx.notify();
    });
  }

  // A machine's folders, each with its spaces and the machines it takes in,
  // then the spaces in none.
  // Every space goes in `seen` in this order, folded away (`hidden`) or not, for the keys
  // that step from space to space.
  foldered(rows, machine, t, collapsed, { guests = [], nested = false, hidden = false, seen = [] } = {}) {
    const f = folders(machine), { list } = f, ps = this.frame.panes;
    const programs = programsByTab(ps);
    const draw = (r, away) => {
      seen.push({ id: r.w.id, shown: !away });
      return away ? [] : collapsed ? [this.compact(r, t)] : [this.spaceCard(r, programs, t)];
    };
    const placed = rows.map((r) => ({ ...r, folder: folderOf(r.w, f, ps), nested }));
    return [
      ...list.flatMap((f, n) => {
        const inside = placed.filter((r) => r.folder === f.id);
        const visitors = guests.filter((g) => g.folder === f.id);
        const counted = [...inside, ...visitors.flatMap((g) => g.rows)];
        const away = hidden || f.folded;
        return [
          ...(hidden ? [] : [this.folderHead(f, n, machine, counted, t, collapsed)]),
          ...inside.flatMap((r) => draw(r, away)),
          ...visitors.flatMap((g) => this.machineSection(g.m, g.rows, t, collapsed, { nested: true, hidden: away, seen })),
        ];
      }),
      ...placed.filter((r) => !r.folder).flatMap((r) => draw(r, hidden)),
    ];
  }

  folderHead(f, n, machine, inside, t, collapsed) {
    const status = URGENT.find((s) => inside.some((r) => r.w.status === s));
    const target = this.pressed !== null && this.overFolder === f.id;
    // A folder dragged over this one: a line where it would go, as for spaces.
    const moving = this.moving, aimed = moving && moving.id !== f.id && this.overMove === f.id;
    // A heading (the user's design C2, 2026-12-16): no folder tile; the chevron, the name, a thin
    // rule to the + and the count. 14 px above it when cards come before, 6 px below it to its first.
    const head = h_flex().relative().id(`folder-${f.id}`).h(30).flex_none().pl(collapsed ? 2 : 4).pr(collapsed ? 2 : 8).gap(6).items_center().rounded(8)
      .when(n > 0, (el) => el.mt(14))
      .when(!f.folded, (el) => el.mb(6))
      .text_color(t.foreground).cursor_pointer()
      .when(target, (el) => el.bg(t.selected).border_1().border_color(t.accent))
      .when(!target, (el) => el.hover((s) => s.bg(t.hover)))
      .when(Boolean(moving) && moving.id === f.id && this.overMove !== f.id, (el) => el.opacity(0.5))
      .when(Boolean(aimed), (el) => el.child(div().absolute().left(0).right(0).h(2).bg(t.accent)
        .when(moving.index < n, (line) => line.bottom(0)).when(moving.index > n, (line) => line.top(0))))
      .on_mouse_down("left", () => { this.moving = { machine, id: f.id, index: n }; this.overMove = f.id; })
      .on_mouse_move((_e, cx) => {
        if (this.pressed !== null && this.overFolder !== f.id) { this.overFolder = f.id; this.over = null; cx.notify(); }
        const over = this.moving && (this.moving.machine ?? null) === (machine ?? null) ? f.id : null;
        if (this.moving && this.overMove !== over) { this.overMove = over; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {
        if (this.pressed !== null) this.drop(this.pressed, f.id);
        else if (this.moving && this.moving.id !== f.id && this.overMove === f.id) this.reorder(machine, this.moving.id, f.id);
        this.pressed = null; this.over = null; this.overFolder = null; this.moving = null; this.overMove = null;
        cx.notify();
      })
      .on_click(() => this.toggleFolder(machine, f.id))
      .on_mouse_down("right", () => openOverlay({ mod: MOD, kind: "popup", width: 236, height: 104, props: { folderMenu: f.id, machine } }));
    const chevron = svg(`mods/workspace-chrome/chevron-${f.folded ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim);
    if (collapsed) return head.justify_center().child(chevron);
    return head
      .child(chevron)
      .child(div().flex_none().max_w(180).truncate().text_size(12.5).font_semibold().child(f.name))
      .child(div().flex_1().h(1).ml(6).mr(4).bg(t.border))
      // Folded, it still says when something in it is running or needs you.
      .when(f.folded && Boolean(status), (el) => el.child(mark(status, t)))
      .child(div().id(`folder-add-${f.id}`).flex_none().px(4).rounded(4).text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); newSpaceIn(machine, f.id); }).child("+"))
      .child(div().flex_none().text_size(11.5).text_color(t.dim).child(String(inside.length)));
  }

  // Color dots in rows of eight; `current` ringed, `pick` runs on a click.
  swatches(t, key, colors, current, pick) {
    const swatch = (color) => div().id(`${key}-color-${color ?? "grey"}`).size(20).flex_none().rounded(10).cursor_pointer()
      .bg(color ? (MARK[color] ?? color) : t.dim).border_2().border_color(color === current ? t.foreground : t.popover)
      .hover((s) => s.border_color(t.muted)).on_click(() => pick(color));
    const rows = [];
    for (let n = 0; n < colors.length; n += 8) rows.push(colors.slice(n, n + 8));
    return v_flex().px(8).pt(6).pb(8).gap(6).children(rows.map((r, n) => h_flex().id(`${key}-colors-${n}`).gap(6).items_center().children(r.map(swatch))));
  }

  menuItem(t, overlay, key, label, action) {
    return div().id(key).h(30).px(10).flex().items_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click(() => { closeOverlay(overlay); action(); }).child(label);
  }

  // Work and Personal are headings with no colour, so their menu offers none.
  folderMenuView(t) {
    const { id, machine, overlay } = this.folderMenu;
    const item = (key, label, action) => this.menuItem(t, overlay, key, label, action);
    return v_flex().id("folder-menu").size_full().p(5).gap(1).bg(t.popover).text_color(t.foreground).text_size(12.5)
      .child(item("folder-space", "New space here", () => newSpaceIn(machine, id)))
      .child(item("folder-edit", "Edit folder…", () => openOverlay({ mod: MOD, kind: "dialog", width: 460, props: { edit: id, machine } })))
      .child(item("folder-delete", "Delete folder", () => {
        const f = folders(machine);
        saveFolders(machine, { list: f.list.filter((x) => x.id !== id), of: Object.fromEntries(Object.entries(f.of).filter(([, v]) => v !== id)) });
      }));
  }

  // A space's colors (shared "space.colors": a MARK name or a #rrggbb), then
  // Herdr's own space menu items.
  spaceMenuView(t) {
    const { id, git, overlay } = this.spaceMenu;
    const item = (key, label, action) => this.menuItem(t, overlay, key, label, action);
    const worktree = (action, size) => () => openOverlay({ mod: "worktree", kind: "dialog", ...size, props: { space: id, action } });
    const current = (shared("space.colors") ?? {})[id] ?? null;
    const pick = (color) => { setShared("space.colors", { ...(shared("space.colors") ?? {}), [id]: color }); closeOverlay(overlay); };
    return v_flex().id("space-menu").size_full().p(5).gap(1).bg(t.popover).text_color(t.foreground).text_size(12.5)
      .child(this.swatches(t, "space", [...Object.keys(MARK), ...MORE], current, pick))
      .child(item("space-rename", "Rename", () => run("space.rename", { id })))
      .when(Boolean(git), (el) => el
        .child(item("space-worktree-new", "New worktree", worktree("new", { width: 440, height: 260 })))
        .child(item("space-worktree-open", "Open worktree", worktree("open", { width: 560, height: 480 }))))
      .when(git === "linked", (el) => el.child(item("space-worktree-remove", "Remove worktree", worktree("remove", { width: 440, height: 260 }))))
      .child(div().mx(7).my(4).h(1).bg(t.border))
      .child(item("space-close", "Close", () => run("space.close", { id })));
  }

  editView(t) {
    const { machine, overlay } = this.editing;
    const button = (key, label, primary, action) => h_flex().id(key).h(32).px(14).flex_none().items_center().rounded(8).border_1()
      .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .text_size(12.5).font_medium().cursor_pointer().hover((s) => s.opacity(0.88)).on_click(action).child(label);
    const field = (label, input, hint, extra = null) => v_flex().gap(6)
      .child(div().text_size(12).font_medium().text_color(t.muted).child(label))
      .child(h_flex().gap(8)
        .child(div().flex_1().min_w(0).h(34).px(10).flex().items_center().rounded(8).border_1().border_color(t.input).bg(t.background)
          .child(Input.new(input).w_full().text_size(13).text_color(t.foreground)))
        .when(Boolean(extra), (el) => el.child(extra)))
      .when(Boolean(hint), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(hint)));
    return v_flex().id("folder-edit").w_full().p(20).gap(16).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(overlay); cx.stop_propagation(); } })
      .child(div().text_size(15).font_semibold().child("Edit folder"))
      .child(field("Name", this.name, null))
      .child(field("Start new spaces in", this.path, "Its + and New space here open a space there.",
        machine ? null : button("folder-choose", "Choose…", false, (_e, cx) => this.choose(cx))))
      .child(field("Collect spaces from", this.match,
        "Spaces working in these folders join this one. Comma-separated: a folder name like wbso-ai, or a path like ~/code/client-*."))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("folder-cancel", "Cancel", false, () => closeOverlay(overlay)))
        .child(button("folder-save", "Save", true, () => this.saveFolder())));
  }

  // Spaces in Herdr's order (a drag moves them there), each with its git.
  ordered() {
    const { spaces: sp, panes: ps } = this.frame;
    const ready = (w) => this.shown.has(w.id) || where(w, ps, this.git) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    return sp.map((w, i) => ({ w, i, g: this.git[where(w, ps, this.git)] ?? null })).filter((r) => this.shown.has(r.w.id));
  }

  // Whether a machine's spaces are still coming in.
  machineLoading(m) {
    const layout = machines().find(k => k.name === m)?.layout;
    return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
      || this.frame.spaces.some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
  }

  loadingRow(m, t, collapsed) {
    return div().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(8).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
  }

  // A machine's header and, unless it's folded, its folders and spaces. In a
  // folder on this computer (`nested`) the header is indented like the
  // folder's spaces, and so are the machine's spaces.
  machineSection(m, mine, t, collapsed, { nested = false, guests = [], hidden = false, seen = [] } = {}) {
    const machine = this.machines.find(k => k.name === m);
    const connected = !m || machine?.state === "connected";
    const folded = this.folded.has(m);
    const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().pl(collapsed ? 2 : nested ? 26 : 8).pr(collapsed ? 2 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
      .cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_e, cx) => {
        folded ? this.folded.delete(m) : this.folded.add(m);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        cx.notify();
      })
      .child(svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none())
      .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
        .when(!connected, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
        .when(connected, el => el.child(div().id(`machine-folder-${m ?? "local"}`).flex_none().px(3).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); this.newFolder(m); }).child(svg("mods/workspace-chrome/folder-plus.svg").size(12))))
        .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", m ? { machine: m } : {}); }).child("+")))
        .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
    const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().pl(nested ? 26 : 8).pr(8).gap(7).items_center().rounded(7)
      .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => run("space.new", m ? { machine: m } : {}))
      .child(svg("mods/workspace-chrome/plus.svg").size(12)).when(!collapsed, el => el.child("New space there"));
    const body = mine.length || guests.length ? this.foldered(mine, m, t, collapsed, { guests, nested, hidden: hidden || folded, seen })
      : [this.machineLoading(m) ? this.loadingRow(m, t, collapsed) : empty];
    return hidden ? [] : [head, ...(folded ? [] : body)];
  }

  // The rows, under a header per machine once one isn't this computer. A
  // machine a folder here takes in shows in that folder instead. `seen`
  // collects the spaces in this order (see foldered).
  grouped(t, collapsed, seen = []) {
    const rows = this.ordered(), ps = this.frame.panes;
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name)])].sort();
    const guests = remote.map((m) => {
      const mine = rows.filter((r) => r.w.machine === m);
      return { m, rows: mine, folder: machineFolder(m, mine, ps) };
    });
    const housed = guests.filter((g) => g.folder);
    const loose = guests.filter((g) => !g.folder);
    const local = rows.filter((r) => !r.w.machine);
    if (!loose.length) {
      return this.machineLoading(null) && !local.length && !housed.length ? [this.loadingRow(null, t, collapsed)] : this.foldered(local, null, t, collapsed, { guests: housed, seen });
    }
    return [
      ...this.machineSection(null, local, t, collapsed, { guests: housed, seen }),
      ...loose.flatMap((g) => this.machineSection(g.m, g.rows, t, collapsed, { seen })),
    ];
  }

  // A space dragged here (`from`, an index in spaces()) and released on the
  // space at `i`, or on one of its tabs: it goes to that place, and into that
  // space's folder.
  land(from, i, folder) {
    this.drop(from, folder);
    run("space.move", { id: spaces()[from].id, index: i + 1 });
  }

  // While a space is dragged over the space at `i` (or one of its tabs): the
  // line shows there, if both are on the same machine.
  aim(w, i, cx) {
    const source = spaces()[this.pressed];
    const over = source && (source.machine ?? null) === (w.machine ?? null) ? i : null;
    if (this.pressed !== null && (this.over !== over || this.overFolder !== null)) {
      this.over = over;
      this.overFolder = null;
      cx.notify();
    }
  }

  toggleTabs(id) {
    const live = new Set(spaces().map((s) => s.id));
    this.tabsFolded.has(id) ? this.tabsFolded.delete(id) : this.tabsFolded.add(id);
    localStorage.setItem("tabs.folded", JSON.stringify([...this.tabsFolded].filter((x) => live.has(x))));
  }

  // A space's tabs, under its name: only its agent tabs, each a card (an unnamed tab goes by its
  // program, as in the tab bar). The others (a terminal, a script run, Vim) don't show.
  listedTabs(w) {
    return (w.tabs ?? []).filter((c) => this.targetsByTab.has(c.id));
  }

  tabRows({ w, i, folder, nested }, programs, t) {
    if (this.tabsFolded.has(w.id)) return [];
    return this.listedTabs(w).map((c) => {
      const program = programs[c.id];
      const name = tabName(c, program);
      const shown = w.active && c.active;
      return this.card(this.targetsByTab.get(c.id), { w, i, folder, c, name, program, shown }, t);
    });
  }

  // ---- agent cards ----

  // The agent tabs: from this redraw's lists (render passes this.frame), or fresh ones (the 1 s look).
  targets({ spaces: sp = spaces(), panes: ps = panes(), terminals: ts = terminals() ?? [] } = {}) {
    return cardTargets(sp, ps, ts);
  }

  // An agent tab's card. It keeps the tab row's own ways: click shows the tab, double-click
  // renames it, right-click opens its menu, and it takes part in dragging a space.
  card(target, { w, i, folder, c, name, program, shown }, t) {
    const model = cardModel({ tab: { ...c, name }, pane: target.pane, shown, now: Date.now(), data: this.cards.dataFor(target, this.frame.terminals) });
    const decorate = (el) => el
      .on_mouse_down("left", (e) => { if (e.click_count === 2) run("tab.rename", { id: c.id }); })
      .on_mouse_move((_e, cx) => this.aim(w, i, cx))
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed, over = this.over;
        if (from === null) return;
        this.pressed = null;
        this.over = null;
        if (over === i && from !== i) this.land(from, i, folder);
        cx.notify();
      })
      .on_click(() => run("tab.select", { id: c.id }))
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: w.id } } });
      });
    return agentCard(model, {
      t, program, now: Date.now(), unfolded: this.unfolded.has(c.id), decorate,
      onRow: (row, cx) => this.openRow(row, target, cx),
      onToggle: (cx) => { this.unfolded.has(c.id) ? this.unfolded.delete(c.id) : this.unfolded.add(c.id); cx.notify(); },
      onSub: (s) => run("agent.focus", { terminal: s.terminal }),
    });
  }

  // A card's Git, PR, CI or Linear row: the agent's tab and terminal in front, then that panel,
  // told what to show (PR Flow, CI and Linear read their shared "open" keys). In another space
  // the panel opens a moment later: tabs-run restores each space's own panel on a switch.
  openRow(row, target, cx) {
    const mod = { git: "git", pr: "pr-flow", ci: "ci-dash", linear: "linear" }[row.kind];
    const child = find(layout(), "panel-body")?.children?.find((x) => x.content?.mod === mod)?.id ?? null;
    const at = Date.now();
    if (row.kind === "pr") setShared("pr-flow.open", { url: row.url, at });
    if (row.kind === "ci") setShared("ci-dash.open", { cwd: target.cwd, on: target.on, branch: this.cards.gitOf(target)?.branch ?? null, at });
    if (row.kind === "linear") setShared("linear.open", { id: row.id, at });
    const elsewhere = !target.space.active;
    run("tab.select", { id: target.tab.id });
    if (target.pane.pane) run("pane.focus", { pane: target.pane.pane });
    if (!child) {
      // No such panel in this layout: the PR or issue in the browser.
      if (row.url && (row.kind === "pr" || row.kind === "linear")) exec("xdg-open", [row.url]).catch(() => {});
      return;
    }
    const show = () => { run("layout.select", { stack: "panel-body", child }); run("layout.show", { id: "panel" }); };
    if (elsewhere) cx.timer.after(350, show); else show();
  }

  // A space's card (the user's design C2, 2026-12-16): its heading, then its agents' cards. The
  // space you're in is outlined; the others have a quiet border; 12 px between cards. A space
  // dragged over this one shows where it would go: a line in the gap above or below.
  spaceCard(r, programs, t) {
    const { w, i } = r;
    const p = palette(t);
    const open = !this.tabsFolded.has(w.id) && this.listedTabs(w).length > 0;
    const aimed = this.pressed !== null && this.over === i && this.pressed !== i;
    return v_flex()
      .id(`space-card-${w.id}`)
      .relative()
      .flex_none()
      .mb(12)
      .rounded(10)
      .border_1()
      .bg(p.space)
      .border_color(w.active ? p.spaceOutline : p.spaceBorder)
      .when(!w.active, (el) => el.hover((s) => s.border_color(p.spaceHover)))
      .when(this.pressed === i && this.over !== i, (el) => el.opacity(0.5))
      .when(aimed, (el) => el.child(div().absolute().left(0).right(0).h(2).rounded(1).bg(t.accent)
        .when(this.pressed < i, (line) => line.bottom(-7))
        .when(this.pressed > i, (line) => line.top(-7))))
      .child(this.row(r, t, open))
      .when(open, (el) => el.child(v_flex().px(6).pb(6).gap(6).children(this.tabRows(r, programs, t))));
  }

  // A space's heading in its card: its name in its colour (no letter tile, no repo or branch: the
  // user's agents each work in their own worktree), how many agents, and the chevron that folds
  // them; folded, a mark per agent instead. Click to switch, right-click for its menu, drag it.
  row({ w, i, g, folder }, t, open = true) {
    const colors = shared("space.colors") ?? {};
    const color = colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    const listed = this.listedTabs(w);
    const tabsFolded = this.tabsFolded.has(w.id);
    return h_flex()
      .id(`space-${w.id}`)
      .h(36)
      .pl(12)
      .pr(6)
      .gap(8)
      .flex_none()
      .items_center()
      .rounded(9)
      .cursor_pointer()
      .on_mouse_down("left", () => {
        this.pressed = i;
        this.over = i;
      })
      .on_mouse_move((_e, cx) => this.aim(w, i, cx))
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        // Dropped on a space: it goes to that place, and into that space's folder.
        if (from !== null && over === i && from !== i) this.land(from, i, folder);
        else if (from === i) run("space.select", { id: w.id });
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w, g))
      .child(div().min_w(0).flex_shrink(1).truncate().text_size(13).font_semibold().text_color(fill).child(w.name))
      .when(listed.length > 0, (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(String(listed.length))))
      .child(div().flex_1())
      .when(!open && listed.length > 0, (el) => el.child(this.marks(listed, t)))
      // Folds this space's agents; pressing it starts no drag.
      .when(listed.length > 0, (el) => el.child(div().id(`space-tabs-${w.id}`).size(17).flex_none().flex().items_center().justify_center()
        .rounded(4).text_color(t.dim)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.toggleTabs(w.id); cx.notify(); })
        .child(svg(`mods/workspace-chrome/chevron-${tabsFolded ? "right" : "down"}.svg`).size(11))));
  }

  // A folded space's agents, one mark each (see `mark`).
  marks(listed, t) {
    return h_flex().flex_none().gap(5).items_center().children(listed.map((c) => {
      const status = this.targetsByTab.get(c.id)?.pane?.status ?? c.status;
      return mark(status, t);
    }));
  }

  compact({ w, i }, t) {
    return h_flex()
      .id(`space-${w.id}`)
      .h(26)
      .flex_none()
      .justify_center()
      .gap(4)
      .when(w.active, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => run("space.select", { id: w.id }))
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().text_color(tone(t, w.status)).child(glyph(w.status)));
  }

  render() {
    const t = theme();
    if (this.folderMenu) return this.folderMenuView(t);
    if (this.spaceMenu) return this.spaceMenuView(t);
    if (this.editing) return this.editView(t);
    const collapsed = narrow();
    const hues = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    // Herdr's lists, read once for the whole redraw: the parts of it below (ordered, grouped,
    // foldered, machineLoading, card) read this.frame. Each read hands over a whole list, and Herdr
    // stops a redraw that runs past about 50 ms (GOTCHAS); the terminals were read once per card.
    const frame = this.frame = { spaces: spaces(), panes: panes(), terminals: terminals() ?? [] };
    const sp = frame.spaces;
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = hues.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    // While a space in a folder is dragged, a place to drop it out of the folder.
    const dragged = this.pressed !== null ? sp[this.pressed] : null;
    const leaving = Boolean(dragged && folderOf(dragged, folders(dragged.machine ?? null), frame.panes));
    const button = (id, icon, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6)
      .hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(action).child(svg(`mods/workspace-chrome/${icon}.svg`).size(14));
    this.targetsByTab = collapsed ? new Map() : new Map(this.targets(frame).map((x) => [x.tab.id, x]));
    const seen = [], rows = this.grouped(t, collapsed, seen);
    this.seen = seen;
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(!collapsed, el => el.child("Spaces"))
        .child(h_flex().gap(2)
          .when(!collapsed, el => el.child(button("folder-new", "folder-plus", () => this.newFolder(null))))
          .child(button("space-new", "plus", () => run("space.new")))))
      .child(v_flex().id("spaces-list").flex_1().min_h(0).px(8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        // Released anywhere but on a space or a folder: out of its folder.
        .on_mouse_up("left", (_e, cx) => {
          if (this.pressed !== null) this.drop(this.pressed, null);
          this.pressed = null; this.over = null; this.overFolder = null; this.moving = null; this.overMove = null;
          cx.notify();
        })
        .children(rows)
        .when(leaving && !collapsed, el => el.child(div().id("folder-out").mt(6).h(34).flex_none().flex().items_center().justify_center()
          .rounded(8).border_1().border_dashed().border_color(this.overFolder === "out" ? t.accent : t.border)
          .text_size(12).text_color(this.overFolder === "out" ? t.foreground : t.dim)
          .on_mouse_move((_e, cx) => { if (this.overFolder !== "out") { this.overFolder = "out"; this.over = null; cx.notify(); } })
          .child("Drop here to take it out of its folder"))));
  }
}
