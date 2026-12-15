// The sidebar's decisions that need no app to run: which folder a space goes
// in, which stop the next/previous keys go to, what a tab row is called.
// main.js draws with them; test/ checks them with `node --test`.

// A space's id as its own machine knows it ("vm/sp1" is "sp1" on vm).
export const localId = (s) => (s.machine ? s.id.slice(s.machine.length + 1) : s.id);

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
export function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

// Every folder a space's terminals work in, each once, in the order place() looks.
export function placesOf(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return [...new Set(ps.filter((p) => tabs.has(p.tab) && p.cwd).map((p) => p.cwd))];
}

// Where a space's repo and branch are read (the user's ask, 2026-12-15): its first terminal's
// folder that isn't a worktree, else its first terminal's. An agent working in a worktree
// doesn't make the space one. `linked(path)`: true for a worktree, false or null for not,
// undefined while unknown; an unknown one keeps the first, so the pick doesn't jump about.
export function repoPlace(s, ps, linked) {
  const all = placesOf(s, ps);
  for (const p of all) {
    const l = linked(p);
    if (l === undefined) break;
    if (!l) return p;
  }
  return all[0] || s.folder;
}

// A rule of "Collect spaces from" takes a folder and everything in it. "~" is
// any home, "*" any one folder name, and a rule starting with neither "/" nor
// "~" is a folder name at any depth ("wbso-ai").
export function rule(pattern) {
  const p = pattern.trim().replace(/\/+$/, "");
  if (!p) return null;
  const body = p.replace(/^~/, "\u0000").split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")
    .replace("\u0000", "(?:/home/[^/]+|/Users/[^/]+|/root)");
  return new RegExp(`${/^[/~]/.test(p) ? "^" : "(?:^|/)"}${body}(?:/|$)`);
}

export const collects = (f, path) => Boolean(path) && (f.match ?? "").split(",").some((p) => rule(p)?.test(path));

// How deep into the path a folder's rules reach: 0 when none match. A rule
// that takes ~/code/client wins over one that takes ~/code; a bare "*" reaches
// least (it matches the first slash) but still counts.
const reach = (f, path) => !path ? 0 : Math.max(0, ...(f.match ?? "").split(",").map((p) => {
  const m = rule(p)?.exec(path);
  return m ? 1 + m.index + m[0].replace(/\/$/, "").length : 0;
}));

// The folder whose rules reach deepest; the first one on a tie.
function deepest(list, score) {
  let best = null, most = 0;
  for (const f of list) { const n = score(f); if (n > most) { best = f; most = n; } }
  return best?.id ?? null;
}

// Where a space goes: where it was dragged (or "" for out of every folder), else
// the folder whose rules reach deepest into the folder it works in.
export function folderOf(s, { list, of }, ps) {
  const id = of[localId(s)];
  if (id !== undefined) return list.some((f) => f.id === id) ? id : null;
  return deepest(list, (f) => reach(f, place(s, ps)));
}

// A path's last folder name: "~/Projects/herdr/" gives "herdr"; "~" or "/" give "".
export const lastPart = (p) => {
  const part = p.trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
  return part === "~" ? "" : part;
};

// The keys (the user's, 2026-11-08): Alt+Up/Down go from space to space, Alt+Left/Right from
// tab to tab inside the space in front. Neither goes round: past either end, nothing.

// The space one down (1) or up (-1) from `space` in `seen` (the list's spaces as it shows them,
// { id, shown }), past the ones folded away; null past the first or the last that shows.
// From a space folded away, it steps from where that space would be.
export function nextStop(seen, space, dir) {
  const at = seen.findIndex((s) => s.id === space?.id);
  for (let i = (at >= 0 ? at : dir > 0 ? -1 : seen.length) + dir; i >= 0 && i < seen.length; i += dir) {
    if (seen[i].shown) return seen[i];
  }
  return null;
}

// The tab one right (1) or left (-1) of the one in front of `space`, in the tab bar's order (the
// tabs the list hides too); null at either end (no going round) or with one tab.
export function nextTab(space, dir) {
  const tabs = space?.tabs ?? [];
  const at = tabs.findIndex((c) => c.active);
  return at < 0 ? null : tabs[at + dir]?.id ?? null;
}

// tab id -> the program it shows: an agent first, else its first pane's.
export function programsByTab(ps) {
  const out = {};
  for (const p of ps) {
    if (!p.tab || !p.program) continue;
    if (!out[p.tab] || (p.program.agent && !out[p.tab].agent)) out[p.tab] = p.program;
  }
  return out;
}

// A tab row's name: its own when someone named it, else its program's, as the tab bar does.
export const tabName = (c, program) => (c.named ? c.name : program?.name ?? "Terminal");
