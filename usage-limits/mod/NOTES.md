# Usage limits (both Claude profiles and Codex)

Your Claude Code subscription limits in the status bar, for both accounts: the 5-hour window, the
weekly one and the per-model weekly ones (Fable), each with a bar, a tick for how much of the
window's time has passed, and the percent used (green, amber from 70%, red from 90%, with the time
to reset from amber on). Then Codex's tokens, today and this week. Hover the limits for a panel
with every window, its reset time and the session in the focused terminal; its options button
chooses what the bar shows.

From [nozikov/herdr-usage-limits](https://github.com/nozikov/herdr-usage-limits) (MIT, see
`LICENSE`), commit `048dbe9` (2026-11-05), installed 2026-11-07. The approach for Claude's
`get_usage` is from jmalicki/herdr-mod-ai-usage (MIT). It does not follow upstream releases.

## The focused Claude session (left of the limits)

Added 2026-11-07, not in upstream. First on the bar (its far left), for the Claude session in the
focused terminal: a terminal icon (its tooltip names the account), then the model, effort and
context with small dots between them (`▣ Opus 5.5 • xhigh • ctx 38%`). The ctx is coloured as
`~/.claude/statusline-command.sh` colours its own (the user's call, `contextLevel` in `lib/format.js`):
green below 50%, yellow from 50%, red from 80%, decimals dropped (49.7% shows 49%, green); the hover
panel's session context too. The limits keep amber from 70% and red from 90%. The word "ctx" is quiet
(10.5 px, dim) like the limits' "5h"; only the percent takes the colour. The model's name wears its
family's colour (2026-11-12, the user's ask, after the Spaces cards got them): Fable `#ff5cf0`
(fuchsia), Opus `#7aa2f7`, Sonnet `#2ac3de`, Haiku `#c0caf5`, any version; any other model and the
effort stay muted. The model menu's entries too, older ones included (descriptions stay dim; while
nothing can be picked the names stay dim with the rest). `MODEL_COLORS`/`modelColor` in `lib/claude-session.js` are a copy of
herdr-spaces-navigation's `cards/model.js` (a mod imports only its own files): change both together.
Each part is a button that opens a menu above it, a card like the limits panel (a title row,
sections between lines):

- **Model:** the models that session's account offers, the one in use checked, older ones under
  "Older". The list is the account's CLI's own (its `initialize` reply), kept an hour; opening the
  menu asks again when the list is over 30 s old, and the open menu follows the answer, so a launch
  or a rollout shows on the next opening (2026-11-11: Fable 5.2 came out and the work menu kept
  its 6-hour-old list). Picking one types `/model <name>`. If the conversation has history, Claude then asks
  "Switch model?" (the history gets re-read with the new model); the bar answers Yes, but only when
  the question names the model picked.
- **Effort:** the levels the model in use supports (from the same list, asked again the same
  way). Picking one types `/effort <level>`.
- **Context:** "Compact" types `/compact`; "Compact, keep the work" types `/compact` with the
  agreed prompt (`COMPACT_KEEP_PROMPT` in `lib/claude-session.js`): keep the goal, decisions, root
  cause, the solution and why, facts that hold, what was verified, next steps; drop tool calls and
  their output, re-readable file contents, dead ends and back-and-forth, with one line per ruled-out
  approach so it isn't retried.

