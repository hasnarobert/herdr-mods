# Herdr gotchas

Traps found while building these mods (Herdr app 0.1.12–0.1.13, hc 0.1.18, November 2026).
**Read this before installing anything.** Most fail silently: no error, wrong result.

---

## Installing and checking

1. **Shipped files snap back.** If you edit a mod or layout that ships with Herdr, the next
   start moves your file aside and restores Herdr's. Clone first (`herdr-app do mod.clone
   '{"name":"tabs","as":"my-tabs"}'`). Every mod in this repo is already a clone or a separate
   mod, so copying them in is safe.
2. **Saving any file in a mod folder reloads that mod** and empties its caches. Wait about
   10–15 s before `herdr-app status`, `herdr-app shot` or judging the screen. A screenshot
   right after a change catches the loading state.
3. **`herdr-app check <mod folder>` loads the mod with no spaces or tabs.** A pass means it
   loads; it says nothing about the mod's behaviour. A mod that writes shared state from what
   it sees must guard against seeing nothing (`tabs-run` does).
4. **The first `herdr-app do <mod>.<command>` after a save can be swallowed.** Send it twice
   when testing a command.
5. **Install every mod before `layout/`.** The layout names all of them; a block whose mod
   is missing has nothing to draw. (Not tried on purpose: it was never left that way.)
6. **The theme pick and the panel sizes are not in the layout file.** Herdr keeps them in
   `layouts/.state/<layout>.json` (`theme: {light, dark}`, node sizes, the stack's active
   panel). The settings window's theme picker writes it.
7. **An invalid config file is ignored, not rejected loudly.** Herdr keeps the last good
   `layout`/`keys`/`settings`/`programs` and writes why to `<name>.error` next to it. After
   editing one, check that no `.error` file appeared and `herdr-app status` shows `errors: []`.

## Tests

8. **Run a mod's tests from its installed folder**, `~/.config/herdr-app/mods/<name>/`. Some
   tests look at the Herdr home around the mod (`filetree` checks its icons under
   `<home>/mods/filetree/`, and compares its `ui.js` with `../annotator/ui.js`). Run in the
   repo's `<item>/mod/`, those tests fail.
9. **Node 22 needs `--test-reporter=spec`** to print the `ℹ tests … pass … fail` summary, and
   takes files, not a folder: `node --test test/` reads the folder as a module and fails. Use
   the glob in each item's Verify.
10. **No `__pycache__` in a mod folder.** It would reload the mod on every Python run. The
   Python helpers run as scripts (`python3 -I`) and the tests set `dont_write_bytecode`.

## The mod runtime

11. **A mod can only import its own files.** Shared code is copied into each mod and must stay
    identical: `tabs-run/run-scripts.js` = `run-scripts/scripts.js`, and `filetree/icons.js` =
    `file-icons/icons.js`.
12. **Copies of one mod don't share module state.** Each block showing a mod gets its own
    instance; mods talk through `setShared`/`shared` (`pr-flow.open`, `ci-dash.open`,
    `linear.open`, `pr-flow.attention`, `annotator.unsent`, `tabs-run.names`, …).
13. **A panel in a stack starts only when first shown.** To keep a mod running in the
    background, give it an invisible floating block that renders an empty `div()`. That is
    what `pr-watch` in the layout is for (PR Flow's watcher).
14. **`exec` output over 8 MiB is cut** at exactly 8,388,608 bytes, with exit code 0 and no
    error. Herdr also stops any command after 30 s.
15. **Inside Claude Code's Bash, `HC_TERMINAL_ID` is set**, so `hc run` makes a child of my
    terminal and `hc send` wraps text in `<hc from=…>`. For throwaway terminals pass
    `--no-parent --no-notify`; unset `HC_TERMINAL_ID` and `HC_SCOPE` for any hc that types.
16. **`hc send` / `hc keys` wait until no viewer has typed for about 3 s** (herdr-core's quiet
    rule), and held sends arrive later whatever the box then holds. Never use them for
    something a person just clicked; `usage-limits` attaches as a viewer instead
    (`helpers/type-into.py`).
17. **"done" vs "idle".** herdr-core keeps an agent that finished its turn as `done`, while
    Herdr's panels show it as idle once someone looks. `hc send --if idle` then refuses. Any
    "is the agent free?" check must accept `done`.
18. **Live folders.** `hc ls --json`'s `cwd` is where a terminal *started*. The live folder is
    the mod's `panes()[i].cwd`, or `/proc/<foreground pid>/cwd`.
19. **A scroll area with neither an `id` nor a `ScrollHandle` jumps back to the top** whenever
    the list around it changes shape (folding a folder or a space did it in the Spaces sidebar),
    with no error: Herdr files its position under its place in the tree, and that place moves.
    Give it `.id(…)` and `.track_scroll(handle)`, with one `ScrollHandle.new()` kept by the view,
    never one per render.
20. **A view's `render` has about 50 ms.** Past that, Herdr stops it part-way and shows "This
    view could not be re-rendered; showing the last version that worked" over the view, with
    "interrupted" under it; the next render that fits clears it. `herdr-app check` stops a render
    the same way (a test mod: 50 ms passes, 55 ms fails), but with no spaces (item 3), so it won't
    show what a busy setup costs. Each `spaces()`, `panes()` and `terminals()` call hands over
    the whole list: read each once per render. The Spaces sidebar read the terminals once per agent
    card; with 21 cards a render took 25–31 ms, and some went over.

## Desktop (Omarchy)

21. **Super+C / Super+V arrive as Ctrl+Shift+C / Ctrl+Shift+V**, because Hyprland tags the
    Herdr window as a terminal, and Herdr binds those only in its `terminal` key section. Mod
    text fields that need copy and paste handle the chords themselves (`annotator`'s
    `clipboardKey`).
22. **Super+Enter is Omarchy's terminal key**, so the mods send with Ctrl+Enter (Git's commit
    box, PR Flow's diff comments).
23. **Ctrl+Space reaches Herdr.** Omarchy binds CTRL+SPACE in Hyprland as non-consuming
    (`/usr/share/omarchy/default/hypr/bindings/input-method.lua`), so the prefix passes through
    to Herdr's chords (`keys/`).
24. **An Omarchy update can replace `keys.json` without a word.** Omarchy ships its own Herdr
    keymap (`/usr/share/omarchy/default/herdr-app/keys.json`), and `omarchy refresh herdr-app`
    copies it over yours, leaving only `keys.json.bak.<epoch>` next to it. Migration
    `1794068501` runs that refresh once, in the first `omarchy update` that carries it. On
    2026-12-06 (Omarchy 4.6.0) that silently removed the Ctrl+Space chords and the
    `layout:main-navigation` section, and swapped Alt+digits with Ctrl+digits; Herdr showed no
    error, because the new file is valid. Only a symlinked `keys.json` is left alone. After an
    Omarchy update, run `keys/`'s Verify; its Gotchas say how to put the backup back.

## Terminals and programs

25. **Herdr runs a tab's argv through bash**: `exec "$shell" -lic '…; "$@"; exec "$0" -i'`. A
    program that exits normally leaves a shell behind; Ctrl+C skips it (that is why script
    tabs close on Ctrl+C). Starting argv with `exec` makes the tab close when the program
    does (the Vim tab: `["exec", "nvim"]`). This is bash only; the fish wrapper differs.
26. **Herdr starts programs with my login environment.** `claude` and `gh` must be on that
    PATH (here through mise).
27. **Idle Claude Code sessions never redraw their status line**, so mods that read it
    (`usage-limits`, the Spaces cards' model row) need `statusLine.refreshInterval` set in
    both profiles.
