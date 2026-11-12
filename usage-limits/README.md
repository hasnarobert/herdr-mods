# usage-limits

**Goal** — The status bar always shows both Claude Code accounts' limits (Personal and Work:
the 5-hour and weekly windows), with details on hover. Left of them, the focused Claude
session's **model**, **effort** and **context %**, each a menu that changes *that session
only*, at once.

**Applies to** — `~/.config/herdr-app/mods/usage-limits/`; one block in the Claude Code status
line script; `statusLine.refreshInterval` in both profiles' `settings.json`; the layout's
`status-row`.

**Status** — from [nozikov/herdr-usage-limits](https://github.com/nozikov/herdr-usage-limits),
adapted and restyled 2026-11-07. Captured 2026-11-10 (herdr-app 0.1.13, hc 0.1.18, Claude Code
2.1.322); the model list kept fresher and new sessions shown at once 2026-11-11; the model in its
colour (bar and model menu) 2026-11-12; its 207 tests pass. Not yet installed on a fresh machine from this repo.

**Depends on** — `prerequisites/` (both Claude profiles, `claude` on the login PATH,
`python3`), `status-bar/` (shares the row), omarchy-dotfiles' `claude-statusline/` (the
status line script this hooks into).

---

## Why

My decisions, which the code alone doesn't explain:

- **Both profiles**: `~/.claude` (Personal) and `~/.claude-<work>` (Work). Each is read by
  running the claude CLI with that profile. **No Codex**: I don't use it.
- **The session control acts immediately and changes only that session.** It types `/model`,
  `/effort` or `/compact` into the session as a viewer would (`helpers/type-into.py`), not
  with `hc send`, which waits for 3 quiet seconds. Claude saves a `/model` or `/effort` as the
  profile's default; the helper puts those two keys of `settings.json` back afterwards.
- **The model menu is never stale for long** (2026-11-11, after Fable 5.2 came out and the Work
  menu kept a 6-hour-old list): each account's list is kept an hour, and opening the model or
  effort menu asks again when it is over 30 s old.
- **A new session shows at once**: its model, effort and ctx appear at its status line's first
  write (about 0.6 s after `claude` starts), and after a `/clear`; the 15 s re-check is only the
  fallback.
- **ctx colours match the Claude status line**: green under 50 %, yellow from 50 %, red from
  80 %. The limits keep their own 70/90. Change both with `statusline-command.sh` if one changes.
- **The model in the Spaces cards' colour** (2026-11-12): Fable fuchsia, Opus blue, Sonnet cyan,
  Haiku pale grey-blue, any version, so a model looks the same on the bar as on its card; the
  model menu's entries too, older ones included. The effort, the descriptions and any other model
  stay muted, and the menu's names stay dim while nothing can be picked. `lib/claude-session.js` holds a copy of
  `herdr-spaces-navigation/`'s colours (a mod imports only its own files): change both together.
- **The Linear look**, like the other panels.

`mod/NOTES.md` has the full list of differences from upstream, what it runs, and how it types.

## Apply

1. **Copy** the mod and **fill in the names** (CLAUDE.md). `providers/index.js` lists the two
   profiles; a third profile would go there.
2. **Status line**: the script both profiles run as `statusLine.command`
   (`~/.claude/statusline-command.sh`) must hand its input to the mod. Right after it reads
   stdin into `$input`, add:
   ```bash
   # Herdr's status bar shows this session's model, effort and context (mods/usage-limits): keep
   # what Claude Code sent, per session, where the bar reads it. Never holds up the status line.
   herdr_save="$HOME/.config/herdr-app/mods/usage-limits/helpers/save-status.sh"
   if [ -f "$herdr_save" ]; then
     printf '%s' "$input" | sh "$herdr_save" "$(echo "$input" | jq -r '.session_id // empty')" 2>/dev/null
   fi
   ```
   It writes `~/.local/state/claude-statusline/<session id>.json` (no conversation text).
   That script belongs to omarchy-dotfiles' `claude-statusline/`: record the addition there too.
3. **Refresh idle sessions**: in **both** `~/.claude/settings.json` and
   `~/.claude-<work>/settings.json` (back them up first), set
   `"statusLine": { …, "refreshInterval": 10 }`. Idle sessions never redraw their status line
   otherwise, and the bar would show nothing for them.
4. Wiring is in `layout/main-navigation.json`'s `status-row`: block `usage-limits`, weight 3,
   min 130, first in the row.

## Verify

```bash
cd ~/.config/herdr-app/mods/usage-limits && node --test --test-reporter=spec test/*.test.js   # 207 pass, ~20 s
herdr-app check ~/.config/herdr-app/mods/usage-limits
. ~/.config/work-profile.env
jq .statusLine.refreshInterval ~/.claude/settings.json ~/.claude-"$WORK_SLUG"/settings.json   # 10 and 10
grep -c usage-limits/helpers/save-status.sh ~/.claude/statusline-command.sh                   # 1
ls -t ~/.local/state/claude-statusline/ | head -3        # files appear while a Claude session runs
herdr-app status | grep errors                           # errors: []
```

By eye (after `layout/`): the bottom-left shows the focused Claude session's model (in its colour,
as on its Spaces card), effort and ctx, then a Personal and a Work meter; hovering a meter opens the details. A freshly started
Claude session shows there within about a second. Opening a menu is fine; the model menu lists
the same models as `/model` in that profile's CLI, each name in its family's colour. Don't pick an entry in a real session to test it; the tests cover typing.

## Gotchas

- **Never test `/model` or `/effort` on a real session** without a snapshot of that profile's
  `settings.json` and a `cmp` afterwards.
- The limits come from Claude Code's internal `get_usage` control request (worked on
  2.1.317–2.1.322). If an update changes it, the account shows `!` and its error instead of
  numbers.
- `claude` must be on the **login** PATH (mise here); `HERDR_USAGE_CLAUDE_BIN` overrides it.
- No `__pycache__` in the mod folder: it would reload the mod (GOTCHAS 10).