Claude Code (2.1.319) also saves a `/model` or `/effort` change as the default for new sessions
(`model` and `modelSettings.<model>.effortLevel` in that profile's `settings.json`), exactly as when
you type it yourself. The bar puts those two keys back as they were once Claude has written them,
so only the session you clicked changes; the menus say so. Checked live: the running session kept
its new model and effort (12 s and more) after the file was put back, and Claude didn't rewrite it.
`/effort max` is session-only (Claude saves nothing) and picking the saved default writes the same
value: nothing to put back then.

**Where the numbers come from.** Claude Code gives its status line the model, effort and context.
`~/.claude/statusline-command.sh` (both profiles use it) pipes what it gets to
`helpers/save-status.sh`, which keeps it as `~/.local/state/claude-statusline/<session id>.json`
(no conversation text; sessions unseen for a week are forgotten). Claude only redraws a status
line when something happens in its session, so both profiles' `statusLine` has
`"refreshInterval": 10`: every session, idle ones too, writes at least every 10 s (running sessions
pick the setting up live). The bar maps the focused terminal
to its foreground process (`hc get`), the process to its session (`<profile>/sessions/<pid>.json`,
in either profile; that file is what says it's Claude, so it doesn't wait for Herdr to report the
agent), and reads that file. When: on focus change; at once when a session's status line writes
for the first time (a Claude started, or a `/clear`), so a new session shows about 0.6 s after
`claude` starts (measured on 2.1.322: session file at 0.3 s, first status line at 0.6 s; before
2026-11-11 it waited for the 15 s re-check); a known session's write re-reads only the focused
one's file (`watchFolder`); and every 15 s as a fallback. The script as it was: `~/.claude/statusline-command.sh.bak-2026-11-07`.

**How it types** (`helpers/type-into.py`, run once per click; `typistArgs`, `typistResult` and
`typistNote` in `lib/claude-session.js` build its arguments and read its answer): as a person at
the session's keyboard would, right away.

- **Not through `hc send`.** herdr-core types for an agent only once nobody has used the terminal
  for ~3 s: your keystrokes count (the Enter that sent your last prompt), and so does pointer
  movement over a full-screen Claude (the personal profile's `"tui": "fullscreen"` turns on mouse
  reporting, and the pane forwards it). It holds the text until then and delivers it whatever the
  box holds by then, into a paused draft or queued behind a turn; killing hc or `--timeout` doesn't
  cancel it. Measured: `hc keys` took 3.01 s right after a keystroke, 0.03 s when quiet. That made
  the bar wait for nothing, and once queued two compactions. A click on the bar is the person's own
  input, so it goes the way the pane's keys go: as a **viewer** of the terminal, which has no such
  rule.
- **One process.** The helper talks to herdr-core on its socket (`hc schema` documents the
  JSON-RPC: `terminal.get` for the program's status and the terminal's size, `terminal.read` for
  the screen), decides, then attaches with `hc attach` inside a pty of the terminal's exact
  cols×rows, answering hc's own questions to its terminal (colours, cell size, who it is) so that
  it attaches at once: the keys go in ~65 ms after the click, and the program sees no resize
  (checked with a SIGWINCH trap, alone and beside another viewer). It writes the bytes a terminal
  would send (Ctrl+S is `0x13`, Enter `\r`, the command as a bracketed paste so Claude's command
  menu doesn't open), watches the screen every 20 ms for Claude's reaction, detaches, and prints
  one JSON line. Nothing waits for a pause, nothing is held, and Herdr's 30 s limit is never near
  (2.5 s at most, waiting for Claude). Python's standard library only (`pty`; Node has none).
- **When**, from the core's status, as Claude's own prompt box takes them: model and effort also
  while it works (checked on 2.1.319: both are taken at once and apply from its next request; a
  mid-turn `/model` still asks "Switch model?"); a compaction waits until it stops; while it asks
  you something, nothing is typed (typing would answer the question). The menus grey their rows
  from Herdr's agent status (`blockedReason`); the helper checks again at typing time. hc's
  `--if idle` is not used: Herdr shows a finished session idle while herdr-core calls it "done".
- **The prompt box** (`prompt_box`): the screen must show Claude's `❯` line right under a rule;
  no box (a menu, a dialog) types nothing. Text in the box is a draft or Claude's dim suggestion
  of your next prompt, which plain screen text can't tell apart, so Ctrl+S (Claude's stash) is
  pressed: a draft is stashed (`› stashed` shows above the box) and Claude brings it back after
  the command; a suggestion is dismissed or stays. Other text appearing means an older stash came
  back: it is stashed again and nothing typed. With a prompt stashed already, Ctrl+S would replace
  or restore it, so nothing is pressed or typed; a note says why. A new session's `Try "…"`
  placeholder counts as empty.
- **Done when Claude shows it:** the command echoed in the conversation (`❯ /effort max`), or its
  "Switch model?" question, answered Yes (Enter) only when it names the model picked. Typed but
  not shown within 2.5 s: a note says so, so you look before clicking again.
- **Your saved defaults** (above): the profile's `settings.json` is read before typing; once
  Claude has written it, `model` and `modelSettings` go back as they were, everything else kept as
  Claude wrote it, in Claude's own format (2-space JSON); a second write within a second is put
  back too. Failing to put them back is a note.
- Measured live on a throwaway (2.1.319): keys in 66–67 ms after the click; `/effort` shown at
  155 ms, `/model` with its question answered at 138 ms, `/compact` echoed at 70 ms; the defaults
  back and `settings.json` byte-identical each time.

Checked live on a throwaway session (started outside Herdr's spaces, then removed): the effort
change, the model switch with its question, a compaction, and the defaults put back after each
switch.

## The focused Codex session (2026-12-16)

The same control for a Codex session, added when the user started using Codex: model, effort and
ctx, each a menu (`lib/codex-session.js`, `helpers/codex-type.py`). The model wears its tier's
colour, by the user's rule that the colour says how capable (and costly) a model is, whoever makes
it: Astra fuchsia (as Fable), Sol blue (as Opus), Terra cyan (as Sonnet), Luna pale grey-blue (as
Haiku), from Codex's own descriptions of them ("most capable", "go-to", "efficient", "fast and
affordable"). Anything else (GPT-Reserve, Codex Auto Review) stays muted. GPT names are drawn
family first, as Claude's are (`modelLabel`: `GPT-6.2-Sol` is `Sol 6.2`, `GPT-6.1 Terra` is
`Terra 6.1`), on the bar, in the menus and their titles, the user's ask; anything else as it is.
Only the drawing: Codex's picker lists the real names, so the typist is given those.

**Where the numbers come from.** Codex (0.175) has no status-line command. It has a status-line
*provider*: an MCP server it asks every second for the footer, sending the session's state
(`[features] tui_extensions_statusline = true`, `[tui] status_line_provider = { server, tool }` in
`~/.codex/config.toml`). The user's provider got a step that keeps that state as
`~/.local/state/codex-statusline/<Codex pid>.json` (`{ pid, at, state }`, written only when it
changes; files of Codex processes that ended are dropped once per start). `state.thread` has the
model (`display_name`, the slug as `id`, `reasoning_level`) and `usage.context` (`used_percentage`,
`used_tokens` of `context_window_size`). The bar maps the focused terminal to its foreground pid
(`hc get`) and reads that pid's file; a file appearing for a new pid is looked at at once
(`watchFolder`), as for Claude. A Codex started before its provider had this step writes no file,
so the bar shows nothing for it until it is restarted. The Spaces cards read the same files
(`herdr-spaces-navigation/`).

**The menus.**

- **Model:** Codex's own list, `~/.codex/models_cache.json` (what Codex keeps of the models its
  account offers), in its order, hidden ones left out, "Previous generation" and "Legacy" ones under
  "Older". Read like the Claude lists: kept an hour, re-read when a menu opens on a list over 30 s
  old. No program is started for it.
