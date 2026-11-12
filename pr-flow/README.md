# pr-flow

**Goal** — The **PRs** panel, for the focused terminal's repository (like the CI panel): my
open PRs there (and every PR an agent opened there), where each is (CI, reviews, conflicts,
ready to merge), with its diff, Copilot's review, and buttons to address comments, fix CI or
merge. A dot on the PRs button when one of them needs me, kept up to date even while the panel
is closed.

**Applies to** — `~/.config/herdr-app/mods/pr-flow/`; the layout's `prs` block and invisible
`pr-watch` floating block; the PRs button in `tabs-run/`.

**Status** — from [jjangsky/herdr-pr-flow](https://github.com/jjangsky/herdr-pr-flow) 0.5.0
(MIT), with local changes made in November 2026. Captured 2026-11-10 (herdr-app 0.1.13, gh
2.103.3); its 51 tests pass. Lists only the current repository since 2026-11-10; Update branch,
bypass merging and the Merge section since 2026-11-11; opens at the focused branch's PR, and
follows tab and space switches, since 2026-11-12. Not yet installed on a fresh machine from this
repo.

**Depends on** — `gh`, logged in. `linear/` (optional: Linear keys in PR titles open it).

---

## Why

PR review happens here; local review happens in `annotator/`. The local changes (all listed in
the header of `mod/main.js`):

- **Three copies by `props.screen`**: the panel, the viewer pane, and `watch`, an invisible
  floating block that keeps checking while the panel is hidden or was never opened. Only one
  copy checks GitHub at a time; they share the PR list (`pr-flow.tracked`), and the checking
  one writes what needs me (`pr-flow.attention`) for the PRs button's dot.
- **Only the focused terminal's repository** (2026-11-10, `here.js`): found as the CI panel
  finds it (the focused pane, its tab, its space, else the last one) from the git remote, and
  followed every second. The header names it; a folder without a GitHub remote says so. The
  owner/repo chips are gone. **The dot counts only that repository's PRs** too.
- **Opens at the focused session's PR** (2026-11-12, `here.js` associatedPr, `main.js` noteOpen):
  opening the panel shows the PR whose head is the branch the focused terminal is on, else the
  list; Back still goes to the list. While it shows, switching to another tab or space does the
  same for that one; staying in the tab keeps what I opened, and clicking the panel isn't a
  switch. A merged or closed PR counts only while the branch's tip is still its head (as the
  Spaces cards decide), and an agent card's PR row still opens its own PR. Only PRs the panel
  lists (mine), so a teammate's branch shows the list.
- **Which PRs are known**: my open PRs everywhere (`mine: true`), my open PRs in every repo an
  agent is in and in the current one, and any PR on an agent's branch. Teammates' PRs are not
  listed.
- **Linear keys** in a PR's title or branch open the Linear panel at that issue
  (`linear.open`). The Spaces cards open a PR here (`pr-flow.open`).
- **Copilot's latest review**, a "review again" button, **Address comments**, **Fix CI** and
  **Update branch** (each sends the PR's Claude session a prompt), and **merge** with the repo's
  allowed methods and a Confirm step.
- **The merge button has its own Merge section** right after Progress, whenever a merge is
  possible; the steps only show states (Update branch stays under Behind base).
- **Bypass rules and merge**, as GitHub's UI offers it to admins: on a PR that isn't ready but has
  no conflicts and isn't a draft, when I may bypass what blocks it, GitHub's box "Merge without
  waiting for requirements to be met (bypass rules)" sits above the button; ticked, the button
  turns red ("Bypass rules and squash") and Confirm runs `gh pr merge --admin`, pinned to the
  commit shown. GitHub's `viewerCanMergeAsAdmin` stays false when the bypass comes from a ruleset,
  so `gh.js canBypass` reads it as the UI does: every ruleset with a rule that can block a merge
  lets me bypass it (`current_user_can_bypass` always or pull requests only; Copilot review,
  deletion and force-push rules don't count), and classic protection is absent or leaves admins
  out. Read once per repository and base every 30 minutes.
- **Update branch** (2026-11-11) sits under the Behind base step. The prompt merges the base in
  (`git merge origin/<base>`, as GitHub's own Update branch does: no rebase, no force push),
  resolves conflicts or asks, builds and tests, commits, and doesn't push. "Behind" is GitHub's
  `viewerCanUpdateBranch` as well as its merge state: the merge state is one word, and a running
  check (`UNSTABLE`) or a review rule (`BLOCKED`) hides `BEHIND`.
- Ctrl+Enter sends a diff comment (Super+Enter is Omarchy's terminal key).

It writes to GitHub only when I send a diff comment, ask Copilot for a review, or confirm a
merge (with `--admin` only when I ticked "bypass rules"); it types into a session only on Address
comments, Fix CI or Update branch.

## Apply

1. **Copy** the mod (CLAUDE.md). No names to fill in.
2. Wiring is in `layout/main-navigation.json`:
   - block `prs` in the `panel-body` stack: `{"mod": "pr-flow", "props": {"mine": true}}`;
   - the `work` column's floating block `pr-watch`:
     `{"mod": "pr-flow", "props": {"screen": "watch", "mine": true}}`, bottom/end. It draws
     nothing; it only keeps the watcher running from app start.
   - The PRs button in `tabs-run/` (GitHub's mark, `tabs-run/github.svg`) shows the dot.

## Verify

```bash
cd ~/.config/herdr-app/mods/pr-flow && node --test --test-reporter=spec test/*.test.js   # 51 pass
herdr-app check ~/.config/herdr-app/mods/pr-flow
gh auth status
herdr-app status | grep errors                     # errors: []
# After layout/ and a minute or two: the watcher has written what needs me.
jq '.["pr-flow.attention"]' ~/.config/herdr-app/shared.json   # {"count": …, "failed": false, …}
```

By eye (after `layout/` and `tabs-run/`): the PRs button opens the focused repository's PRs,
its name in the header; focusing a terminal in another repository switches the list, and one
outside any repository shows "Not a GitHub repository". Opening the panel from a terminal on a
branch with a PR shows that PR; switching tabs while it's open switches to that tab's PR or the
list. A PR opens its steps (CI, review, merge); a PR behind its base shows Behind base with an Update branch button, even while a check
runs; a ready PR, or a blocked one I may bypass, has a Merge section after Progress (the bypass
box above the button when blocked). Don't merge, comment, ask Copilot or press Update branch to
test it.

## Gotchas

- A panel in a stack starts only when first shown; that is why `pr-watch` exists (GOTCHAS 13).
- Copies don't share module state, hence the shared keys (GOTCHAS 12).
