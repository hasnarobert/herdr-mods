// Shared by the run-scripts mod and any bar that embeds its control (a mod can only import
// from its own folder, so a bar keeps an identical copy of this file next to its main.js).
// Finds the JavaScript projects around a folder: the nearest package.json at or above it,
// and in a git repo every package.json below it that git lists (so not in node_modules or
// anything else ignored). Runs a project's script in its own folder, in a new terminal tab
// beside the shown one or beside the focused pane, and draws the "▾ script  ▶" control.
//
// Changed from cybertron288/herdr-mods' run-scripts: projects below the folder, grouped by
// folder, each with its own package manager, run in its own folder (the split too).
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { readTextFile, exec, spaces, focused, run, shared, setShared, home, openOverlay } from "herdr";

export const MOD = "run-scripts";
const ICON = (name) => `mods/${MOD}/${name}.svg`;
const STATE = "run-scripts";
const UP = 8; // folders looked at going up
const MAX = 40; // package.json files read below the folder

// ── finding the projects ───────────────────────────────────────────────────────────────
const parent = (dir) => dir.replace(/[\\/][^\\/]+[\\/]?$/, "") || "/";
const base = (dir) => dir.split(/[\\/]/).pop() || dir;

// For each folder, the first lockfile in it or in a folder above it, up to the repo's top (a
// monorepo keeps one lockfile at its root). Outside a repo, only the folder itself. One sh.
const LOCKS = 'top=$1; shift; for d in "$@"; do pm=; dir=$d; while [ -z "$pm" ]; do'
  + ' for f in bun.lock bun.lockb pnpm-lock.yaml yarn.lock package-lock.json; do if [ -e "$dir/$f" ]; then pm=$f; break; fi; done;'
  + ' [ -n "$pm" ] && break; if [ -z "$top" ] || [ "$dir" = "$top" ] || [ "$dir" = / ]; then break; fi;'
  + ' case "$dir" in "$top"/*) ;; *) break;; esac; dir=${dir%/*}; [ -z "$dir" ] && dir=/; done;'
  + ' printf "%s\\t%s\\n" "$d" "$pm"; done';

async function lockfiles(dirs, top, on) {
  const r = await exec("sh", ["-c", LOCKS, MOD, top ?? "", ...dirs], { on }).catch(() => null);
  const out = {};
  for (const line of r?.stdout.split("\n") ?? []) { const [d, f] = line.split("\t"); if (d) out[d] = f ?? ""; }
  return out;
}
const fromLock = (f = "") => (f.startsWith("bun") ? "bun" : f.startsWith("pnpm") ? "pnpm" : f.startsWith("yarn") ? "yarn" : "npm");