- **Effort:** the levels the model in use offers (`supported_reasoning_levels`), Max and Ultra
  included. A model switch keeps the session's effort when the new model offers it, else takes that
  model's default.
- **Context:** only "Compact" (`/compact`). Codex's compaction takes no prompt.

**How it types** (`helpers/codex-type.py`, the Claude typist's viewer and socket code imported from
`type-into.py`): through Codex's own `/model` picker, because the picker can apply a choice to
this session only. Its `s` key ("s session") does that; Enter on an effort row saves it as Codex's
default in `~/.codex/config.toml`. The typist never presses Enter on an effort row.

1. Type `/model` (once the popup offers it), Enter: "Select Model and Effort".
2. Move to the model one row at a time, checking that the highlight moved each time. The list wraps
   and shows 8 rows (an `↓` line when more are below); a model not in the list is refused. Enter,
   only while the hint says "enter select".
3. "Select Reasoning Level for <Name>", for the model picked: move to the effort, or to
   "More reasoning…" then Enter for "Advanced Reasoning" (Max, Ultra).
4. Press `s`, only when the hint offers "s session". Done when the picker has closed and Codex
   prints a new "• Model changed to <slug> <effort> for this session only". A line without
   "for this session only" means Codex saved it as the default: a warning says so.

Anything unexpected backs out: Esc only while a picker is on screen (Esc on an empty prompt starts
"edit previous message"), then the typed command is taken back with Backspace. Nothing is typed
while Codex works (it refuses `/model` and `/compact` then: "disabled while a task is in progress"),
while it asks you something, or over a draft in its prompt; the menus grey their rows from Herdr's
agent status and say why. The prompt line starts with `›`, or `»` in Ultra.

