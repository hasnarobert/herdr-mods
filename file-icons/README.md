# file-icons

**Goal** — The Material Icon Theme file and folder icons are on the machine where `filetree/`
loads them from.

**Applies to** — `~/.config/herdr-app/mods/file-icons/` (about 5.7 MB, mostly `icons/`).

**Status** — my old Files panel: Herdr's shipped `files` 0.1.12 cloned, with the icons from
[cybertron288/herdr-mods](https://github.com/cybertron288/herdr-mods)' file-icons (VS Code
Material Icon Theme 5.40.0, MIT), made 2026-11-04. No layout shows it since 2026-11-07.
Captured 2026-11-10. No tests. Not yet installed on a fresh machine from this repo.

**Depends on** — nothing.

---

## Why

`filetree/` replaced this panel, but it draws its icons from `mods/file-icons/icons/` instead
of carrying its own 5 MB copy. So this mod stays installed even though nothing shows it. It
also still works as a panel: the way back from `filetree` is to point the layout's `files`
block at it again.

## Apply

1. **Copy** the mod (CLAUDE.md, "Installing a mod"). No names to fill in. No wiring.

## Verify

```bash
H=~/.config/herdr-app
herdr-app check $H/mods/file-icons
ls $H/mods/file-icons/icons | wc -l                               # about 1180
cmp $H/mods/file-icons/icons.js $H/mods/filetree/icons.js && echo same   # once filetree is in
```

## Gotchas

- `icons.js` here and in `filetree/` must stay identical (GOTCHAS 11).
