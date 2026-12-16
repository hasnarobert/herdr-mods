# Agent cards: design, data and build notes (2026-11-08)

The user's design, chosen from mockups (brainstorm companion, session 4f9948a7): in the Spaces
panel, each **agent tab row** becomes a card. Everything else in this mod stays as it is: folders
and their rules and colours, machines, tab rows, rename, menus, drag, tab keys and branch hints.
(Worktree spaces drawn under their checkout's space went on 2026-12-15: every space is a row of its
own in Herdr's order, its git from its first terminal not in a worktree; `test/spaces.test.js`.)

## Design C2: spaces as cards (2026-12-16)

The user's pick from browser mockups (brainstorm companion, session 4f9948a7, three proposals A, B
and C at real size next to a shot of the sidebar; then C changed twice). Prompted by a colleague's
Herdr whose sidebar showed each project as a card with its agents inside.

- **Every space is a card** (`spaceCard` in main.js): rounded 10, background
  `mix(chrome, hover, 0.42)`, a 1 px border `mix(chrome, border, 0.75)` (a little brighter under
  the pointer), and the space you're in outlined (`mix(raised, foreground, 0.1)`). **12 px between
  cards** (the user's ask: "a bit more" than C's 8, chosen side by side).
- **Its heading** (`row`, 36 px): the name in the space's colour (13 px, semibold; right-click →
  colour, as before), the number of agents (dim), and the chevron that folds them. **No letter
  tile and no `repo · branch`**: the user's agents each work in their own worktree, so one branch
  per space says nothing ("useless for me and I want it gone"). The space menu still gets the git
  it reads for its worktree items. Folded, the heading shows one mark per agent instead of the
  cards, every one the same 9 px circle (`mark`): breathing in the working colour while it works
  (as the card's state bar does, no spinner), filled in the blocked or done colour, a ring when
  idle. A folded Work or Personal heading shows the same mark for the most urgent state inside. Clicks, right-click, drag and the drop line (in the gap above or below
  the card) are the row's, as before.
- **Work and Personal are headings, not cards** (`folderHead`, "headings on a line", the second of
  two styles shown): no folder tile ("the folder is useless here, but the name is useful"); the
  chevron first, the name (12.5 px, semibold), a 1 px line in the theme's border colour running to
  the `+` and the count. 6 px below an open heading, 14 px above every heading after the first, so
  the line between Work and Personal is the divider the user asked for. A folder has no colour
  now: its menu is New space here, Edit folder… and Delete folder (the colour row went too).
- **The agent's card** (cards/view.js, C: "fewer lines, more air"): one rounded block (8) with a
  hairline, the selected one lighter and outlined as before; the state is a **4 px bar** (C had 3;
  the user: "a bit thicker") set inside the left edge, 5 px in and 10 px from top and bottom,
  breathing while the agent works, dashed before it reports. Padding 9/9/10/15. Then the title
  row (20 px), the model line (20 px, 5 px below), and **git, PR, CI and Linear as chips** (20 px,
  rounded 6, 5 px apart, wrapping; 8 px below). Git: the branch and its state (`develop clean`,
  `↑2 · 1 file`). PR: `#482 Draft`; Linear: `ORC-113 In Progress`, each on its state's tint, the
  title on hover (`tooltip`). CI: `CI 12 passed` / `CI 3 of 12` / `CI 2 failed` (`ciRow`'s `chip`),
  the failing check's name on hover. Each chip opens its panel, as the rows did. Todos and
  subagents keep their rows under the chips.
- Tests: `test/space-cards.test.js` (cards, outline, 12 px, folded marks, headings, folding), and
  in `test/panel.test.js` the bar, the chips and their hovers.

## Decisions (the user's)

- Layout **"D + status on the right"**: a card with a 5 px left bar in the agent's state colour,
  shaped as in the mockup: rounded where it meets the card's edge, straight on the inside (the
  user's asks, in turn: no square ends, then not curved inside either, and thicker than 3, twice: 5).
  GPUI doesn't clip children to rounded corners, so the card is two layers: its whole rounded
  shape (7) in the state colour (`edge`, which breathes), and over it the body (background,
  hover, content) starting 5 px in with square left corners (`rounded_r` only). The title row has the
  program icon, the tab name and the age. Under it there's one row per fact, in this order: Model,
  Git, PR, CI, Linear, Todos, Subagents. Each row starts with an icon, then its ID muted (`#482`, `CI`,
  `ORC-113`) and its name, and ends with a small coloured tag on the right holding only the state.
- **Model row, always first** (added 2026-11-08, the user's ask): the model as the status line
  shows it, its effort muted after it (`Opus 5.5 · xhigh`), and `ctx N%` on the right, "ctx" quiet
  and the tag in the status line's colours (green below 50%, yellow from 50, red from 80;
  `cards/model.js`, following mods/usage-limits). From
  `~/.local/state/claude-statusline/<session>.json`, followed as it writes (2026-11-11, the user's
  report: a fresh card had no model for up to 20 s, and a model change took as long). The sidebar
  watches that folder (main.js; `statusWrote` in `cards/data.js`): a session's first write (a
  Claude started, about 0.6 s in on 2.1.322, or a `/clear`) makes every Claude card due on the
  spot; a known session's write re-reads only its file, so `/model` and `/effort` show at once.
  The 3 s / 20 s looks stay as the fallback. Claude agents only. Nothing to click.
  **In the model's colour** (2026-11-12, the user's pick from browser mockups: A, "coloured name",
  with Fable louder): the sparkle and the model's name take its family's colour, any version;
  the effort stays dim. Fable `#ff5cf0` (fuchsia), Opus `#7aa2f7` (blue), Sonnet `#2ac3de`
  (cyan), Haiku `#c0caf5` (pale grey-blue); `MODEL_COLORS`/`modelColor` in `cards/model.js`, the
  row's `tint` in `cards/view.js`. Fixed, not the theme's, and none green, amber or red (the
  cards' state colours). A model of no known family stays grey.
- **Activity: the breathing border.** While the agent works, its border fades 1 → 0.25 → 1 every
  2.2 s (`loop("opacity")`, native). Nothing else moves; "needs you" is still.
- Colours: border = theme `working` / `blocked` / `done` / `idle`; dashed `unknown` before the
  agent reports a status. A settled tab folds to one faded line (opacity .5).
  The tab you're on stands out (the user found a barely lighter shade too subtle): the active
  space row's own highlight (raised), a hairline on its top, right and bottom, and a bright title;
  the other cards' titles are muted. Every card has the hairline, so nothing shifts as the
  selection moves (it matches their background).
- Rows appear only when there is something to show (no repo: no git/PR/CI; no PR: no PR row…).
- **Only agent tabs show** (2026-11-08, the user's ask: "I only want to see the agents"). Tabs
  without an agent (a terminal, a script run, Vim) aren't listed; a space with no agent is its row
  alone, without the chevron that folds tabs.
- **Keys** (2026-11-08, the user's: "only alt + arrow"; keys.json `layout:main-navigation`):
  Alt+Down/Up (`herdr-spaces-navigation.next/.prev`) go to the next/previous space down the list
  as it shows, never to a card in it, and stop at either end (the user's ask). Alt+Right/Left
  (`.next-tab/.prev-tab`) go to the next/previous tab in the space in front, in the tab bar's
  order (hidden tabs too), and stop at either end; one tab: nothing (`nextStop`, `nextTab` in
  logic.js). Alt+Left/Right were `pane.go:left/right` (global); Alt+H/L still are.
- Clicks: Git row → Git panel on the agent's terminal; PR row → PRs panel at that PR; CI row →
  CI panel filtered to the branch; Linear row → Linear panel at the issue; the card itself → the
  tab (as before: double-click renames, right-click menu, drag).
- Todos: the item in hand, `done/total` tag, a 2 px bar under the row; **hover shows the whole
  list** (HoverCard). All done: "All N done", green tag, full green bar.
- Subagents: one row, `N subagents` + most urgent state tag (`2 working`, `1 needs you`, `done`)
  and a chevron; **click unfolds** one line per subagent (status dot, breathing while working; name;
  what it does; age). **No hover summary** (the user dropped it).
- Worktree agents: the Git row adds `· worktree`; `merged` (purple) when the branch is merged.

## Row states (from the approved sheet)

- Git: `↑2 · 4 files` (ahead and/or uncommitted), `clean`, `↓3` (behind, red arrow), `↑2 ↓5`
  (diverged), `not pushed` (no upstream), op stopped (warn icon red, "Rebasing" / "Merging" /
  "Cherry-picking" / "Reverting", tag `Conflicts` red or `Paused` yellow), detached (`detached at
  3f9c2a1`), worktree (`· worktree`), `merged` (purple: PR merged and nothing new, or upstream gone
  and HEAD in the default branch).
- PR: Draft (grey), Open (green), Approved (green), Changes (red, changes requested), Conflicts
  (red, mergeable CONFLICTING), Merged (purple), Closed (grey tag, red icon). No PR lookup on the
  repo's default branch (an old merged PR would show).
- CI count (confirmed by the user 2026-11-09, keep it): GitHub's statusCheckRollup for the branch's tip
  on GitHub, i.e. every job of every workflow the push (or PR) started, matrix entries each, plus
  outside services' commit statuses (Expo EAS), skipped ones left out; not steps, and not scheduled,
  manual or workflow_run runs (GitHub leaves those out of the rollup).
- CI (check runs + status contexts on the branch's remote tip): Running `X of N checks` (yellow),
  Passed `N checks` (green), Failed `<first failing> +K` (red), Queued (grey), Cancelled (grey).
- Linear (by state type): Backlog, Todo, In Progress (started, yellow), In Review (a started state
  named like review, green), Done (purple), Canceled (grey, title struck through).
- Todos: `3/7` (grey tag, yellow bar), `0/5`, `All 7 done` (`7/7` green, green bar).
- Subagents: `2 working` (yellow), `1 needs you` (red), `done` (blue).

## Data

- Git: `helpers/git-state.sh <cwd>` (one exec): `git status --porcelain=v2 --branch` plus marker
  lines: `@top`, `@common` (worktree when the common dir isn't `<top>/.git`), `@op`, `@remote`
  (origin URL), `@default` (origin/HEAD), `@merged` (upstream gone and HEAD in the default branch).
  Refreshed when the agent's status changes, every 15 s while it works and every 60 s otherwise.
- PR + CI: one `gh api graphql` per GitHub repo, every branch shown in it as aliases:
  `repository { ref(qualifiedName) { target { ... on Commit { oid statusCheckRollup { state
  contexts(first:100) { CheckRun{name status conclusion} StatusContext{context state} } } } } }
  pullRequests(headRefName, first:1, states:[OPEN,MERGED,CLOSED], orderBy CREATED_AT DESC) {
  number title url state isDraft reviewDecision mergeable headRefOid } }`. Every 45 s, or every
  20 s while a check is running.
- Linear: `linear api` (the CLI the Linear panel uses; it keeps its own login). Team keys once a
  day (`teams { nodes { key } }`), then `issue(id:)` per key, aliased, every 120 s. The key comes
  from the branch name, then the tab name, then the PR title (only workspace team keys count).
- Agent's own work (Claude Code, this computer): `hc get <terminal>` gives the foreground pid →
  `helpers/agent-state.sh <pid> ~/.claude ~/.claude-<work>` → `<profile>/sessions/<pid>.json` (the
  session id and cwd) → the tasks in `<profile>/tasks/<session>/*.json`, the subagents in
  `<profile>/projects/<proj>/<session>/subagents/agent-*.meta.json` (no `finished` while running,
  `"finished": true` after; checked live) with the jsonl mtimes. If the tasks folder is empty, the
  TaskCreate/TaskUpdate/TodoWrite lines replayed from the transcript (grep -F, then parsed). Subagents shown:
  running, or finished within 15 min. A running one with no write for 10 min counts as stopped.
  Herdr children (`terminals()` with `parent` = the agent's terminal) are subagents too.
  Every 3 s while working, 20 s otherwise.
- Codex agents (2026-12-16; a pane whose agent Herdr reports as `codex`): `hc get <terminal>` gives
  the foreground pid → `~/.local/state/codex-statusline/<pid>.json`, kept by the user's Codex
  status-line provider (`usage-limits/` Apply 5) → `parseCodexStatus` (model, effort, ctx). Re-read
  at once when that file is written (`watchFolder` on the folder, `codexWrote`), else as Claude's.
  No tasks or subagents: Codex keeps none the card could read. GPT tiers coloured as Claude's
  families by how capable they are: Astra as Fable, Sol as Opus, Terra as Sonnet, Luna as Haiku.
  Their names drawn family first (`modelLabel`: `GPT-6.2-Sol` is `Sol 6.2`).
- Remote machines: git through `exec(..., { on })`; no todos or subagents (their files are remote).

## Panels (hooks added to the user's copies)

- Git: `pane.focus {pane}` on the agent, then `layout.select {stack: "panel-body", child}` +
  `layout.show {id: "panel"}`. When the tab is in another space, the panel opens 300 ms after
  `tab.select`, because tabs-run restores each space's own panel on a switch (see syncPanel).
- PRs (`mods/pr-flow`): new shared `pr-flow.open` `{ url, at }`, read in render (like Linear's
  `linear.open`): opens that PR's details.
- CI (`mods/ci-dash`): new shared `ci-dash.open` `{ cwd, branch, at }`: once its repo is resolved
  for that folder, filters Runs to that branch (follow off).
- Linear: the existing `linear.open` `{ id, at }`.

## Files

- `cards/color.js`: mix(a, b, amount) on hex colours.
- `cards/git.js`: parseGitState, gitRow.
- `cards/github.js`: branchesQuery, parseBranches, prRow, ciRow.
- `cards/linear.js`: issueKey, issuesQuery, parseIssues, linearRow.
- `cards/agent.js`: parseAgentState, replayTasks, todoRow, subagentsRow, subagentLines.
- `cards/card.js`: cardModel (state, border tone, age, rows), age(), isClaude, isCodex.
- `cards/view.js`: drawing (gpui).
- `cards/data.js`: the refresh loops (exec, caches); `statusWrote` for the model row; Codex's
  `fetchCodex` and `codexWrote`.
- `cards/model.js`: parseModelStatus, parseCodexStatus, contextLevel, modelRow, modelColor, modelLabel, statusIds (a copy of mods/usage-limits').
- `helpers/git-state.sh`, `helpers/agent-state.sh`.
- `icons/*.svg`: the row icons (one colour, tinted).
- `test/*.test.js`: node --test --test-reporter=spec test/*.test.js (from this folder);
  `test/panel.test.js` drives main.js through `test/harness` (stand-ins for Herdr's modules);
  `test/data.test.js` drives `CardData`'s model row timing against a small stand-in world;
  `test/spaces.test.js` checks spaces with agents in worktrees (order, no branch, drag);
  `test/space-cards.test.js` the space cards and the Work/Personal headings (design C2);
  `test/codex.test.js` Codex cards (tier colours, the status file, the watch).

## Progress

- [x] color + git parsing/rows (tests)
- [x] github query/parse/rows (tests; query checked live against a work repository)
- [x] linear key/parse/rows (tests; `linear api` checked live: a missing issue nulls the whole answer)
- [x] agent state, task replay, todo + subagent rows (tests)
- [x] card model (tests), cardTargets, prBranch/ciBranch (CI on the default branch, PRs never there)
- [x] helpers (tests against a throwaway repo and a fake profile; run on the real repos)
- [x] data loops + view + main.js wiring (test/panel.test.js through test/harness)
- [x] pr-flow and ci-dash hooks
- [x] live check of the todo and subagent rows on a real Claude session (a staged task list and a
      background subagent on this session's own card, then removed)
- [x] notes, memory

## Found while building

- `hc(["get", t])` from a mod gave no usable answer; `exec("hc", ["get", t])` does (as usage-limits).
- Saving any file in the mod folder reloads it and empties the caches: wait ~10 s before a shot.
- Long-lived branches keep old PRs (develop's closed release PR #1): merged/closed PRs show only
  while the branch is still the PR's head.
- Not checked live (needs the pointer): the todo row's hover card and the unfolded subagents. The
  harness covers what they draw and do.
- Clicks were tested in the harness, not in the user's window (switching tabs and panels there
  would interrupt them).

## Undo

Restore `herdr-spaces-navigation`, `pr-flow` and `ci-dash` from
`~/.local/state/herdr-mod-backups/2026-11-08-agent-cards/`.
Only the Alt+arrow keys: restore `main.js`, `logic.js`, `CARDS.md`, `test/` and `~/.config/herdr-app/keys.json`
from `~/.local/state/herdr-mod-backups/2026-11-08-alt-arrows/`.
Only the agents-only listing: restore `main.js`, `logic.js`, `CARDS.md` and `test/panel.test.js` from
`~/.local/state/herdr-mod-backups/2026-11-08-agents-only/`.
