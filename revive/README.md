# revive

**Goal** — Claude Code sessions survive a Herdr restart or a reboot: each terminal remembers
the session it ran, and after a restart its shell resumes it. The **Revive** panel lists every
remembered session (Personal or Work), with Resume and Fork buttons.

**Applies to** — `~/.config/herdr-app/mods/revive/`; two Claude Code hooks in **both**
profiles' `settings.json`; a block in `~/.bashrc`; the layout's `revive` block; the Revive
button in `tabs-run/`.

**Status** — from [dmazlum/herdr-revive](https://github.com/dmazlum/herdr-revive) 0.4.1, its
dialog rebuilt as a side panel 2026-11-05. Captured 2026-11-10 (herdr-app 0.1.13, hc 0.1.18,
Claude Code 2.1.322). No tests. Not yet installed on a fresh machine from this repo.

**Depends on** — Node, `hc`, bash as Herdr's shell, both Claude profiles (`prerequisites/`).

---

## Why

A restart gives every terminal a fresh shell in its last folder, and the Claude session that
ran there is gone from view. Revive keeps the session id on the terminal (a herdr-core label)
from Claude Code's SessionStart and SessionEnd hooks, and a block in `~/.bashrc` resumes it
when the terminal's own shell starts again. That part works with the panel, and Herdr, closed.

Local changes: a side panel instead of a dialog, no keys (every action is a button), and two
profiles (`lib/core.js` `PROFILES`: Personal `~/.claude` with `claude`, Work `~/.claude-<work>`
with `claude-<work>`).

## Apply

1. **Copy** the mod and **fill in the names** (CLAUDE.md): `lib/core.js` and `revive.mjs`.
2. **Install the hooks and the shell block** with the mod's own installer, after backing up
   `~/.bashrc` and both profiles' `settings.json`:
   ```bash
   node ~/.config/herdr-app/mods/revive/revive.mjs install
   ```
   It adds `node <path>/revive.mjs hook` on `SessionStart` and `SessionEnd` (timeout 10) to
   every profile folder that exists, and the `# >>> herdr-revive >>>` block to `~/.bashrc`
   (Herdr's terminals are interactive bash, which reads `~/.bashrc`). `uninstall` removes both.
3. Wiring is in `layout/main-navigation.json` (block `revive` in `panel-body`) and in
   `tabs-run/` (the Revive button, last, an icon with a dot while a session needs me).

## Verify

```bash
H=~/.config/herdr-app
herdr-app check $H/mods/revive
node $H/mods/revive/revive.mjs doctor     # {"hooks": {"personal": true, "work": true}, "shell": true, …}
grep -c '>>> herdr-revive >>>' ~/.bashrc  # 1
herdr-app status | grep errors            # errors: []
```

By eye (after `layout/` and `tabs-run/`): the Revive button lists the sessions remembered on
terminals, the focused terminal's first. `REVIVE_DEBUG=1` in a new terminal says why it did or
didn't resume.

Don't restart Herdr or my session to test resuming; ask me.

## Gotchas

- bash only: the block is for `~/.bashrc`; a zsh or fish shell needs its own.
- The hook command holds the mod's absolute path. If the Herdr home ever moves, run
  `install` again.
