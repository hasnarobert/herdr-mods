# herdr-spaces-navigation

**Goal** — The Spaces sidebar: spaces in folders, each space a card holding its agent tabs
(Claude or Codex) as cards.
An agent's card shows its state (a bar in the state colour, breathing while it works), its
title, its model, then its git, PR, CI and Linear issue as chips, and its todos and subagents.
Each chip opens its panel. Alt+arrows move between spaces and tabs.

**Applies to** — `~/.config/herdr-app/mods/herdr-spaces-navigation/`; the layout's `spaces`
block; the `layout:main-navigation` keys (`keys/`); the Spaces folders (shared state, below).

**Status** — [carlosgarciapuerta/herdr-spaces-navigation](https://github.com/carlosgarciapuerta/herdr-spaces-navigation)
(a fork of Herdr's shipped `spaces` 0.1.10, with [herdr-space-folders](https://github.com/jankeesvw/herdr-space-folders)'
folders), with the agent cards added 2026-11-08 and later changes to 2026-11-09. Captured
2026-11-10 (herdr-app 0.1.13); the model row follows the status line live since 2026-11-11 and
is in the model's colour since 2026-11-12; no space is drawn under another since 2026-12-15
(herdr-app 0.1.20); Codex agents' model rows since 2026-12-16 (codex-cli 0.175.0); spaces as
cards (design C2) since 2026-12-16 (herdr-app 0.1.20, seen on screen); a card follows its
terminal's current Claude session since 2026-12-22 (Claude Code 2.1.341); its 121 tests pass. Not
yet installed on a fresh machine from this repo.

**Depends on** — `gh` and the `linear` CLI, logged in; both Claude profiles; `usage-limits/`'s
status line hook and, for Codex, its status-line provider step (the model row; usage-limits Apply
2 and 5); `git/`, `pr-flow/`, `ci-dash/`, `linear/` (the rows open them); `app-settings/`.

---

## Why

I want each agent's git, PR, CI and issue state at a glance, and to jump to the right panel
from it. No gallery mod did this. I chose the design from mockups, and these are my decisions
(`mod/CARDS.md` has all of them, with the data sources, refresh rates, files and tests):

- **Spaces as cards: design C2** (2026-12-16, chosen from browser mockups, after a colleague's
  Herdr showed its projects as cards). Every space is a card (rounded 10, a quiet border; the
  space you're in outlined), 12 px apart. Its heading is its name in its colour (right-click →
  colour, as before) and its agent count, no letter tile and **no repo · branch**: my agents
  each work in their own worktree, so one branch per space says nothing. Folded, a space shows
  one mark per agent, all the same 9 px circle (breathing while it works, filled, a ring). **Work and Personal are headings, not cards**, with
  no folder tile: the chevron, the name, a thin line to the `+` and the count; 14 px above
  each after the first. They still fold. **Agents' cards have more room** (C, "fewer lines,
  more air"): a 4 px state bar set inside the left edge, the title, the model line, then git,
  PR, CI and Linear as chips that wrap (a PR's or issue's title on hover).

- **Only agent tabs show.** Terminals, script runs and Vim tabs are hidden; a space with no agent
  is its row alone, without a fold chevron.
- **The card's contents** (2026-11-08; drawn as C2 since 2026-12-16): the state colour breathes
  (opacity 1 → 0.25, 2.2 s) while the agent works, and nothing else moves. Model (always first:
  model, effort, `ctx N%` in the status line's colours), Git, PR, CI, Linear, Todos (hover
  shows the whole list), Subagents (click unfolds). Until C2 the state was a 5 px bar along the
  card's left edge, and every fact was a row.
- **The model row follows the status line as it writes** (2026-11-11): a new session's model
  shows about 0.6 s after Claude starts, and a `/model` or `/effort` change at once, not at the
  next 20 s look.
- **The model in its colour** (2026-11-12, chosen from browser mockups): the sparkle and the
  model's name take its family's colour, any version, so I can tell at a glance which agents
  run which model; the effort stays grey. Fable is fuchsia (`#ff5cf0`, louder than the rest on
  purpose), Opus blue (`#7aa2f7`), Sonnet cyan (`#2ac3de`), Haiku pale grey-blue (`#c0caf5`).
  Fixed colours, none green, amber or red (those mean state on the cards). Any other model
  stays grey.
- **Codex agents get cards too** (2026-12-16, once I started using Codex): the model row from
  Codex's status-line provider (`~/.local/state/codex-statusline/<pid>.json`, kept by the step in
  `usage-limits/` Apply 5), following each write as Claude's does; the other rows as for any
  agent. No Todos or Subagents rows: Codex keeps nothing the card could read for them. The colour
  says how smart (and costly) a model is, whoever makes it, so GPT tiers take the same four:
  Astra fuchsia, Sol blue, Terra cyan, Luna pale grey-blue. GPT names are drawn family first,
  like Claude's: `GPT-6.2-Sol` as `Sol 6.2`.
- **Clicks**: Git row → Git panel; PR row → PRs panel at that PR (shared `pr-flow.open`); CI row
  → CI panel filtered to the branch (`ci-dash.open`); Linear row → Linear panel at the issue
  (`linear.open`).
