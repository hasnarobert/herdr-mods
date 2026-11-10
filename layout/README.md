# layout

**Goal** — Herdr shows my layout, `main-navigation`: the Spaces sidebar on the left, the tab bar
on top, framed panes with headers, the right panel's stack (Files, Review, Git, Linear, Revive,
CI, PRs), and a status row with the usage limits.

**Applies to** — `~/.config/herdr-app/layouts/main-navigation.json`; the active layout.

**Status** — a clone of Herdr's shipped `main` 0.1.12, made 2026-11-04 and changed as the mods
arrived, last on 2026-11-09 (the Agents panel removed). Captured 2026-11-10 (herdr-app 0.1.13).
Not yet installed on a fresh machine from this repo.

**Depends on** — every mod in this repo except `file-icons/`, `run-scripts/` and
`omarchy-theme/` (which the layout doesn't name), plus Herdr's own `workspace-chrome`.

---

## Why

Herdr's shipped layouts are restored on start if edited, so changes go into a clone. This one
places the mods. Its differences from the shipped `main` 0.1.12, for re-deriving it on a newer
Herdr:

| Node | Shipped `main` | `main-navigation` |
|---|---|---|
| `sidebar-lists` | `spaces` (`spaces`) and `agents` (`agents`) | only `spaces`, showing `herdr-spaces-navigation` |
| `tabs` | `tabs` | `tabs-run` |
| `main` (pane frame) | header mod `pane` | header mod `pane-header` |
| `panel-body` stack | `files` (`files`), `changes` (`changes`) | `files` → `filetree`, `changes` → `annotator`, plus `git` (`git`), `linear` (`linear`), `revive` (`revive`), `ci` (`ci-dash`), `prs` (`pr-flow`, props `{"mine": true}`), in that order |
| status | block `status` (`workspace-status`, 28 px) | row `status-row` (28 px, not resizable): `usage-limits` (`usage-limits`, weight 3, min 130), `status` (`status-bar`, `{"part": "info", "align": "end"}`, weight 1), `status-hint` (`status-bar`, `{"part": "hint"}`, 150 px) |
| `work` floating | none | `pr-watch`: `pr-flow` with `{"screen": "watch", "mine": true}`, edge bottom, align end (draws nothing; keeps PR Flow's watcher running) |

Block ids stay Herdr's where they existed (`files`, `changes`), because `tabs-run`'s buttons
and Herdr's own panel memory use the ids.

## Apply

1. **Back up** any existing `~/.config/herdr-app/layouts/main-navigation.json`.
2. If Herdr's `main` is still close to 0.1.12, **copy** the file:
   ```bash
   cp layout/main-navigation.json ~/.config/herdr-app/layouts/
   ```
   Otherwise re-derive it: `herdr-app do layout.clone '{"name":"main","as":"main-navigation"}'`,
   then make the changes in the table above, and bring the result back here.
3. **Switch to it**: `herdr-app do layout.switch '{"name":"main-navigation"}'` (Ctrl+Shift+L
   switches layouts by hand).
4. **Theme**: pick `omarchy` (dark) and `paper` (light), see `omarchy-theme/`. Panel widths and
   the open panel are remembered by Herdr as you use it (`layouts/.state/`); nothing to set.

## Verify

```bash
H=~/.config/herdr-app
cmp layout/main-navigation.json $H/layouts/main-navigation.json && echo same   # if copied as is
ls $H/layouts/main-navigation.error 2>/dev/null                                # nothing
herdr-app status | grep -E 'layout|errors'                                      # layout: main-navigation, errors: []
herdr-app shot /tmp/herdr-layout.png                                            # then look at it
```

By eye, then go back through each mod's own by-eye check:

- left: the brand, the Spaces list (`herdr-spaces-navigation/`), the footer;
- top: the tab bar with its buttons (`tabs-run/`);
- middle: framed panes with headers (`pane-header/`);
- right (hidden until a button opens it): Files, Review, Git, PRs, CI, Linear, Revive;
- bottom: session control and limits on the left (`usage-limits/`), machine/branch/agents and
  the palette hint on the right (`status-bar/`).

## Gotchas

- The theme pick and sizes live in `layouts/.state/main-navigation.json`, not in this file
  (GOTCHAS 6).
- An invalid layout file is ignored and explained in `main-navigation.error` (GOTCHAS 7).