Checked live on a throwaway Codex (0.175.0, a hidden terminal in a scratch folder, then removed):
GPT-6.3-Astra Extra high, Ultra and Medium; GPT-5.6-Luna Max (scrolling, then the advanced page);
GPT-6.1 Terra Low; GPT-6.2-Sol High; each "for this session only", about 230 ms, the status file
following each; a compaction (76 ms); an unlisted model and a draft refused, nothing left on screen;
`~/.codex/config.toml` unchanged after every run.

## Codex's tokens (right of the Claude limits, 2026-12-16)

The Codex account here is a usage-based business workspace: Codex reports no 5-hour or weekly
windows for it (`rate_limits` empty), so the bar shows its tokens, the user's choice:
`Codex  today 320k  wk 2.8M`. Each is new input plus output, cached input left out: today from
local midnight, wk over the last 7 days. No bar; the number turns red when Codex reports its
spending cap reached (`spend_control_reached`, or a `rate_limit_reached_type`). If Codex ever
reports windows (`primary`/`secondary` with `used_percent`), those show as bars like Claude's
instead (`providers/codex.js`). The panel's Codex group has the plan as its pill ("Business") and
Today and 7 days rows with the breakdown: new input, cached, output, responses.

Read every 5 minutes with the Claude accounts, by `python3 -I helpers/codex-usage.py ~/.codex`:
it walks `sessions/` and `archived_sessions/` for `rollout-*.jsonl` files changed this week, adds
up their `token_usage_record` lines (one per response, counted once by its id), and keeps the last
`rate_limits` Codex logged. It opens nothing else: no `auth.json`, no config (a test checks with a
Python audit hook). On this machine's logs it takes 0.03 s. Only this machine's Codex sessions
count: other computers and Codex on the web don't.

## What differs from upstream

- **Both Claude profiles, then Codex.** Upstream shows one Claude account and Codex. Here the
  providers are two Claude accounts and Codex (`providers/index.js`): **Personal** (`~/.claude`) and
  **Work** (`~/.claude-<work>`, <Work>). Each is read by starting the claude CLI with that
  profile as `CLAUDE_CONFIG_DIR` (`helpers/claude-usage.sh <profile folder>`), so each account
  answers for itself: Personal is on Max, Work on Team. Upstream's Codex provider, helper,
  session reading (and so `lsof`) and tests were taken out on 2026-11-07, when the user didn't use
  Codex. Codex came back on 2026-12-16 written anew (above): its tokens from its session logs, its
  session from its status-line provider; nothing starts `codex`.
