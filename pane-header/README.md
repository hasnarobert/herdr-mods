# pane-header

**Goal** — Each framed pane has a header: the program's icon, the agent's name or the
terminal's title, the folder, the agent's status, and split/zoom/close buttons, with no line
between it and the terminal. A full review tab (from `annotator/`) is titled "Review" with its
checkout's folder.

**Applies to** — `~/.config/herdr-app/mods/pane-header/`; the layout's `main` block.

**Status** — a clone of Herdr's shipped `pane` 0.1.13 with two changes, made 2026-11-06 (the
"Review" title) and 2026-12-16 (no line, herdr-app 0.1.20, seen on screen). No tests. Not yet
installed on a fresh machine from this repo.

**Depends on** — nothing to load. The "Review" title reads `annotator/`'s shared
`annotator.fullTabs`; without it the header behaves as shipped.

---

## Why

The shipped header names a mod pane by its internal name, so the full review tab said
"annotator" and had no folder. The clone shows "Review" and the checkout's folder (the review
registers it under shared `annotator.fullTabs`, keyed by tab).

The shipped header also draws a line under itself. The clone doesn't: the header and the
terminal are one surface, as in Herdr 0.1.20's own `sheet-pane`, and the active tab in
`tabs-run/` runs into that surface like a browser tab. Everything else is the shipped header.

## Apply

1. **Copy** the mod (CLAUDE.md, "Installing a mod"). No names to fill in.
2. Wiring is in `layout/main-navigation.json`'s `main` block:
   `"pane": { "header": { "content": { "mod": "pane-header" }, "reveal": "always", "height": 30, "position": "top" }, … }`.

If Herdr's `pane` has changed since 0.1.13, consider cloning the new one and re-applying the
"Review" title (look for `annotator.fullTabs` in `mod/main.js`) and dropping its line
(`border_b`).

## Verify

```bash
herdr-app check ~/.config/herdr-app/mods/pane-header
herdr-app status | grep errors        # errors: []
```

By eye (after `layout/`): every pane has a 30 px header with icon, title, folder and buttons,
and no line under it; a full review (↗ in the Review panel) is titled "Review".