// The package.json files git lists at or below `dir` (tracked, or new and not ignored).
async function below(dir, on) {
  const r = await exec("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "package.json", ":(glob)**/package.json"], { cwd: dir, on }).catch(() => null);
  if (r?.code !== 0) return [];
  const rels = [...new Set(r.stdout.split("\0").filter((p) => p && !/(^|\/)node_modules\//.test(p)))];
  return rels.sort((a, b) => a.localeCompare(b)).slice(0, MAX).map((p) => (p === "package.json" ? dir : `${dir}/${p.slice(0, -"/package.json".length)}`));
}

/**
 * The projects around `cwd`, or null when there are none with scripts:
 * { base, top, on, groups: [{ root, label, name, pm, scripts: [{ name, cmd }] }] }.
 * `top` is the git repo's top folder (null outside a repo). The project `cwd` is in comes
 * first, then the ones below it by folder.
 */
export async function findProjects(cwd, on) {
  if (!cwd) return null;
  const from = cwd.replace(/[\\/]+$/, "") || "/";
  const git = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: from, on }).catch(() => null);
  const top = git?.code === 0 ? git.stdout.trim() || null : null;
  const texts = new Map();
  // The project `cwd` is in: the nearest package.json at or above it.
  const stop = on ? "/" : home();
  for (let dir = from, i = 0; dir && i < UP; dir = parent(dir), i++) {
    const text = await readTextFile(`${dir}/package.json`, { on }).catch(() => null);
    if (text) { texts.set(dir, text); break; }
    if (dir === stop || dir === "/" || dir === parent(dir)) break;
  }
  // In a repo, the projects below it.
  if (top) for (const dir of await below(from, on)) {
    if (texts.has(dir)) continue;
    const text = await readTextFile(`${dir}/package.json`, { on }).catch(() => null);
    if (text) texts.set(dir, text);
  }
  const found = [];
  for (const [root, text] of texts) {
    let pkg;
    try { pkg = JSON.parse(text); } catch { continue; }
    const scripts = Object.entries(pkg?.scripts ?? {}).filter(([, v]) => typeof v === "string").map(([name, cmd]) => ({ name, cmd }));
    if (!scripts.length) continue;
    const label = root.startsWith(`${from}/`) ? root.slice(from.length + 1) : base(root);
    const declared = /^(npm|pnpm|yarn|bun)@/.exec(String(pkg.packageManager ?? ""))?.[1] ?? null;
    found.push({ root, label, name: pkg.name || base(root), pm: declared, scripts });
  }
  if (!found.length) return null;
  const locks = await lockfiles(found.filter((g) => !g.pm).map((g) => g.root), top, on);
  for (const g of found) g.pm ??= fromLock(locks[g.root]);
  return { base: from, top, on, groups: found };
}

// ── what was picked and run, per repo (or folder outside one); shared, so every copy agrees ─
// selected: { <scope>: { root, name } }, recent: { <scope>: [{ root, name }, …] } (newest first),
// folded: { <scope>: [root, …] } (projects whose scripts the list folds away).
const state = () => shared(STATE) ?? { selected: {}, recent: {}, folded: {} };
const scopeOf = (set) => set.top ?? set.base;
const isRef = (r) => Boolean(r) && typeof r === "object" && typeof r.root === "string";
function lookup(set, ref) {
  const group = isRef(ref) ? set.groups.find((g) => g.root === ref.root) : null;
  const script = group?.scripts.find((s) => s.name === ref.name);
  return script ? { group, script } : null;
}

/** The chosen { group, script }: the remembered one, else the first project's dev, start or first. */
export function selectedScript(set) {
  const hit = lookup(set, state().selected?.[scopeOf(set)]);
  if (hit) return hit;
  const group = set.groups[0];
  return { group, script: group.scripts.find((s) => s.name === "dev") ?? group.scripts.find((s) => s.name === "start") ?? group.scripts[0] };
}
export const recentScripts = (set) => (state().recent?.[scopeOf(set)] ?? []).map((r) => lookup(set, r)).filter(Boolean);
export const isSelected = (set, group, name) => { const s = selectedScript(set); return s.group.root === group.root && s.script.name === name; };

export function select(set, group, name) {
  const s = state();
  setShared(STATE, { ...s, selected: { ...s.selected, [scopeOf(set)]: { root: group.root, name } } });
}
function remember(set, group, name) {
  const s = state(), scope = scopeOf(set), ref = { root: group.root, name };
  const recent = [ref, ...(s.recent?.[scope] ?? []).filter((r) => isRef(r) && !(r.root === ref.root && r.name === ref.name))].slice(0, 3);
  setShared(STATE, { ...s, selected: { ...s.selected, [scope]: ref }, recent: { ...s.recent, [scope]: recent } });
}

const foldedIn = (set) => { const f = state().folded?.[scopeOf(set)]; return Array.isArray(f) ? f : []; };
export const isFolded = (set, group) => foldedIn(set).includes(group.root);
/** Folds a project's scripts away in the list, or shows them again. */
export function toggleFolded(set, group) {
  const s = state(), was = foldedIn(set);
  const now = was.includes(group.root) ? was.filter((r) => r !== group.root) : [...was, group.root];
  setShared(STATE, { ...s, folded: { ...s.folded, [scopeOf(set)]: now } });
}

// ── running ────────────────────────────────────────────────────────────────────────────
export const commandFor = (pm, name) => (pm === "yarn" ? ["yarn", "run", name] : [pm, "run", name]);
const many = (set) => set.groups.length > 1;
export const runName = (set, group, name) => (many(set) ? `${group.label} · ${name}` : name);

/** Runs a project's script in its folder: in a new tab right after the shown one, or a split. */
export function runScript(set, group, name, cx, where = "tab") {
  const argv = commandFor(group.pm, name);
  remember(set, group, name);
  if (where === "split") { run("terminal.open", { argv, folder: group.root, place: "right", name: runName(set, group, name) }); return; }
  const f = focused(), space = spaces().find((s) => s.id === f?.space) ?? spaces().find((s) => s.active);
  if (!space) return;
  const before = new Set(space.tabs.map((t) => t.id)), shown = space.tabs.find((t) => t.active);
  run("tab.new", { name: runName(set, group, name), folder: group.root, argv, space: space.id });
  // tab.new adds the tab at the end; move it next to the tab it was started from.
  if (shown) cx.timer.after(250, () => {
    const fresh = spaces().find((s) => s.id === space.id)?.tabs.find((t) => !before.has(t.id));
    if (fresh && fresh.index !== shown.index + 1) run("tab.move", { id: fresh.id, index: shown.index + 1 });
  });
}

// ── the dropdown's size: a popup sizes to its content, so the list states its own height ──
// ROW: a script; CAPTION: "RECENT"; HEADING: a project's folder; LINE: the divider before a
// project (1px and 4px either side), drawn between sections. The height is that of every
// project unfolded, so unfolding one in an open popup never runs past the popup's edge; folded
// projects leave room at the bottom of the list instead.
export const ROW = 30, CAPTION = 25, HEADING = 30, LINE = 9, LIST_MAX = 400;
export function listHeight(set) {
  const recent = recentScripts(set).length, scripts = set.groups.reduce((n, g) => n + g.scripts.length, 0);
  const lines = set.groups.length - 1 + (recent ? 1 : 0);
  return Math.min(LIST_MAX, (recent + scripts) * ROW + (recent ? CAPTION : 0) + set.groups.length * HEADING + lines * LINE);
}
export function openMenu(set) {
  // The list, plus its title, the filter (32px and 4px either side) and 5px padding.
  openOverlay({ mod: MOD, kind: "popup", width: 360, height: listHeight(set) + 80, props: { popup: { set } } });
}

// ── the control: [pm icon  folder · script ▾ │ ▶] ──────────────────────────────────────
const PM_COLOR = { npm: "ansi1", pnpm: "ansi3", yarn: "ansi4", bun: "foreground" };

/** `stop` keeps a press on the control from reaching a window-drag bar under it. */
export function control(t, R, set, { height = 28, stop } = {}) {
  const { group, script } = selectedScript(set);
  const half = (id) => h_flex().id(id).h_full().gap(6).items_center().cursor_pointer().hover((st) => st.bg(t.hover))
    .when(Boolean(stop), (el) => el.on_mouse_down("left", stop));
  return h_flex().id("run-scripts").h(height).flex_none().items_center().rounded(R).border_1().border_color(t.border).bg(t.background).overflow_hidden().text_size(12.5)
    .child(half("run-pick").pl(8).pr(6).max_w(240).tooltip(many(set) ? `${set.groups.length} projects · choose a script` : `${group.name} · choose a script`)
      .on_click(() => openMenu(set))
      .child(svg(`icons/${group.pm}.svg`).size(13).flex_none().text_color(t[PM_COLOR[group.pm]] ?? t.foreground))
      .when(many(set), (el) => el.child(div().flex_shrink(1).min_w(0).max_w(110).truncate().text_color(t.dim).child(group.label)))
      .child(div().min_w(0).truncate().text_color(t.foreground).child(script.name))
      .child(svg(ICON("chevron-down")).size(12).flex_none().text_color(t.dim)))
    .child(div().w(1).h(16).flex_none().bg(t.border))
    .child(half("run-go").px(8).tooltip(`Run ${commandFor(group.pm, script.name).join(" ")} in ${group.label}, in a new tab`)
      .on_click((_e, cx) => runScript(set, group, script.name, cx))
      .child(svg(ICON("play")).size(13).text_color(t.ansi2)));
}
