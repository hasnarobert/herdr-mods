# Review (local annotator)

The Review panel (it was called Changes until 2026-11-07): review an agent's local changes inside Herdr: pick what to compare (Uncommitted, Last commit,
Branch), comment on lines or files, send the comments to the agent in that tab, or ask it a
quick question about a line or hunk.

This is a local-only build of [herdr-annotator](https://github.com/jakub-tucek/herdr-annotator)
(MIT, see `LICENSE`), taken from upstream commit `2d118ca` (v0.2.0 plus later commits) on
2026-11-06. It does not follow upstream releases.

## What differs from upstream

- **No Rust helper.** Upstream's `herdr-annotator` binary is rewritten in JavaScript inside this
  mod: `engine.js` (requests), `git.js` (reading the checkout), `anchor.js` (finding comments
  again after code moves), `store.js` (saved reviews), `deliver.js` (send and ask), `bytes.js`.
  `runtime.js` connects the engine to Herdr.
- **No GitHub.** The GitHub tab, PR threads, replies and every `gh` call are removed.
- **No updater.** The release check (api.github.com) and the in-app update are removed.
- **No AI file ordering** ("Order logically", OpenCode/Pi). With these three gone the mod makes
  no network requests.
- **Instant refresh**, carried over from Herdr's shipped `changes` panel (sidebar only).
- **No commit box (since 2026-11-07).** Committing moved to the Git panel (`mods/git`), at the
  user's request; this mod no longer writes to a repository at all. The warning the commit box
  gave lives on there: the sidebar shares its unsent comment count per checkout in shared
  `annotator.unsent` (`{"<machine>|<repo root>": {count, head}}`, written only when it changes,
  Uncommitted comparison only), and the Git panel's commit box warns while `head` is still HEAD.
- A repository's own Git settings cannot change what is read (`diff.suppressBlankEmpty`
  misnumbered lines upstream).
- A review that reaches a limit (500 comments, or 1 MiB saved) makes room by dropping its
  oldest sent or resolved comments. Unsent comments are never dropped.
- Registrations of closed review tabs are forgotten instead of piling up in `shared.json`.
- Switching checkouts while the panel is open no longer fails. Herdr starts a spawned task
  inside the render call and refuses to create editor state there; upstream created the
  general-note editor at the start of that task ("TextareaState.new(…) cannot run during
  render"). `tests/panel-harness.mjs` now behaves like Herdr in both respects.
- The base list leaves out a remote's HEAD alias, which newer Git prints as plain `origin`.
- **The full review shows the panel's comparison** (2026-11-10, the user's ask). ↗ opens it in
  the panel's mode and base (Last commit stays Last commit, Branch stays Branch), instead of the
  mode last used in a full tab; on a full review that is already open, ↗ switches it. Each full
  review keeps its comparison in its `annotator.fullTabs` entry (`comparison: {mode, base,
  explicit, at}`), so a reload or restart shows the last one it showed. The saved full-review
  preference (`annotator.fullPreferences.mode`) only applies to a full review with neither.
- **Ask from the comment box.** The comment box switches between Comment and Ask: in Ask, the
  text is a question about the selected lines (or the file's diff) sent to the idle agent, and
  nothing is saved. An agent herdr-core reports as "done" (finished its turn) counts as idle.
- **No message lines.** Nothing is written as a line in the panel: a saved comment needs no
  confirmation (it shows in the diff), and errors and guidance are Herdr toasts.
- The review tab's pane header says "Review" and the checkout's folder: `layouts/main-navigation.json`
  uses `mods/pane-header`, a clone of Herdr's shipped `pane` header (0.1.13) whose only change
  is that title. To go back, set the layout's pane header `content.mod` to `"pane"`. A clone
  doesn't get Herdr's future updates to the shipped header.
- **Restyled to match the Linear, PRs and CI panels** (`ui.js`): Linear's frame, title row,
  refresh button and lighter background; a segmented switch for Uncommitted / Last commit /
  Branch; menus are Popovers that open over the panel (Branch's base, file actions, the review
  tab's view options) instead of rows that push it down; the file list and the review tab's
  Comments pane each hide with a panel icon in their own header. Split view keeps both halves
  the same width on rows where one side is empty.

## Wiring

- `layouts/main-navigation.json`: the `changes` block of the right panel shows this mod. Its
  tab-bar button (`mods/tabs-run`) is labelled Review, with this mod's `review.svg` (a speech
  bubble holding + and −); the block keeps the id `changes`.
  To go back to Herdr's own panel, set that block's `content.mod` back to `"changes"`.
- The full review tab opens from the ↗ button in the panel's own title row (nothing is added
  to the tab bar).
