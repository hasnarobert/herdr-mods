# keys

**Goal** — A small, predictable set of keys of my own, on top of Herdr's defaults:

- **Ctrl+Space chords**: `c` new tab (terminal), `Shift+C` new space, `r` rename the tab,
  `Shift+R` rename the space.
- **Alt+arrows only** for moving around: Alt+Up/Down = previous/next space in the Spaces list,
  Alt+Left/Right = previous/next tab in the space. Both stop at the ends.

**Applies to** — `~/.config/herdr-app/keys.json` (sections `global` and
`layout:main-navigation`).

**Status** — set 2026-11-08 (Alt+arrows) and 2026-11-09 (Ctrl+Space chords). Captured
2026-11-10 (herdr-app 0.1.13). Restored 2026-12-06 after an Omarchy update replaced the file
(GOTCHAS 22); the chords still work on herdr-app 0.1.20 and Omarchy 4.6.0. Not yet applied
on a fresh machine.

**Depends on** — `herdr-spaces-navigation/` (the Alt+arrow commands), `layout/`.

---

## Why

I move around by keyboard and want few keys that always do the same thing. Ctrl+Space works as
a prefix because Omarchy's own CTRL+SPACE bind lets it through (GOTCHAS 21).

The Alt+arrows are the Spaces mod's own commands, not Herdr's `space.next` or `agent.next`:
they step through spaces in the order the sidebar lists them (folded ones skipped), through
the tabs of the space in front, and stop at either end. They sit in the layout's section, which beats `global` (Herdr's
order: terminal > layout > global), so they replace Herdr's Alt+Left/Right (`pane.go`) and
Alt+Up/Down (`agent.next/prev`) only in this layout. Alt+H/J/K/L still move between panes.

I asked to drop the layout's Ctrl+Shift+PgUp/PgDn and Ctrl+Space Shift+N/P; they are not here.

## Apply

**Back up** `keys.json`, then merge these entries; keep everything else in the file:

```json
{
  "global": {
    "ctrl-space c": "tab.new",
    "ctrl-space shift-c": "space.new",
    "ctrl-space r": "tab.rename",
    "ctrl-space shift-r": "space.rename"
  },
  "layout:main-navigation": {
    "alt-down": "herdr-spaces-navigation.next",
    "alt-up": "herdr-spaces-navigation.prev",
    "alt-right": "herdr-spaces-navigation.next-tab",
    "alt-left": "herdr-spaces-navigation.prev-tab"
  }
}
```

`tab.rename` and `space.rename` without a name open Herdr's rename dialog. The file applies live.

Ask before replacing a key that is already bound to something else in the new install.

On Omarchy the file you merge into may be Omarchy's keymap rather than Herdr's (GOTCHAS 22). Mine
grew from Herdr's: Alt+1–9 pick a space and Ctrl+1–9 a tab; Omarchy's swaps those and adds
Alt+Enter / Alt+Shift+Enter (split), Alt+Escape (close pane), Ctrl+Alt+arrows (panes),
Alt+Shift+Up/Down (agents) and Ctrl+Shift+F (terminal search). Ask which ones I want.

## Verify

```bash
K=~/.config/herdr-app/keys.json
jq '.global | with_entries(select(.key|startswith("ctrl-space")))' $K     # the four chords
jq '.["layout:main-navigation"]' $K                                       # the four Alt+arrows
ls ~/.config/herdr-app/keys.error 2>/dev/null                             # nothing
herdr-app status | grep errors                                            # errors: []
cmp -s $K /usr/share/omarchy/default/herdr-app/keys.json && echo REPLACED # nothing (GOTCHAS 22)
```

Run this again after every `omarchy update`.

The keys themselves only I can press: ask me to try Ctrl+Space then `c`, and Alt+Up/Down on the
first and last space (nothing should happen past the ends).

## Gotchas

- Chords are written as space-separated keys (`"ctrl-space c"`).
- `herdr-spaces-navigation`'s `.next/.prev/.next-tab/.prev-tab` exist only while that mod is
  installed; without it the layout's Alt+arrows do nothing.
- **Omarchy can overwrite the file** (GOTCHAS 22): the chords and Alt+arrows stop working and
  Alt/Ctrl+digits swap, with no error anywhere. Omarchy keeps the old file next to it.
  Put it back:
  ```bash
  H=~/.config/herdr-app; OLD=$(ls -t $H/keys.json.bak.* | head -1)
  diff <(jq -S . "$OLD") <(jq -S . $H/keys.json)    # read it: only Omarchy's changes?
  B=~/.local/state/herdr-mod-backups/$(date +%F)-keys-restore; mkdir -p "$B"
  cp -a $H/keys.json "$B/keys.json.omarchy-default" && cp "$OLD" $H/keys.json
  ```
  Then run Verify. Herdr reloads the file live.
