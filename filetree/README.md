# filetree

**Goal** — The **Files** panel: a file tree with git status per file and folder, a branch
summary, search across unopened folders, previews, and the files Claude reads, writes and
commits lit up as it works (with a Recent list).

**Applies to** — `~/.config/herdr-app/mods/filetree/`; four Claude Code hooks in **both**
profiles' `settings.json`; the layout's `files` block; the Files button in `tabs-run/`.

**Status** — from [cybertron288/herdr-mods](https://github.com/cybertron288/herdr-mods/tree/main/filetree)
commit `34e7c33`, installed and restyled 2026-11-07. Captured 2026-11-10 (herdr-app 0.1.13,
Node 22.23.3, Claude Code 2.1.322); its 16 tests pass. Not yet installed on a fresh machine
from this repo.

**Depends on** — `file-icons/` (its icons), `prerequisites/` (Node, both Claude profiles).
Its tests also compare `ui.js` with `annotator/`'s, so run them after `annotator/` is in.

---

## Why

The old Files panel (`file-icons/`) had no git summary, search, previews or Claude activity.
I compared both side by side and kept only this one. My decisions:

- **No bun**: upstream's hook (`bridge.ts`) is ported to plain Node (`bridge.mjs`).
- **The hook in both profiles**, so work sessions light up the tree too.
- **The Linear look**, like the other panels; nothing in the panel moves while it loads.

`mod/NOTES.md` lists every difference from upstream, what it runs, and how to go back.

## Apply

1. **Copy** the mod (CLAUDE.md). No placeholders in the code (`NOTES.md` mentions the work
   profile; fill it in like the rest).
2. **Claude Code hooks**, in `~/.claude/settings.json` **and** `~/.claude-<work>/settings.json`
   (back both up; merge into existing `hooks`, never replace them). The command is
   `node <absolute path to>/mods/filetree/bridge.mjs`, timeout 5, on:

   | Event | Matcher |
   |---|---|
   | `PreToolUse` | `Bash` |
   | `PostToolUse` | `Read\|Grep\|Glob\|Write\|Edit\|MultiEdit\|NotebookEdit\|Bash` |
   | `PostToolUseFailure` | `Bash` |
   | `UserPromptSubmit` | (none) |

   ```json
   { "matcher": "Bash", "hooks": [{ "type": "command", "command": "node /home/<me>/.config/herdr-app/mods/filetree/bridge.mjs", "timeout": 5 }] }
   ```
   It always exits 0, so it never blocks a tool call; a run takes about 25 ms. It appends to
   `~/.local/state/herdr-filetree/activity.jsonl` (paths and commit subjects only).
3. Settings stay as shipped in `config.json` (`activity: "reads and writes"`, `follow: true`,
   `column: "date"`, `open: "preview"`).
4. Wiring is in `layout/main-navigation.json` (block `files` in the `panel-body` stack) and in
   `tabs-run/` (the Files button, with this mod's `folder-tree.svg`).

## Verify

```bash
H=~/.config/herdr-app
cd $H/mods/filetree && node --test --test-reporter=spec tests/*.test.mjs   # 16 pass (needs annotator/ installed)
herdr-app check $H/mods/filetree
. ~/.config/work-profile.env
for p in ~/.claude ~/.claude-"$WORK_SLUG"; do
  jq '[.hooks[][] | .hooks[] | select(.command|test("filetree/bridge.mjs"))] | length' $p/settings.json; done   # 4 and 4
echo '{"hook_event_name":"UserPromptSubmit","session_id":"t","cwd":"/tmp"}' | node $H/mods/filetree/bridge.mjs; echo "exit $?"   # exit 0
herdr-app status | grep errors                                             # errors: []
```

By eye (after `layout/` and `tabs-run/`): the Files button opens "Files" with a Tree | Recent
switch; files an agent touches light up and appear under Recent.

## Gotchas

- Keep `file-icons/` installed: the icons live there, and `icons.js` must stay identical in both.
- The tests only pass inside `<herdr home>/mods/filetree/` (GOTCHAS 8).