- **Only the profile's own settings.** The helper adds `--setting-sources user`, as `claude-<work>`
  does in `$HOME`, so the personal settings never load into the work account's run. It still runs
  with `--safe-mode` (no hooks, MCP servers, plugins) and `--no-session-persistence`.
- **The bar names each account.** Both are Claude, so each group is the Claude icon, then
  "Personal" or "Work", then its windows; the density estimate counts the names.
- **The session is found in either profile.** `helpers/session.sh claude <pid> <folder>...` looks
  for the focused agent's session in each profile folder and says which one has it
  (`config=<folder>`); the panel's "This session" shows "Work · <folder>" or "Personal · …".
  Before, a work agent got no session block.
- **Drawn like the other panels.** `ui.js` is a copy of `mods/annotator/ui.js` (a mod can only
  import its own files), apart from the folder its icons come from; a test keeps them the same.
  - The bar matches `workspace-status` beside it: `chrome`, its top border, 14 px sides, 11.8 px
    `muted` text.
  - The hover panel is a card like the panels: rounded 10, `popover`, bordered, with Linear's 42 px
    title row ("Usage limits", then 26 px icon buttons: refresh, with a spinner while reading, and
    the options button). The session and each account are sections under it; the plan is a pill.
  - "What the bar shows" (the options) has the title row with a back button, and the Files
    panel's view-options rows: a label and an accent check, under Limits, Display and This session
    headings.
  - Icons are the Review panel's (refresh, spinner, chevron-left, check, sliders) plus `gauge.svg`.

## Wiring

