# pr-flow

**Goal** — The **PRs** panel: every open PR of mine (and every PR an agent opened), where it
is (CI, reviews, conflicts, ready to merge), with its diff, Copilot's review, and buttons to
address comments, fix CI or merge. A dot on the PRs button when one needs me, kept up to date
even while the panel is closed.

**Applies to** — `~/.config/herdr-app/mods/pr-flow/`; the layout's `prs` block and invisible
`pr-watch` floating block; the PRs button in `tabs-run/`.

**Status** — from [jjangsky/herdr-pr-flow](https://github.com/jjangsky/herdr-pr-flow) 0.5.0
(MIT), with local changes made in November 2026. Captured 2026-11-10 (herdr-app 0.1.13, gh
2.103.3). No tests. Not yet installed on a fresh machine from this repo.

**Depends on** — `gh`, logged in. `linear/` (optional: Linear keys in PR titles open it).

---

## Why

PR review happens here; local review happens in `annotator/`. The local changes (all listed in
the header of `mod/main.js`):

- **Three copies by `props.screen`**: the panel, the viewer pane, and `watch`, an invisible
  floating block that keeps checking while the panel is hidden or was never opened. Only one
  copy checks GitHub at a time; they share the PR list (`pr-flow.tracked`), and the checking
  one writes what needs me (`pr-flow.attention`) for the PRs button's dot.
- **My open PRs everywhere** (`mine: true`), plus every repo an agent is in.
- **Linear keys** in a PR's title or branch open the Linear panel at that issue
  (`linear.open`). The Spaces cards open a PR here (`pr-flow.open`).
- **Copilot's latest review**, a "review again" button, **Address comments** and **Fix CI**
  (each sends the PR's Claude session a prompt), and **merge** with the repo's allowed methods
  and a Confirm step.
- Ctrl+Enter sends a diff comment (Super+Enter is Omarchy's terminal key).

It writes to GitHub only when I send a diff comment, ask Copilot for a review, or confirm a
merge; it types into a session only on Address comments or Fix CI.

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
herdr-app check ~/.config/herdr-app/mods/pr-flow
gh auth status
herdr-app status | grep errors                     # errors: []
# After layout/ and a minute or two: the watcher has written what needs me.
jq '.["pr-flow.attention"]' ~/.config/herdr-app/shared.json   # {"count": …, "failed": false, …}
```

By eye (after `layout/` and `tabs-run/`): the PRs button opens the list of my open PRs; a PR
opens its steps (CI, review, merge). Don't merge, comment or ask Copilot to test it.

## Gotchas

- A panel in a stack starts only when first shown; that is why `pr-watch` exists (GOTCHAS 13).
- Copies don't share module state, hence the shared keys (GOTCHAS 12).