- **The CI count is as I want it**: GitHub's `statusCheckRollup` for the branch's head commit,
  meaning every job of every workflow the push (or PR) started, matrix entries each, plus
  outside services' commit statuses, minus skipped ones. Not steps, and not scheduled, manual or
  `workflow_run` runs. Don't "fix" it.
- **Keys**: Alt+Up/Down go to the previous/next space in the list (never a card), Alt+Left/Right
  to the previous/next tab in the space in front (in tab-bar order, hidden tabs too); both stop at
  the ends. Bound in `keys/`.
- **No Agents panel**: the cards show every agent and its status, so the layout's sidebar holds
  only this mod.
- **Every space is a row of its own, in Herdr's order** (2026-12-15). The fork drew a space under
  another space's row when its first terminal worked in a worktree of that space's repo: a branch
  icon instead of its letter, the worktree's branch instead of `repo · develop`, and no dragging
  it (the list put it straight back under its checkout). My agents each work in their own
  worktree, so that kept happening to spaces that aren't worktrees. Now no space nests; each
  card still says `· worktree`. (Until C2 the repo and branch after a space's name came from its
  first terminal that isn't in a worktree, else its first terminal, never from the folder the
  space was made in; C2 dropped them. The space menu still reads that git, for its worktree items.)
- **The list stays where I scrolled it** (2026-12-16). Folding a folder or a space threw it back
  to the top: the scroll area had no id, so its position was filed under its place in the tree,
  which folding moves (see GOTCHAS.md). It is `spaces-list` now, with one `ScrollHandle` for the
  view's life. Nothing scrolls it for me: Herdr's own Spaces brings the active space into view,
  and this one doesn't, so the view never jumps.

## Apply

1. **Copy** the mod and **fill in the names** (CLAUDE.md): `cards/data.js` reads the work
   profile's folder (`~/.claude-<work>`); `CARDS.md` and some tests mention it too.
2. Wiring is in `layout/main-navigation.json`: block `spaces` (weight 1, min 90) alone in the
   sidebar's `sidebar-lists` column. The keys are in `keys/`.
3. **Folders** (optional, mine): two folders, **Work** and **Personal**, made from the sidebar
   (right-click), with spaces dragged into them rather than collected by rules. They have no
   colour: since C2 a folder is a heading, and its right-click menu is New space here, Edit
   folder… and Delete folder (2026-12-16). A colour saved before then stays in shared state, unused.

   They live in shared state (`space-folders` in `shared.json`), not in a file this repo keeps.

## Verify

```bash
H=~/.config/herdr-app
cd $H/mods/herdr-spaces-navigation && node --test --test-reporter=spec test/*.test.js   # 121 pass
herdr-app check $H/mods/herdr-spaces-navigation
grep -c 'claude-<work>' $H/mods/herdr-spaces-navigation/cards/data.js                  # 0 (names filled in)
herdr-app status | grep errors                                                          # errors: []
```

By eye (after `layout/` and `keys/`): each space is a card, its name in its colour, with no
letter tile or branch, and lists only its agent tabs, as cards; Work and Personal are headings
with a thin line, no folder tile; a working agent's bar breathes; a card in a repository with a
PR shows git, PR and CI chips; a
freshly started Claude session's card shows its model row within about a second, the model's
name and sparkle in its colour (Fable fuchsia, Opus blue); a Codex session's card shows its model
row (`Sol 6.2` in blue) once its footer has been drawn; a space whose first agent works in a
worktree is a card in its own place, and drags like any other.
Don't click cards in my window to test them; `test/panel.test.js` drives clicks and keys
through `test/harness/`.

## Gotchas

- Saving any file in the mod folder reloads it and empties its caches: wait about 10 s before
  judging the cards.
- Once the Claude in a terminal moves to a new session, it keeps the earlier sessions inside
  `sessions/<pid>.json` (`formerNames`, each with its own `sessionId`).
  `helpers/agent-state.sh` reads only the record's top level. Before 2026-12-22 a plain `sed`
  took the last `sessionId`, so the card showed the old session's model, context, tasks and
  subagents. `usage-limits/helpers/session.sh` reads the record the same way: change them together.
- `cards/model.js` mirrors `usage-limits/`' status parsing (Claude's and `parseCodexStatus`),
  model colours and ctx colours; change them together.
- The header of `mod/main.js` points to `LICENSE-APACHE` and `NOTICE`, which aren't in the
  folder (they weren't on the original machine either). Take them from upstream before
  publishing this mod anywhere.
- A redraw has about 50 ms before Herdr stops it ("This view could not be re-rendered …
  interrupted", GOTCHAS 20). `render` reads `spaces()`, `panes()` and `terminals()` once into
  `this.frame`, and its helpers (`ordered`, `grouped`, `foldered`, `machineLoading`, `card`) read
  that: don't call them outside `render`. Before 2026-12-17 the terminals were read once per card;
  with 21 cards a redraw took 25–31 ms in `herdr-app check`, 16–19 ms after.