- `layouts/main-navigation.json`: the 28 px `status` block became the row `status-row`, not
  resizable, with `usage-limits` alone in it (weight 1, min 130: the session control, then the
  limits, over the whole row). Until 2026-12-16 the row also had `status` (`mods/status-bar`, 260 px:
  "This computer" and the branch, against the right); the user never used it and Codex's tokens
  needed the room, so the block and the `status-bar` mod were removed (still in this repo's history).
  To go back to Herdr's own bar, put the old block back:
  `{ "id": "status", "type": "block", "content": { "mod": "workspace-status" }, "size": { "px": 28 } }`.
- State in `shared.json`: `usage-limits.state` (last readings), `usage-limits.prefs` (what the bar
  shows), `usage-limits.refresh`, `usage-limits.models` (each account's models, for the menu).
- Optional presets in the block's `content.props`, used until something is changed in the options:
  `{ "hidden": ["claude-<work>"], "hiddenWindows": ["claude:session"], "showResetTime": true,
  "sessionOnBar": ["context", "calls", "compactions"] }`.

## What it runs and reads

- Every hour per account, and when the model or effort menu opens on a list over 30 s old (that
  session's account only): `sh helpers/claude-request.sh <profile> initialize`, the same kind of
  run, which answers with the models the account offers (no prompt).
- On a click in the session control: `python3 -I helpers/type-into.py` (see above): herdr-core's
  socket for the terminal's status, size and screen, `hc attach` in a pty of that size to type, and
  the profile's `settings.json` read once and written back once.
- Every 5 minutes, per account: `sh helpers/claude-usage.sh <profile>`, which starts
  `claude -p --safe-mode --setting-sources user --no-session-persistence` with stream-json, sends
  it the internal `get_usage` control request and kills it once it answers (about 1.5 s). The CLI
  signs in on its own and talks to Anthropic; no prompt is sent, no turn starts, no model time is
  used, no token or credential file is read. The mod makes no network requests itself.
- Every minute and on focus changes: `hc get <terminal>`, then `helpers/session.sh`, which reads
  `<profile>/sessions/<pid>.json` and that session's log under `<profile>/projects/` (your
  conversation) with awk, and prints numbers only. On an 83 MB log that takes about 0.2 s.
- `get_usage` is an internal Claude Code interface (upstream checked 2.1.317; it works on 2.1.319).
  If an update changes it, the account shows `!` and its error instead of numbers.
- Herdr starts programs with your login environment: `claude` must be on that PATH (it is, through
  mise). `HERDR_USAGE_CLAUDE_BIN` overrides it.
- Codex: every 5 minutes `python3 -I helpers/codex-usage.py ~/.codex` (the session logs, above);
  `~/.codex/models_cache.json` read hourly and when a menu opens; the status files in
  `~/.local/state/codex-statusline/` read as they change; on a click `python3 -I
  helpers/codex-type.py --terminal <t> --kind switch|compact [--model <name> --effort <level>]`,
  which prints one JSON line (`ok`, `shown`, `saved`, or a `reason`: gone, blocked, unknown, draft,
  attach, core). Never `codex` itself, and never `~/.codex/auth.json`.

## Tests

`node --test test/*.test.js` from this folder (Node 22+, no dependencies).

| File | Covers |
|---|---|
| `main.test.js` | The mod as Herdr runs it, Herdr's modules stood in for (`test/harness/`): each profile read with its own folder, Codex's tokens (its helper run isolated, the bar's plain numbers, red at the cap, the panel rows, the settings), the Codex session control (found by its status file or Herdr's agent, its menus from `models_cache.json`, what its typist is run with, its refusals as notes), the names on the bar, the bar and panel looks, the session's profile, the options rows, icons, `ui.js` matching the Review panel's, and the session control: its place, its three menus, what the typist is run with (terminal, text, kind, the model to confirm, the profile's settings), its answers as notes, following the status line, a new session or a `/clear` showing at its first status line write (also before Herdr reports the agent, and while a look is under way), known sessions' writes costing no look, the model list asked again on opening a menu (over 30 s old) and hourly. |
| `helpers.test.js` | The helpers with a fake claude CLI: the profile folder and settings it is started with, the models request, timeouts, no leftover process; session numbers, found in either profile; `save-status.sh`, and that the real status line calls it in both profiles. |
| `claude-session.test.js` | The session control's logic: the saved status, each account's models, the menus, when nothing can be typed, the typist's arguments, its answer and the note for it, the agreed compaction prompt word for word. |
| `type-into.test.js` | `helpers/type-into.py` itself, against a fake herdr-core socket and a fake `hc attach` (`test/harness/fake-core.js`, `fake-hc/`): the prompt box on real screens (empty, suggestion, draft, stashed, the trust question), the Switch-model question, the echo; typing into an empty box, over a suggestion, over a draft (stashed first), refusing with a stash, no box, a question pending, a compaction while working; the question answered for the right model only; the saved defaults put back (model, effort, a second write, nothing written, other settings kept); a gone terminal, no core, hc failing. Needs python3. |
| `claude.test.js` | The two accounts (then Codex) and the parser on recorded replies (Max, Team, legacy, errors). |
| `codex-type.test.js` | `helpers/codex-type.py` against a stand-in Codex (`test/harness/fake-codex.js`, its pages drawn as the real ones in `test/fixtures/screen-codex-*.txt`): the picker read from real screens, the exact keys of each switch (one row at a time, wrapping, scrolling, the advanced page, back from Ultra), `s` never Enter, "for this session only"; refusing a draft, an open picker, a working or asking Codex, not Codex, an unlisted model, an effort not offered, no "s session"; Esc only on a picker; compaction; a gone terminal, no core. Needs python3. |
| `codex-usage.test.js` | `helpers/codex-usage.py` on made-up session logs: today and the last 7 days, one count per response however many logs repeat it, logs older than a week not read, the last rate limits, no logs or no Codex at all, junk lines, and that only session logs are opened (never `auth.json`). |
| `codex-provider.test.js`, `codex-session.test.js` | Codex's report (tokens, the cap, windows if it ever has them, the plan's name), the bar's count segments and widths, the status file, its pid, the model list, the effort kept across a switch, the typist's arguments. |
| `view.test.js`, `session.test.js`, `prefs.test.js`, `state.test.js`, `format.test.js` | The bar and panel models, session numbers, choices, state and formatting. |
