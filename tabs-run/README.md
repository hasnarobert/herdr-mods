# tabs-run

**Goal** — The tab bar: Herdr's own tabs drawn like a browser's (the active tab joins the pane
below, + right after the last tab), plus the script runner left of Files, the panel buttons
(Files, Review, Vim, Git, PRs, CI, Linear, Revive), tab names that say what runs in each tab,
and a Vim button that opens nvim in a tab that closes when nvim quits.

**Applies to** — `~/.config/herdr-app/mods/tabs-run/`; the `nvim` entry in `programs.json`; the
layout's `tabs` block.

**Status** — a clone of Herdr's shipped `tabs` 0.1.12, extended 2026-11-04 to 2026-11-08;
browser-like tabs from 0.1.20's `sheet-tabs` added 2026-12-16 (herdr-app 0.1.20), seen on
screen; tabs dragged as in a browser 2026-12-17. Its 47 tests pass. Not yet installed on a fresh
machine from this repo.

**Depends on** — `run-scripts/` (its popup). The buttons draw icons from `filetree/`,
`annotator/`, `git/`, `ci-dash/`, `linear/` and `revive/`, and open their layout blocks, so
install those first.

---

## Why

Everything else is the shipped bar. My additions (all listed in the header of `mod/main.js`):

- **Browser-like tabs**, the look of Herdr 0.1.20's own `sheet-tabs` (its shipped `main`
  layout's tab bar), which my 0.1.12 clone never got: the active tab has the panes' color (theme
  `background`) and stands on two small feet (`foot-left.svg`, `foot-right.svg`, copies of
  `sheet-tabs`') that join it to the pane below; the other tabs are plain text. + comes right
  after the last tab; the run control and the panel buttons sit at the right end. No
  line under the bar, which is the sidebar's color (`chrome`). The active tab doesn't change
  color on hover, so it stays one piece with the pane. This needs the layout's pane right under
  the bar with no visible border (`layout/`); the first tab starts 18 px in, where the pane's
  rounded corner (8 px margin, 10 px `corners` radius) ends.
- **Tabs that stay put.** Unlike `sheet-tabs`, a tab is as wide active as not, so selecting
  another tab moves nothing: the feet hang outside the tab (over the neighbours' empty
  padding), all tabs use one font weight, and every tab ends in one 12 px spot: the close
  button on the active tab, the agent's spinner or dot on the others, else empty. The active
  tab's status shows in its pane header instead (`pane-header/`). Selecting a "done" tab turns
  it idle, which would otherwise drop its dot and shift the tabs after it.
- **Dragging a tab where I want it** (`drag.js`, 2026-12-17). The shipped bar showed no
  movement while I dragged, and dropped the tab in place of the one under the pointer. Now the
  tab follows the pointer along the bar (after 5 px; less is a click, which selects it), a tab
  it passes slides aside once its leading edge is past that tab's middle, and on release it
  glides into the gap before Herdr moves it (`tab.move`). Let go outside the window and it
  goes back.
- **The run-scripts control** left of Files (until 2026-12-16 right of +), only while the
  focused terminal is in a git repo with JavaScript projects. `run-scripts.js` is an unchanged
  copy of `run-scripts/scripts.js`.
- **Panel buttons**, each showing a block of the right panel's stack and remembered per space:
  Files (`files`), Review (`changes`), Vim, Git (`git`), PRs (`prs`, with a dot while a PR needs
  me), CI (`ci`), Linear (`linear`), Revive (`revive`, with a dot while a session needs me).
  **Icons only** (2026-12-16; Revive was first): each a 16 px icon (shipped: 14) in a 26 px
  square, its tooltip saying what it is.
- **Automatic tab names** (`tab-names.js`): every 3 s a tab is named after what runs in it: the
  program's title (Claude Code's topic or session name), else its name, else the shell's folder.
  A name I type stays; clearing it hands the tab back. Tabs only: spaces are never renamed.
  Names may run to 190 px (shipped: 170; I tried 280, 220 and 200).
- **Vim** (`nvim.js`), between Review and Git: a new tab named "Vim" running nvim in the focused
  terminal's or agent's folder. Its argv is `["exec", "nvim"]`, so quitting nvim closes the tab
  (GOTCHAS 25). The renamer never renames it, because nvim's program name stays "Neovim".

## Apply

1. **Copy** the mod (CLAUDE.md). No names to fill in.
2. **The Vim icon**: merge into `~/.config/herdr-app/programs.json` (it applies wherever nvim
   runs):
   ```json
   { "programs": { "nvim": { "icon": "mods/tabs-run/vim.svg" } } }
   ```
3. Wiring is in `layout/main-navigation.json`: block `tabs` (`{"mod": "tabs-run"}`, 42 px, a
   window drag area) at the top of the `work` column, with the pane starting right under it
   (`work-body` padding `[0, 8]`, pane border in the `background` color; see `layout/`).

## Verify

```bash
H=~/.config/herdr-app
cd $H/mods/tabs-run && node --test --test-reporter=spec test/*.test.js   # 47 pass
herdr-app check $H/mods/tabs-run
jq -r '.programs.nvim.icon' $H/programs.json                            # mods/tabs-run/vim.svg
cmp $H/mods/tabs-run/run-scripts.js $H/mods/run-scripts/scripts.js && echo same
herdr-app status | grep errors                                          # errors: []
```

By eye (after `layout/`): the active tab is the pane's color and runs into the pane with no
line, on curved feet; the other tabs are plain text; + is right after the last tab; the buttons
in that order on the right, icons with no text (hovering one names it); a tab running Claude Code is named after its topic; Vim opens a
"Vim" tab, and `:q` closes it. Don't open tabs in my window to test this; ask me.

## Gotchas

- `herdr-app check` loads the mod with no tabs; the renamer does nothing when there are no tabs
  at all, so a check never wipes the shared names (`tabs-run.names`).
- Change naming rules in `tab-names.js` with a test first (`test/tab-names.test.js`), and where
  a dragged tab lands in `drag.js` (`test/drag.test.js`).
- A dragged tab is drawn twice: its own place, invisible, keeps the row's layout, and a copy
  drawn last (absolute, in the scrolled row) is over the other tabs, which a mod can't
  otherwise layer. The tabs slide with native springs on `left`; after a drag their elements
  get new ids (`epoch`), so that springs don't animate them back from their old offsets once
  Herdr's new order lands.
- `node --test test/` fails on Node 22; use the glob (GOTCHAS 9).
- The tab look assumes `layout/`'s geometry: a gap between the bar and the pane, a visible pane
  border or a different pane margin or corner radius breaks the join (`PANE_CORNER_END` in
  `main.js`).
