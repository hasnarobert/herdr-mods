# Files (filetree)

The Files panel: a file tree with git status per file and folder, a branch summary, search across
folders you haven't opened, previews, and (with the Claude Code hook) the files Claude reads,
writes and commits, lit up as it works and listed under Recent.

From [cybertron288/herdr-mods](https://github.com/cybertron288/herdr-mods/tree/main/filetree)
(MIT, see `LICENSE` and `THIRD_PARTY_NOTICES.md`), commit `34e7c33` (2026-11-03), installed
2026-11-07. Upstream is a port of claude-code-filetree (Kurt Buhler, MIT). It does not follow
upstream releases.

## What differs from upstream

- **The hook runs on Node, not bun.** `bridge.mjs` is upstream's `bridge.ts` as plain JavaScript:
  the types are gone and stdin is read with Node's stream. Behaviour is unchanged.
- **Drawn like the Linear, PRs, CI and Changes panels.** `ui.js` is a copy of
  `mods/annotator/ui.js` (a mod can only import its own files), the same apart from the folder its
  icons come from; a test checks that the two stay the same.
  - a rounded, bordered frame on the lighter `background`, never `chrome`
  - a 42 px title row ("Files" and the folder), with a segmented Tree | Recent switch (the
    tab-bar button is "Files" with this mod's tree icon, `folder-tree.svg`)
  - 26 px icon buttons instead of text glyphs: up a folder, back to the focused pane's folder,
    collapse all, and a view-options menu (a Popover) with hidden files, sizes instead of dates,
    and clearing Recent
- **Nothing moves.**
  - The footer is always there: the selection, else the folder.
  - The git summary keeps one height while loading and outside a repository.
  - The filter row is the same in Tree and Recent.
  - "Folders show their first 2000 entries" and "First 200 matches" are the list's last row,
    not lines under it.
- **No "Copied" toast.** What worked needs no message; errors and guidance are still toasts.
- **Super+C / Super+V / Super+X work in the filter box.** Omarchy sends them as
  Ctrl+Shift+C/V/X, which Herdr's text fields don't handle; the panel does it, as Changes does.
- **Links to folders are folders.** They open like one, show ` ↪`, and their size counts the folder.
- In a preview, `y` / `Y` copy the path and `a` sends `@path` to the agent, as in the tree.
- The context menu is exactly as tall as its items (a remote folder has fewer).

## Wiring

- `layouts/main-navigation.json`: the `files` block of the right panel's stack shows this mod (it
  showed `file-icons`, the old Files panel, until 2026-11-07).
- `mods/tabs-run`: the Files button opens it, with this mod's tree icon, remembered per space like
  the others. Spaces that last showed the trial "Tree" block (`filetree`) are mapped to Files.
- It loads its file icons from `mods/file-icons/icons/`: keep that mod, though no layout shows it
  any more. `icons.js` is a copy of file-icons' and must stay the same.
- The Claude Code hook is in both profiles, `~/.claude/settings.json` and
  `~/.claude-<work>/settings.json`: `node ~/.config/herdr-app/mods/filetree/bridge.mjs` (written as an absolute path)
  on PreToolUse (Bash), PostToolUse (Read|Grep|Glob|Write|Edit|MultiEdit|NotebookEdit|Bash),
  PostToolUseFailure (Bash) and UserPromptSubmit, timeout 5 s. It always exits 0, so it never
  stops a tool call; a run takes about 25 ms.
- Activity file: `~/.local/state/herdr-filetree/activity.jsonl`, shared by both profiles (paths and
  commit subjects, never file contents; past 256 KB it keeps the last 400 lines).
- Settings: `config.json` (upstream's: `activity`, `follow`, `column`, `open`).
- The files as they were before the wiring: `~/.config/herdr-app/data/filetree/backup-2026-11-07/`.

To go back to the old Files panel: set the `files` block's `content.mod` to `"file-icons"` and the
Files button's icon in `mods/tabs-run` to `mods/files/file.svg`. The hook can then go too: the four
entries in both settings files.

## What it runs

No network. `git` (read-only: `--no-optional-locks`, no fsmonitor, no index refresh), `sh` with
`stat`, `find` and `du`, `mkdir -p` for the activity folder, and `xdg-open` for Open and Show in
folder. Every 10 s while it runs (from the first time the panel is shown, hidden or not) it
re-lists the open folders and runs 4 git commands; a local folder also refreshes at once on change.

## Tests

`node --test --test-reporter=spec tests/*.test.mjs` from this folder (Node 22+).

| File | Covers |
|---|---|
| `bridge.test.mjs` | The hook run as Claude Code runs it (`node bridge.mjs`, JSON on stdin): reads, writes, mentions, timed shell commands, a real git commit, bad input, trimming. |
| `filetree.test.mjs` | The panel on a real folder: links to folders, no toast on copy, Super+C/V, the footer, the limit row, the Linear look and its "Files" title, the options menu, icons, and that `ui.js` matches Changes'. |

`tests/harness.mjs` runs `main.js` without Herdr: the imports are recording stand-ins; programs and
file reads are real, on a throwaway folder.
