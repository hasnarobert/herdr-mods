# linear

**Goal** — The **Linear** panel: my issues (sub-issues nested under their parent), with status,
priority and assignee changes, and ▶ play actions (an agent plus a prompt, run on an issue in a
new tab).

**Applies to** — `~/.config/herdr-app/mods/linear/`; the layout's `linear` block; the Linear
button in `tabs-run/`.

**Status** — from [angaziz/herdr-linear](https://github.com/angaziz/herdr-linear), fitted to
Linux 2026-11-04, with later additions. Captured 2026-11-10 (herdr-app 0.1.13,
linear-cli-schpet-bin). No tests. Not yet installed on a fresh machine from this repo.

**Depends on** — the `linear` CLI, logged in (`prerequisites/`); `wl-copy`, `xdg-open`;
`app-settings/` (Herdr must know `claude-<work>`).

---

## Why

- **Fitted to Omarchy**: copying goes through `wl-copy` instead of `pbcopy`, links open with
  `xdg-open`, and the CLI installs from the AUR instead of Homebrew.
- **The Claude account follows the Linear login**: logged in with a work email
  (`@<WorkEmailDomain>`), a play runs `claude-<work>`; any other login runs `claude`.
- **PR Flow's and the Spaces cards' Linear buttons open an issue here** (shared `linear.open`).
- It talks to Linear only through the CLI's `linear api`, which keeps its own login: no API key
  lives in the mod.

## Apply

1. **Copy** the mod and **fill in the names** (CLAUDE.md): `main.js` has
   `WORK_DOMAIN = "@<WorkEmailDomain>"` and `WORK_CLAUDE = "claude-<work>"`.
2. Wiring is in `layout/main-navigation.json` (block `linear` in `panel-body`) and in
   `tabs-run/` (the Linear button, after CI).
3. Play actions are set up in the panel's own settings; they are not stored in this repo.

## Verify

```bash
H=~/.config/herdr-app
herdr-app check $H/mods/linear
grep -n 'WORK_DOMAIN =' $H/mods/linear/main.js             # the real domain, no <placeholder>
linear api --no-input '{ viewer { name } }' >/dev/null && echo "linear ok"
herdr-app status | grep errors                             # errors: []
```

By eye (after `layout/` and `tabs-run/`): the Linear button opens my issues. The first open
shows a short welcome; changing an issue needs a key with write access, which the panel checks
and explains. Don't change an issue to test it.
