// The keyboard's place in the panel (crew-kit DESIGN.md "Keyboard"): what the cursor
// stands on, how it follows the data, and the keys each item takes. No "herdr"
// import, so node tests load it.

// Rows drawn per group; a bigger group says how many more there are.
export const MAX_ROWS = 500;

/** A discard of these files: tracked ones restored, untracked ones deleted (the dialog says which). */
export const discardOf = (files) => ({ type: "discard", tracked: files.filter((f) => !f.untracked).map((f) => f.path), untracked: files.filter((f) => f.untracked).map((f) => f.path) });

/** The changes list as the cursor walks it: each group's header, then its drawn files (none while folded). */
export function changeItems(groups, collapsed, max = MAX_ROWS) {
  const out = [];
  const add = (group, files) => {
    if (!files.length) return;
    out.push({ id: `h:${group}`, group, files });
    if (!collapsed[group]) for (const file of files.slice(0, max)) out.push({ id: `f:${group}:${file.path}`, group, file });
  };
  add("staged", groups.staged);
  add("changes", [...groups.conflicts, ...groups.changes]);
  return out;
}

/**
 * Where the cursor is now, from what it was ({ id, next, index }): the same item,
 * else the one that followed it (a staged file leaves the list), else the same place, clamped.
 */
export function follow(ids, { id, next, index = 0 } = {}) {
  if (!ids.length) return -1;
  let at = id == null ? -1 : ids.indexOf(id);
  if (at < 0 && next != null) at = ids.indexOf(next);
  return at >= 0 ? at : Math.max(0, Math.min(ids.length - 1, index));
}

/** The first item drawn so the cursor stays inside a view `rows` items tall (a plain scroll area can't be scrolled from code). */
export function windowTop(top, index, rows) {
  if (!(rows >= 1) || index < 0) return 0;
  if (index < top) return index;
  if (index >= top + rows) return index - rows + 1;
  return Math.max(0, top);
}

/**
 * The letters an item of the changes list takes, as its hover buttons do (same actions,
 * same confirms): [{ key, label, action }]; `action.type === "resolve"` is the conflict's +.
 */
export function changeKeys(item) {
  if (!item) return [];
  if (item.file) {
    const f = item.file;
    if (item.group === "staged") return [{ key: "u", label: "unstage", action: { type: "unstage", paths: [f.path] } }];
    if (f.status === "!") return [{ key: "s", label: "resolve", action: { type: "resolve", file: f } }];
    return [{ key: "s", label: "stage", action: { type: "stage", paths: [f.path] } }, { key: "d", label: f.untracked ? "delete" : "discard", action: discardOf([f]) }];
  }
  if (item.group === "staged") return [{ key: "u", label: "unstage all", action: { type: "unstage", paths: item.files.map((f) => f.path) } }];
  const changes = item.files.filter((f) => f.status !== "!");
  return changes.length ? [{ key: "s", label: "stage all", action: { type: "stage", paths: changes.map((f) => f.path) } },
    { key: "d", label: "discard all", action: discardOf(changes) }] : [];
}

/**
 * A changed file's right-click menu: what its hover buttons do, then Open in Review (where its diff
 * is) and Copy path. Items as the menu role takes them: { label, icon, action } and separators.
 */
export function fileMenu(file, group) {
  const own = group === "staged" ? [{ label: "Unstage", icon: "minus", action: { type: "unstage", paths: [file.path] } }]
    : file.status === "!" ? [{ label: "Mark as resolved…", icon: "check", action: { type: "resolve", path: file.path } }]
    : [{ label: "Stage", icon: "plus", action: { type: "stage", paths: [file.path] } },
      { label: file.untracked ? "Delete…" : "Discard changes…", icon: "discard", action: discardOf([file]) }];
  return [...own, { separator: true },
    { label: "Open in Review", icon: "review", action: { type: "openReview" } },
    { label: "Copy path", icon: "copy", action: { type: "copy", text: file.path } }];
}

/** What ⏎ does on a file: its first key's action (stage, unstage or resolve); there is no diff view here. */
export const enterKey = (item) => (item?.file ? changeKeys(item)[0] ?? null : null);

/**
 * The key hints for what the keyboard can do right now.
 * region: "changes" | "graph"; item: the changes cursor's; other: the region Tab goes to;
 * inner: Esc closes something before it gives the keyboard back.
 */
export function hintsFor({ typing = false, region, item, other, inner = false }) {
  // Ctrl+Enter, not ⌘⏎: on Linux ⌘ is Super, and Super+Enter belongs to the desktop (Omarchy: a terminal).
  if (typing) return [["Ctrl+Enter", "commit"], ["Esc", "list"]];
  const esc = ["Esc", inner ? "close" : "terminal"], tab = other ? [["Tab", other]] : [];
  if (region === "changes") {
    const enter = item?.file ? enterKey(item)?.label : item ? "fold" : null;
    return [["↑↓", "move"], ...(enter ? [["⏎", enter]] : []), ...changeKeys(item).map((k) => [k.key, k.label]),
      ...(item ? [["Space", "fold"]] : []), ["c", "message"], ["m", "menu"], ...tab, esc];
  }
  if (region === "graph") return [["↑↓", "move"], ["⏎", "details"], ["m", "menu"], ...tab, esc];
  return [esc];
}
