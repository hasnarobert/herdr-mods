# annotator

**Goal** — The **Review** panel: review an agent's local changes inside Herdr (Uncommitted,
Last commit, or Branch against a base), comment on lines or files, send the comments to the
agent in that tab, or ask it a quick question about a line. A full-screen review opens as a
tab from the panel's ↗.

**Applies to** — `~/.config/herdr-app/mods/annotator/`; the layout's `changes` block; the Review
button in `tabs-run/`; saved reviews in `~/.config/herdr-app/data/annotator/reviews/`.

**Status** — a local-only JavaScript build of [jakub-tucek/herdr-annotator](https://github.com/jakub-tucek/herdr-annotator)
(commit `2d118ca`), made 2026-11-06, renamed Review 2026-11-07. Captured 2026-11-10 (herdr-app
0.1.13); 245 tests pass, 1 skipped. The full review follows the panel's comparison since
2026-11-10. Not yet installed on a fresh machine from this repo.

**Depends on** — nothing to load. `pane-header/` titles its full review tab; `git/` reads its
shared unsent-comment count.

---

## Why

I review an agent's work before a PR exists; PR review lives in `pr-flow/`. My decisions:

- **Local changes only**: no GitHub tab, no `gh`, no updater. The mod makes no network requests.
- **No Rust helper and no second repo**: the helper is rewritten in JavaScript inside the mod.
- **No commit box**: committing lives in `git/`. Review shares its unsent comment count
  (`annotator.unsent`) so Git's commit box can warn about it.
- **Left out**: "Order logically" (AI file ordering).
- **The full review shows what the panel shows** (2026-11-10): ↗ opens it in the panel's
  mode and base (Last commit, Branch, Uncommitted), and switches an already open one. Each full
  review keeps its comparison in its `annotator.fullTabs` entry, so a reload keeps it.
- **The Linear look** (rounded frame, 42 px title row, 26 px icon buttons, Popover menus that
  open over the panel, never rows that push it down). `ui.js` holds the shared controls; other
  panels copied it.

`mod/NOTES.md` has every difference from upstream, the wiring, limits, the engine contract and
the tests.

## Apply

1. **Copy** the mod (CLAUDE.md). No names to fill in.
2. Wiring is in `layout/main-navigation.json`: the `changes` block of the `panel-body` stack
   shows `annotator` (the block keeps Herdr's id `changes`). The Review button is in
   `tabs-run/`, with this mod's `review.svg`.
3. No keys are bound. Commands exist if ever wanted: `annotator.submit`, `annotator.ask`,
   `annotator.scope`, `annotator.refresh`, `annotator.full`.

## Verify

```bash
cd ~/.config/herdr-app/mods/annotator && node --test --test-reporter=spec tests/*.test.mjs   # 245 pass, 1 skipped
herdr-app check ~/.config/herdr-app/mods/annotator
herdr-app status | grep errors                                                              # errors: []
```

By eye (after `layout/` and `tabs-run/`): the Review button opens "Review" for the focused
terminal's repository, with Uncommitted / Last commit / Branch; ↗ opens a full review tab
titled "Review".

## Gotchas

- Text fields handle Super+C/V themselves (GOTCHAS 19).
- Herdr refuses to create editor state during render; tests in `tests/panel-harness.mjs` behave
  like Herdr there. Keep it that way when changing the panel.
