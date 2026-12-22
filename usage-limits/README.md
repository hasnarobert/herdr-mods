# usage-limits

**Goal** — The status bar always shows both Claude Code accounts' limits (Personal and Work:
the 5-hour and weekly windows) and Codex's tokens (today and this week), with details on hover.
Left of them, the focused Claude or Codex session's **model**, **effort** and **context %**, each
a menu that changes *that session only*, at once.

**Applies to** — `~/.config/herdr-app/mods/usage-limits/`; one block in the Claude Code status
line script; `statusLine.refreshInterval` in both profiles' `settings.json`; one step in the Codex
status-line provider; the layout's `status-row`.

**Status** — from [nozikov/herdr-usage-limits](https://github.com/nozikov/herdr-usage-limits),
adapted and restyled 2026-11-07. Captured 2026-11-10 (herdr-app 0.1.13, hc 0.1.18, Claude Code
2.1.322); the model list kept fresher and new sessions shown at once 2026-11-11; the model in its
colour (bar and model menu) 2026-11-12; Codex (its session and its tokens) 2026-12-16, on
codex-cli 0.175.0 and herdr-app 0.1.20; GPT names drawn short (Sol 6.2) the same day; the
session's numbers follow its terminal's current Claude session 2026-12-22 (Claude Code
2.1.341); its 277 tests pass. Not yet installed on a fresh machine from this repo.

**Depends on** — `prerequisites/` (both Claude profiles, `claude` on the login PATH,
`python3`), omarchy-dotfiles' `claude-statusline/` (the status line script this hooks into). For
Codex: Codex installed and signed in, with a status-line provider (Apply 5).

---

## Why

My decisions, which the code alone doesn't explain:

- **Both profiles**: `~/.claude` (Personal) and `~/.claude-<work>` (Work). Each is read by
  running the claude CLI with that profile.
- **Codex too** (2026-12-16, once I started using it): the same session control, and its usage
  right of the Claude limits. My Codex account is usage-based, with no 5-hour or weekly windows,
  so the bar shows **tokens today and over the last 7 days** (new input plus output, from this
  machine's Codex session logs), red if Codex says the spending cap is reached. If Codex ever
  reports windows, they show as bars like Claude's.
- **Codex changes go through its own `/model` picker, for this session only**: its `s` key, never
  Enter on an effort (that saves Codex's default in `~/.codex/config.toml`).
- **GPT names short, family first**: `GPT-6.2-Sol` is drawn `Sol 6.2`, like `Opus 5.5`, on the bar,
  in its menus and on the Spaces cards (and in my Codex footer, Apply 5). Only drawn: the picker
  is given the real name.
- **No "This computer · main" on the right** (2026-12-16): I never used it, and Codex's tokens
  needed the room. The `status-bar` mod that drew it is gone.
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
  Haiku pale grey-blue, any version, so a model looks the same on the bar as on its card. The
  colour says how smart (and costly) a model is, whoever makes it (2026-12-16), so Codex's GPT
  tiers take the same four: Astra fuchsia, Sol blue, Terra cyan, Luna pale grey-blue; the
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
4. Wiring is in `layout/main-navigation.json`'s `status-row`: block `usage-limits` alone,
   weight 1, min 130.
5. **Codex's session** (skip without Codex): Codex has no status-line command, but a status-line
   *provider*, an MCP server it asks for its footer every second, sending the session's state.
   In `~/.codex/config.toml` (back it up first) that is `[features] tui_extensions_statusline =
   true`, `[tui] status_line_provider = { server = "<server>", tool = "statusline" }` and the
   server under `[mcp_servers.<server>]`. In that server's Python script (mine is a plain
   newline-delimited MCP server), add this and call `save_for_herdr(state)` where it handles
   `resources/read`, right after it takes
   `state = params.get("_meta", {}).get("com.openai/codex-statusline-state", {})`:
   ```python
   # Herdr's status bar and Spaces cards show this session's model, effort and context
   # (herdr-mods: usage-limits, herdr-spaces-navigation). Codex reads this footer every
   # second; its state is written only when it changes, per Codex process (this server's
   # parent), to ~/.local/state/codex-statusline/<pid>.json. Never holds up the footer.
   HERDR_DIR = os.path.expanduser("~/.local/state/codex-statusline")
   HERDR_LAST = [None]


   def save_for_herdr(state):
       try:
           body = json.dumps(state, sort_keys=True)
           if body == HERDR_LAST[0]:
               return
           pid = os.getppid()
           os.makedirs(HERDR_DIR, exist_ok=True)
           if HERDR_LAST[0] is None:  # once per Codex: the files of Codex processes that ended go
               for name in os.listdir(HERDR_DIR):
                   stem = name.split(".")[0]
                   if stem.isdigit() and not os.path.exists(f"/proc/{stem}"):
                       os.remove(os.path.join(HERDR_DIR, name))
           path = os.path.join(HERDR_DIR, f"{pid}.json")
           with open(f"{path}.tmp", "w", encoding="utf-8") as handle:
               json.dump({"pid": pid, "at": int(time.time() * 1000), "state": state}, handle)
           os.replace(f"{path}.tmp", path)
           HERDR_LAST[0] = body
       except Exception:
           pass
   ```
   (`json`, `os` and `time` imported.) Codex sessions started before the change show nothing until
   restarted. Codex's tokens need nothing set up: the mod reads `~/.codex/sessions/` itself.

   Optional, mine: the footer shows the model as Herdr does (`Sol 6.2`). With `import re`, add this
   and wrap the name the footer draws, `short_model(model.get("display_name"))`:
   ```python
   def short_model(name):
       """GPT models as their family then version ("GPT-6.2-Sol" -> "Sol 6.2"), as Herdr shows them."""
       match = re.match(r"^GPT[- ](\d+(?:\.\d+)*)[- ](\S.*)$", name or "")
       return f"{match.group(2)} {match.group(1)}" if match else name
   ```
   Like the save step, it takes effect in Codex sessions started after the change.

## Verify

```bash
cd ~/.config/herdr-app/mods/usage-limits && node --test --test-reporter=spec test/*.test.js   # 277 pass, ~16 s
herdr-app check ~/.config/herdr-app/mods/usage-limits
. ~/.config/work-profile.env
jq .statusLine.refreshInterval ~/.claude/settings.json ~/.claude-"$WORK_SLUG"/settings.json   # 10 and 10
grep -c usage-limits/helpers/save-status.sh ~/.claude/statusline-command.sh                   # 1
ls -t ~/.local/state/claude-statusline/ | head -3        # files appear while a Claude session runs
ls -t ~/.local/state/codex-statusline/ | head -3         # <pid>.json while a Codex session runs
python3 -I ~/.config/herdr-app/mods/usage-limits/helpers/codex-usage.py | head -c 300; echo   # {"today": {"input": …
herdr-app status | grep errors                           # errors: []
```

By eye (after `layout/`): the bottom-left shows the focused Claude or Codex session's model (in
its colour, as on its Spaces card), effort and ctx, then a Personal and a Work meter, then
`Codex  today … wk …`, and nothing at the right end; hovering a meter opens the details. A freshly
started Claude session shows there within about a second, a Codex one at its first footer. Opening
a menu is fine; the model menu lists the same models as `/model` in that session's CLI, each name
in its family's colour. Don't pick an entry in a real session to test it; the tests cover typing.

## Gotchas

- **Never test `/model` or `/effort` on a real session** without a snapshot of that profile's
  `settings.json` and a `cmp` afterwards. For Codex, test only on a throwaway Codex in a scratch
  folder, and diff `~/.codex/config.toml` before and after: Enter on an effort row in its picker
  saves a new default, and trusting the scratch folder adds a `[projects."…"]` entry to remove
  afterwards.
- Codex's footer state, its picker's screens and `models_cache.json` are not a published
  interface (checked on codex-cli 0.175.0). If an update changes the picker, the typist refuses
  and backs out, and a note says Codex wasn't at its prompt; recapture `test/fixtures/screen-codex-*.txt`.
- Never read `~/.codex/auth.json`: nothing here needs it.
- The limits come from Claude Code's internal `get_usage` control request (worked on
  2.1.317–2.1.322). If an update changes it, the account shows `!` and its error instead of
  numbers.
- Once the Claude in a terminal moves to a new session, it keeps the earlier sessions inside
  `sessions/<pid>.json` (`formerNames`, each with its own `sessionId`). `helpers/session.sh`
  reads only the record's top level. Before 2026-12-22 a plain `sed` took the last `sessionId`,
  so the session's tokens, calls and compactions were the old session's.
  `herdr-spaces-navigation/helpers/agent-state.sh` reads the record the same way: change them together.
- Two tests pass only in the installed folder: the status line one reads
  `~/.claude/statusline-command.sh`, and the `ui.js` one reads `../pr-flow/ui.js`.
- `claude` must be on the **login** PATH (mise here); `HERDR_USAGE_CLAUDE_BIN` overrides it.
- No `__pycache__` in the mod folder: it would reload the mod (GOTCHAS 10).
