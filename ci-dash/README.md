# ci-dash

**Goal** — The **CI** panel: the focused repository's GitHub Actions runs, with filters (branch
or "follow my branch", workflow, status, trigger, author, hide bots), dispatch, artifacts, and
**Investigate** on a failed run: a new worktree and space where Claude Code finds the root
cause and fixes it.

**Applies to** — `~/.config/herdr-app/mods/ci-dash/`; the layout's `ci` block; the CI button in
`tabs-run/`.

**Status** — from [cybertron288/herdr-mods](https://github.com/cybertron288/herdr-mods)' ci-dash
(MIT, see `THIRD_PARTY_NOTICES.md`), with local changes made in November 2026. Captured 2026-11-10
(herdr-app 0.1.13, gh 2.103.3); its 2 tests pass. Not yet installed on a fresh machine from this
repo.

**Depends on** — `gh`, logged in; `git` (Investigate's worktree); `app-settings/` (Herdr must
know `claude-<work>`).

---

## Why

The local changes (all in the header of `mod/main.js`):

- **It asks GitHub only while it shows**: hidden in the stack, its timer does nothing, and it
  catches up once when shown again. No notifications from a hidden panel.
- **Cancel and Rerun ask first** ("Cancel run #N?").
- **Back from a run like the PRs panel** (2026-11-10): inside a run, a borderless chevron
  "Runs" sits at the top-left where the title is (the same look as PR Flow's "List"). The
  repository, refresh, tabs and the run's buttons all stay.
- **Filters asked of GitHub**, not picked from the latest 30 runs, kept per repository in
  shared `ci-dash.filters`.
- **The Spaces cards open it filtered to an agent's branch** (shared `ci-dash.open`).
- **Investigate**: a new git worktree on `fix/<workflow>-<run>`, opened as a new space with
  Claude Code asked to find the root cause and fix it. Repositories of the work GitHub
  organisation get the work account (`claude-<work>`), every other one `claude`.

## Apply

1. **Copy** the mod and **fill in the names** (CLAUDE.md): `investigate.js` has
   `WORK_ORG = "<WorkGitHubOrg>"` and `WORK_CLAUDE = "claude-<work>"`.
2. Wiring is in `layout/main-navigation.json` (block `ci` in `panel-body`) and in `tabs-run/`
   (the CI button, after PRs).

## Verify

```bash
H=~/.config/herdr-app
cd $H/mods/ci-dash && node --test --test-reporter=spec test/*.test.js   # 2 pass (the run view, with Herdr stand-ins)
herdr-app check $H/mods/ci-dash
grep -n 'WORK_ORG =' $H/mods/ci-dash/investigate.js      # the real organisation, no <placeholder>
gh auth status
herdr-app status | grep errors                           # errors: []
```

By eye (after `layout/` and `tabs-run/`): the CI button opens the runs of the focused
repository, with the Branch / Workflow / Status / More filters; a run shows "‹ Runs" at the
top-left. Don't cancel, rerun, dispatch or investigate to test it.

## Gotchas

- Its CI view and the Spaces cards' CI row count different things on purpose: the cards count
  check runs (jobs) of the head commit, this panel lists workflow runs.
