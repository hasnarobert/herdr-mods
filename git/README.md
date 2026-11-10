# git

**Goal** — The **Git** panel, lazygit-like, for the focused terminal's repository: stage,
unstage, discard and commit; fetch, pull and push; branches, merge, rebase, cherry-pick and
revert; reword, squash, fixup, drop and move commits; a commit graph; worktrees (show and
delete). Diffs stay in Review.

**Applies to** — `~/.config/herdr-app/mods/git/`; the layout's `git` block; the Git button in
`tabs-run/`.

**Status** — from [h4ckm1n-dev/herdr-mods](https://github.com/h4ckm1n-dev/herdr-mods)' `git`
(commit `8644634`, a fork of rabeeh-ta/herdr-git-graph, both MIT), installed and changed
2026-11-07. Captured 2026-11-10 (herdr-app 0.1.13, git 2.x); its 53 tests pass. Not yet
installed on a fresh machine from this repo.

**Depends on** — `git`. `annotator/` for "Open in Review" and the unsent-comments warning.

---

## Why

I'm used to lazygit and want those commands inside Herdr without duplicating Review. My
decisions:

- **Git does the committing**; Review's commit box was removed.
- **No diff view**: "Open in Review" sits on the file and uncommitted-row menus instead.
- **Rewriting commits included** (a scripted `rebase -i`, `rewrite.js`).
- **Worktrees: show and delete only.** Deleting also closes the space showing it. Creating is
  left to Herdr's + menu.
- **No sync indicator**: Fetch, Pull, Push and Force push always show as a row under the
  header. Pull never pushes. Force push is `--force-with-lease --force-if-includes`.
- **The view switch never changes size**; the worktrees view stays airy.
- **No key opens the panel.** The commit box commits on Ctrl+Enter (Super+Enter is Omarchy's
  terminal key).
- Git's official logo on its button; GitHub's mark on the PRs button.

`mod/NOTES.md` lists every difference from upstream. `RECIPE.md` and `docs/` are upstream's.

## Apply

1. **Copy** the mod (CLAUDE.md). No names to fill in.
2. Wiring is in `layout/main-navigation.json` (block `git` in `panel-body`, after `changes`)
   and in `tabs-run/` (the Git button, with `mods/git/icons/git.svg`).

## Verify

```bash
cd ~/.config/herdr-app/mods/git && node --test --test-reporter=spec tests/*.test.mjs   # 53 pass (real git in temp repos)
herdr-app check ~/.config/herdr-app/mods/git
herdr-app status | grep errors                                                        # errors: []
```

By eye (after `layout/` and `tabs-run/`): the Git button opens the panel for the focused
repository, with the Fetch/Pull/Push row and the commit box. Don't commit, push or rewrite in
one of my repositories to test it; the tests cover those.

## Gotchas

- Herdr stops any command after 30 s: a slow push, hook or big rebase can be cut off. The
  banner then shows the operation, and Abort puts it back.
- Editors for continue and rewrites are passed via `GIT_EDITOR` / `GIT_SEQUENCE_EDITOR` (an
  exported `GIT_EDITOR` beats `-c core.editor`).