- Saved reviews: `~/.config/herdr-app/data/annotator/reviews/` (folder mode 700), one JSON file
  per checkout and comparison, plus one small receipt per question asked.
- The files as they were before the wiring: `~/.config/herdr-app/data/annotator/backup-2026-11-06/`.

Commands for `keys.json` (none are bound): `annotator.submit`, `annotator.ask`,
`annotator.scope`, `annotator.refresh`, `annotator.full`.

## Limits

- A diff over 2,000 rows stays hidden until "Load large diff"; the ceiling is 8 MiB and 50,000
  rows, which is also where Herdr cuts a command's output.
- Full review tabs refresh every 15 seconds; only the sidebar follows file changes at once.
- Checkouts on other machines go through Herdr's `exec`. That path is covered by tests with a
  fake machine and has never run against a real one.

## Tests

`node --test --test-reporter=spec tests/*.test.mjs` from this folder (Node 22+).

| File | Covers |
|---|---|
| `engine.test.mjs` | Upstream's helper behaviour tests (`tests/reviews.rs`), ported one for one. |
| `engine-local.test.mjs` | What upstream did not need: Herdr's read and output limits, hostile Git settings, a full review. |
| `anchor.test.mjs` | The diff parser and comment anchors on their own. |
| `panel-engine.test.mjs` | The panel driving the real engine on a real repository: the two halves agree on requests and results. |
| `mod.test.mjs` | The panel and the full review tab (upstream's tests, minus the removed features, plus instant refresh, no commit box, and the shared unsent count). |
| `review.test.mjs`, `syntax.test.mjs`, `draft.test.mjs` | Upstream's helper tests. |

`tests/support.mjs` gives the engine a Node-backed `io` that behaves like Herdr's runtime,
throwaway repositories, and a fake herdr-core. `tests/panel-harness.mjs` runs `main.js` and
`full.js` without Herdr. No test talks to a real `hc` or a real agent.

## Engine contract

`createEngine(io).handle(request)` resolves with what upstream's helper returned under `data`
and rejects with `Error(message)`; messages are upstream's exact strings.

Operations (`request.op`): `snapshot`, `add`, `edit`, `delete`, `resolve`, `read`, `export`,
`send`, `ask`. Request and response shapes are upstream's (`src/model.rs`), minus `threads`
and the `github`, `github_read`, `github_reply`, `order`, `order_models` operations.

`io` is everything the engine may touch:

| Member | Behaviour |
|---|---|
| `exec(command, args, { on })` | Runs a program; resolves `{ code, stdout, stderr }` whatever the exit code; rejects only if it cannot start. Output is silently cut at 8 MiB (Herdr's limit). `on`: a herdr-core machine name, or null for this computer. |
| `hc(args)` | Runs herdr-core's `hc`; same result shape. |
| `readText(path)` | File text, or null when absent. Rejects above 1 MiB. |
| `writeText(path, text, expected)` | Atomic replace, only if the file still holds `expected` (null: must not exist). Creates parent folders. Rejects otherwise. |
| `ensureDir(path)` | `mkdir -p`. |
| `sha256(text)` | Hex digest. |
| `uuid()` | A fresh id. |
| `stateDir` | Folder holding review stores. |

Stores: `<stateDir>/<sha256(JSON.stringify(scope))>.json` holding `{ version: 1, scope, comments }`,
where the serialized scope is `{ repo, machine }` plus `comparison: { mode, base }` only when it is
not the default (uncommitted, no base). Question receipts: `<stateDir>/question-<sha256>.json`.
There are no lock files: a write that loses the `expected` race re-runs the whole request.

Git is read-only: every command runs as
`git --literal-pathspecs --no-optional-locks -c core.fsmonitor=false -c diff.autoRefreshIndex=false -c diff.suppressBlankEmpty=false -C <repo> …`.

Pure helpers used by tests: `parseDiff(patch)` in `git.js`; `createAnchor(file, selection)` and
`locateAnchor(anchor, file)` in `anchor.js` (`locateAnchor` returns `{ found, selection }`:
`found: false` is an outdated note, `selection: null` with `found: true` is a file note).
