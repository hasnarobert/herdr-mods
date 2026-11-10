# Git panel: what this copy is

The user's Git panel (since 2026-11-07): committing and branch management for the repository of
the focused terminal. Diffs stay in the Review panel (`mods/annotator`).

Taken from h4ckm1n-dev/herdr-mods, folder `git/mods/git`, commit `8644634` (2026-11-07), MIT
(both notices in `LICENSE`; icons are Lucide, ISC, `icons/LICENSE-lucide.txt`). That mod is itself a
fork of rabeeh-ta/herdr-git-graph (MIT). This copy is the user's own: don't re-sync it from
upstream. `RECIPE.md` and `docs/` are upstream's and describe upstream's mod, not this one.

## What differs from upstream

- **No diff view.** Clicking a changed file no longer replaces the graph with its diff, the hunk
  buttons are gone (`hunks.js` and the mod's only `sh` call with it), and commit details list
  files without diffs. A changed file's right-click menu and the uncommitted row's menu have
  **Open in Review**, which shows the layout's `changes` block.
- **Linux keys.** The message box commits on **Ctrl+Enter** (⌘ is Super here, and Super+Enter is
  Omarchy's terminal). In a dialog's message field Enter is a new line and Ctrl+Enter confirms.
  Super+C / Super+V work in every text field (`clip.js`, Review's fix: Omarchy sends them as
  Ctrl+Shift+C / V). No key opens the panel.
- **No keyboard mode (the user's call).** Upstream's accent border while the panel holds the
  keyboard, its key hints at the bottom, the keyboard cursor and the list keys (arrows, letters, Tab)
  are gone. Text fields keep their keys; Esc closes the commit details or hands the keyboard back.
- **The Linear look** of the Linear, PRs, CI and Review panels: `ui.js` is Review's (a test keeps
  the two identical apart from the icon folder), `kit.js` restyled (t.background, 14px sides, dim
  26px icon buttons), Linear's refresh icon with its spinner.
- **No sync (the user's call).** Upstream's sync button (pull then push) and its menu are gone. Under
  the header, always: **Fetch**, **Pull** (↓N; fast-forward, or a dialog when diverged: rebase,
  merge or Force push; pull only, never pushes), **Push** (↑N; to the upstream, or Publish without
  one) and **Force push** (asks first). A stopped merge / rebase / cherry-pick / revert replaces that
  row with its banner. Stashing moved to the commit button's ⌄ (Amend, Stash all, Stash staged, each
  stash's Apply / Pop / Drop); `m` opens that menu.
- **Bottom half: Branches | Worktrees | Graph** (the user's order; a segmented switch, remembered, the same size in
  every view). The graph's All / Current and Remotes toggles sit at the right of its Description
  column heading. The header's branch chip opens Branches (upstream's inline dropdown pushed the
  panel down). The title and the tab bar's button use Git's logo (`icons/git.svg`, Simple Icons).
  - **Branches** (`branches.js`): filter, New branch…, local branches (current first, then newest)
    with ↑/↓, gone or local, and age; remote-only branches. Double-click or the hover ✓ checks
    out; right-click has the graph label's menu (merge, rebase onto, rename, delete, push, copy).
  - **Worktrees** (`worktreeview.js`, `worktrees.js`): a "Main checkout" section, then "Worktrees".
    Each row is two quiet lines: the branch with at most two facts on the right (folder missing,
    N uncommitted, merged or N unmerged against the main checkout's HEAD, locked), then the folder
    with the Herdr space showing it as a link (click the row: go there). **Delete worktree…** only: closes
    that space (after git deleted it, so a refusal keeps the space), `--force` only for the
    uncommitted changes it warned about, and "Also delete the branch" (ticked when merged; `-D`
    with a warning otherwise). Runs from the main checkout. **Clean up** runs `git worktree prune`
    when folders are gone. Creating worktrees is left to Herdr's + menu.
- **Committing additions:** the commit button's ⌄ has **Amend last commit…** (message prefilled,
  multi-line; warns when it's pushed) and **Stash staged changes…** (`stash push --staged`).
- **Force push** (`--force-with-lease --force-if-includes`, to the branch's upstream only, never
  plain `--force`): its button, the "diverged" dialog, and offered in a branch's Push dialog when
  the remote refuses a push of the current branch as not a fast-forward.
- **Rewriting commits** (`rewrite.js`), from a commit's right-click: Reword…, Move up, Move down,
  Squash into parent…, Fixup into parent…, Drop…. Only on the straight line below HEAD (a merge
  stops it; never the root), only on a branch, never while an operation is in progress. Each is
  one `git rebase --interactive --autostash --no-update-refs` whose todo is written by
  GIT_SEQUENCE_EDITOR; GIT_EDITOR is `true`, or for Reword prints `$GIT_PANEL_MESSAGE` (the
  message travels in the environment, never through a shell; `commit.cleanup=whitespace` keeps
  `#` lines). A pushed commit's dialog says a force push follows; moves ask only then.
- **Conflicts:** cherry-pick and revert stopped on a conflict show like merge and rebase
  ("Cherry-picking…", "Reverting…"), with Continue, **Skip** (not for a merge) and Abort.
  Continue sets GIT_EDITOR in the environment: upstream's `-c core.editor=true` loses to a
  GIT_EDITOR the person exported (a test with GIT_EDITOR=false proved it).
- **Review's unsent comments:** the commit box warns "N unsent Review comments will be marked
  outdated" from shared `annotator.unsent` (written by Review's sidebar; Review's own commit box
  was removed at the same time).

## Wiring

- `layouts/main-navigation.json`: block `git` in the `panel-body` stack, after `changes`.
- `mods/tabs-run`: a **Git** button (Git's logo) after Review, before PRs; `git` is in its list of
  panels remembered per space. The PRs button there shows GitHub's mark (`mods/tabs-run/github.svg`).

Undo: remove that block and the button, delete this folder, and restore Review's commit box from
its history (see `mods/annotator/NOTES.md`).

## What it runs

`git` in the repository (argv lists, never a shell line), `env` to hand git its settings
(credential prompts off for fetch/pull/push; editors for continue and rewrites), `test -d` to see a
rebase in progress, and `find` for the repository list in a folder of repositories (upstream's
Manygit). No network requests of its own. Herdr stops any command after 30 s: a slow push, hook or
big rebase can be cut off; the banner then shows the operation and Abort puts it back.

## Tests

`node --test --test-reporter=spec tests/*.test.mjs` from this folder (Node 22+). Upstream's files
(`graph`, `actions`, `action-context`, `scm`, `sync`, `branches`, `cursor`, `trust`) plus:

| File | Covers |
|---|---|
| `additions.test.mjs` | No diff view or shell; Ctrl+Enter hints; cherry-pick / revert / skip; Continue with GIT_EDITOR set; force push (and its refusal after someone else pushed); amend; stash staged; the file menu; `ui.js` and icons. |
| `rewrite.test.mjs` | Which commits can be rewritten; the todo lists; reword (with `#` lines), squash, fixup, drop, moves; autostash; refusals (merges, moved HEAD); a conflicting rewrite and Abort; pushed flags. |
| `worktrees.test.mjs` | Parsing the list; dirty and merged; the space showing a worktree; deleting (merged, dirty, from inside it, changed since, main refused); prune. |
| `branch-list.test.mjs` | The Branches view's rows: order, ↑/↓, gone, remote-only. |
| `panel.test.mjs` | The panel drawn as Herdr would (`harness/`: stand-ins for Herdr's modules, real git): the graph view, the Branches and Worktrees views, rewrite menus and the Reword and Amend dialogs, the file and commit menus, Review's warning, the cherry-pick banner. |
| `repos.mjs` | Throwaway repositories (no global config, GIT_EDITOR=false) and Herdr's exec shape. |

Not tested outside the app: what Herdr itself does with the commands (`space.close`, `layout.select`), drag and keyboard handling, and how it looks (check by eye after a change).
