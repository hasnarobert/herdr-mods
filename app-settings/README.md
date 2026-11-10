# app-settings

**Goal** — Herdr knows the work Claude Code command as an agent, with Claude's icon, and the
app's own settings (font size, sounds) are mine.

**Applies to** — `~/.config/herdr-app/programs.json`, `~/.config/herdr-app/settings.json`

**Status** — captured 2026-11-10 from the working setup (herdr-app 0.1.13). Not yet applied on
a fresh machine.

**Depends on** — `prerequisites/` (the work names; `claude-<work>` on the PATH).

---

## Why

Herdr recognises `claude` as Claude Code, but not `claude-<work>`. Without an entry in
`programs.json`, work sessions are plain terminals to Herdr: no agent status, no icon, and the
mods that look for agents (`revive`, `linear`'s plays, `ci-dash`'s Investigate, the Spaces
cards, the usage limits' session control) don't see them.

The `nvim` entry in the same file belongs to the Vim tab and is added by `tabs-run/`.

## Apply

**`programs.json`** — merge this entry into `programs` (create the file if it is missing; keep
any other entries):

```json
{
  "programs": {
    "claude-<work>": {
      "name": "Claude Code (<Work>)",
      "icon": "icons/claude.svg",
      "tint": false,
      "run": ["claude-<work>"]
    }
  }
}
```

Write the real names from `~/.config/work-profile.env` in place of `<work>` and `<Work>`.
`icons/claude.svg` is Herdr's own icon (in `~/.config/herdr-app/icons/`). `run` makes the
program appear in Herdr's new-tab menu.

**`settings.json`** — the values I use (merge; Herdr may add keys of its own):

```json
{ "zoom": 1, "sounds": { "enabled": true }, "font_size": 12, "minimum_contrast": 1 }
```

Both files apply live.

## Verify

```bash
H=~/.config/herdr-app; . ~/.config/work-profile.env
jq -e --arg k "claude-$WORK_SLUG" '.programs[$k].run == [$k]' $H/programs.json
jq '{font_size, sounds}' $H/settings.json
ls $H/programs.error $H/settings.error 2>/dev/null      # nothing
herdr-app status | grep errors                          # errors: []
```

By eye: Herdr's + menu offers "Claude Code (`<Work>`)", and a tab running `claude-<work>`
shows Claude's icon and an agent status.

## Gotchas

- Keep `programs.json` valid JSON: an invalid file is ignored as a whole, and Herdr writes why
  to `programs.error`.
