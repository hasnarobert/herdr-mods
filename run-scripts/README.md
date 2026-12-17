# run-scripts

**Goal** — The package.json script runner: the tab bar's "▾ script ▶" control runs a script in
its project's folder, in a new tab; ▾ opens this mod as a popup listing every project's scripts,
grouped by folder, with a filter (type to narrow, Up/Down, Enter runs).

**Applies to** — `~/.config/herdr-app/mods/run-scripts/`. No layout block of its own:
`tabs-run/` draws the control and opens this mod as its popup.

**Status** — from [cybertron288/herdr-mods](https://github.com/cybertron288/herdr-mods)'
run-scripts, changed 2026-11-04. Captured 2026-11-10 (herdr-app 0.1.13). No tests. Not yet
installed on a fresh machine from this repo.

**Depends on** — nothing.

---

## Why

Upstream ran one project's scripts. Changed here: several projects (monorepos, folders of
repos) grouped by folder and foldable, each script run in its own project's folder, Open
package.json per project, and the filter.

A script tab closes when the script is stopped with Ctrl+C (Herdr's bash wrapper, GOTCHAS 25);
one that exits by itself leaves its shell.

## Apply

1. **Copy** the mod (CLAUDE.md). No names to fill in. No wiring: install it before
   `tabs-run/`, which opens it.

## Verify

```bash
H=~/.config/herdr-app
herdr-app check $H/mods/run-scripts
cmp $H/mods/run-scripts/scripts.js $H/mods/tabs-run/run-scripts.js && echo same   # once tabs-run is in
herdr-app status | grep errors                                                    # errors: []
```

By eye (after `tabs-run/` and `layout/`): in a terminal inside a JavaScript project, the tab
bar shows "▾ script ▶" left of Files; ▾ lists the scripts.

## Gotchas

- `scripts.js` is copied into `tabs-run/` as `run-scripts.js` and the two must stay identical
  (GOTCHAS 11). The last script picked per project is kept in shared `run-scripts`.
