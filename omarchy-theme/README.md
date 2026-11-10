# omarchy-theme

**Goal** — Herdr's colours follow the desktop: every `omarchy theme set` rewrites Herdr's
`omarchy` theme from the new palette and re-applies it, with no restart.

**Applies to** — `~/.config/herdr-app/mods/omarchy-theme/`; it writes
`~/.config/herdr-app/themes/omarchy.json`; the layout's theme pick.

**Status** — installed from [alvaroroco/herdr-omarchy-theme](https://github.com/alvaroroco/herdr-omarchy-theme)
(main) on 2026-11-04, with no local changes known. Captured 2026-11-10 (Omarchy 4.5.0-3,
herdr-app 0.1.13). No tests. Not yet installed on a fresh machine from this repo.

**Depends on** — Omarchy: the `omarchy-theme-color` command and
`~/.local/state/omarchy/current/theme/`.

---

## Why

Herdr keeps its own theme files, so on its own it stays on one theme while the rest of the
desktop changes. This mod watches Omarchy's current-theme folder, which Omarchy swaps on
every theme change, and turns its `colors.toml` into Herdr's `themes/omarchy.json`.

## Apply

1. **Copy** the mod (CLAUDE.md, "Installing a mod"). No names to fill in.
2. **Open it once**: `herdr-app do mod.open '{"name":"omarchy-theme"}'`. It is a small window
   (Omarchy's theme name, colour swatches, "synced" or "use", ×). Herdr keeps it (its
   `mod.json` asks for a kept window), so it runs again at every start. Drag it somewhere out
   of the way.
3. **Pick the theme**, after `layout/` is in: in Herdr's settings window (Ctrl+,), the theme
   picker, **dark: `omarchy`**, **light: `paper`** (mine). Or press "use" in the window.
   Herdr saves the pick per layout in `layouts/.state/main-navigation.json`.

## Verify

```bash
H=~/.config/herdr-app
herdr-app check $H/mods/omarchy-theme
want=$(omarchy-theme-color --file ~/.local/state/omarchy/current/theme/colors.toml --all | awk '$1=="background"{print $2}')
[ "$(jq -r .background $H/themes/omarchy.json)" = "$want" ] && echo "in step: $want"
jq .theme $H/layouts/.state/main-navigation.json                  # {"light":"paper","dark":"omarchy"} once picked
herdr-app status | grep errors                                    # errors: []
```

By eye: the window says "synced", and Herdr's background matches the desktop theme.

Don't change my desktop theme to test it. If a theme change needs checking, ask me to switch.

## Gotchas

- **The mod only runs while its window is open.** Closing it with × stops the syncing until
  it is opened again.
- **Herdr loads a theme file only when the theme is picked.** Re-picking the shown theme keeps
  the old colours, so the mod picks a preset of the same lightness (`paper` or `graphite`)
  and then `omarchy` again.
- Mid-switch, Omarchy's theme folder is briefly gone; the mod waits for the next change.
