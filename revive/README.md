# revive

**Goal** — Claude Code and Codex sessions survive a Herdr restart or a reboot: each terminal
remembers the session it ran, and after a restart its shell resumes it. The **Revive** panel lists
every remembered session (Claude's marked Personal or Work), with Resume and Fork buttons.

**Applies to** — `~/.config/herdr-app/mods/revive/`; two Claude Code hooks in **both**
profiles' `settings.json`; two Codex hooks in `~/.codex/hooks.json`; a block in `~/.bashrc`;
the layout's `revive` block; the Revive button in `tabs-run/`.

**Status** — from [dmazlum/herdr-revive](https://github.com/dmazlum/herdr-revive) 0.4.1, its
dialog rebuilt as a side panel 2026-11-05. Captured 2026-11-10 (herdr-app 0.1.13, hc 0.1.18,
Claude Code 2.1.322). Codex added 2026-12-16 (codex-cli 0.175.0, herdr-app 0.1.20), its parts
ported from upstream's 0.9.1; 18 tests, for the Codex parts only; a Codex session recorded live
the same day. Not yet installed on a fresh
machine from this repo.

**Depends on** — Node, `hc`, bash as Herdr's shell, both Claude profiles (`prerequisites/`).
For Codex: Codex installed, with hooks on (`[features] hooks = true` in `~/.codex/config.toml`;
Herdr's own Codex integration turns them on).

---

## Why

A restart gives every terminal a fresh shell in its last folder, and the Claude session that
ran there is gone from view. Revive keeps the session id on the terminal (a herdr-core label)
from Claude Code's SessionStart and SessionEnd hooks, and a block in `~/.bashrc` resumes it
when the terminal's own shell starts again. That part works with the panel, and Herdr, closed.

Local changes: a side panel instead of a dialog, no keys (every action is a button), and two
profiles (`lib/core.js` `PROFILES`: Personal `~/.claude` with `claude`, Work `~/.claude-<work>`
with `claude-<work>`).

**Codex too** (2026-12-16, once I used Codex). Upstream had it; this copy had taken it out. Now:

- Recorded by Revive's own `SessionStart`/`SessionEnd` hooks in `~/.codex/hooks.json`, after
  Herdr's own hook there (Codex trusts hooks by their place in the file, so Herdr's keeps its
  trust). Not from Herdr's private record of the pane's session: `hc get` doesn't show it, and
  upstream reads it from Herdr Core's state files, which change without notice.
- Resumed with `codex resume <id>`, forked with `codex fork <id>`, keeping the launch options
  both take (model, sandbox, approvals, profile, search). `codex exec` and `codex review` runs
  are never recorded.
- **A `/quit` is not brought back.** Codex reports the same `SessionEnd` reason for a `/quit` as
  for a signal, so the engine waits 1.5 s (`revive.mjs settle`, upstream's rule): the terminal's
  shell still there, at its prompt, means I quit and the session is forgotten; the shell gone too
  (a reboot, a core restart) keeps it. Any doubt keeps it.
- A Codex started before the hooks (or before I trusted them) is found from the session log it
  holds open, so the panel can fork it; it isn't brought back until it starts again.
- A missing session log means nothing to resume (forgotten); an archived one still resumes.

## Apply

1. **Copy** the mod and **fill in the names** (CLAUDE.md): `lib/core.js` and `revive.mjs`.
2. **Install the hooks and the shell block** with the mod's own installer, after backing up
   `~/.bashrc` and both profiles' `settings.json`:
   ```bash
   node ~/.config/herdr-app/mods/revive/revive.mjs install
   ```
   It adds `node <path>/revive.mjs hook` on `SessionStart` and `SessionEnd` (timeout 10) to
   every profile folder that exists, the same two to `~/.codex/hooks.json` when `~/.codex` exists
   (SessionEnd 3 s, Codex's cap; back up that file too; `--no-codex` skips it), and the
   `# >>> herdr-revive >>>` block to `~/.bashrc` (Herdr's terminals are interactive bash, which
   reads `~/.bashrc`). `uninstall` removes them all, leaving Herdr's own Codex hook.
   **The next Codex start asks to trust the new hooks: say yes** (that is my choice to make, so
   don't answer it for me, and don't use `--dangerously-bypass-hook-trust`).
3. Wiring is in `layout/main-navigation.json` (block `revive` in `panel-body`) and in
   `tabs-run/` (the Revive button, last, an icon with a dot while a session needs me).

## Verify

```bash
H=~/.config/herdr-app
cd $H/mods/revive && node --test test/   # 18 pass
herdr-app check $H/mods/revive
node $H/mods/revive/revive.mjs doctor     # "hooks": {"personal": true, "work": true, "codex": true}, "shell": true
grep -c '>>> herdr-revive >>>' ~/.bashrc  # 1
herdr-app status | grep errors            # errors: []
```

By eye (after `layout/` and `tabs-run/`): the Revive button lists the sessions remembered on
terminals, the focused terminal's first; the setup line shows ✓ Codex hooks. `REVIVE_DEBUG=1`
in a new terminal says why it did or didn't resume. A Codex started after the hooks were trusted
carries `revive.session` among its terminal's labels (`hc get <t> --json`) once Codex has fired
its `SessionStart`.

Don't restart Herdr or my session to test resuming; ask me.

## Gotchas

- bash only: the block is for `~/.bashrc`; a zsh or fish shell needs its own.
- The hook command holds the mod's absolute path. If the Herdr home ever moves, run
  `install` again.
- Herdr owns `~/.codex/herdr-agent-state.sh` and may rewrite `~/.codex/hooks.json` when it updates
  its Codex integration. If the panel's setup line shows ✕ Codex hooks, press Install (or run
  `install`) again, then trust the hooks at the next Codex start.
- Codex fires `SessionStart` when a session gets its first message, a resumed one too (seen
  live on 0.175.0, 2026-12-16: `codex resume <id>` was recorded at the first message, not at
  start). A Codex opened and left without a message isn't recorded; there is nothing new to
  resume then anyway.
- Codex's `SessionEnd` wasn't watched live: running a test Codex with hooks needs either my
  trust or `--dangerously-bypass-hook-trust`, and neither is the agent's to use. The quit
  handling is built not to depend on the reason Codex sends.
