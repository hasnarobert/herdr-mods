# status-bar

**Goal** — Herdr's own status bar, drawn in parts, so the layout can put other blocks between
them: the usage limits on the left, machine/branch/agents against the right, the palette hint
at the far right.

**Applies to** — `~/.config/herdr-app/mods/status-bar/`; the layout's `status-row`.

**Status** — a clone of Herdr's shipped `workspace-status` 0.1.13, made 2026-11-07. Captured
2026-11-10 (herdr-app 0.1.13); its 5 tests pass. Not yet installed on a fresh machine from
this repo.

**Depends on** — nothing.

---

## Why

The shipped `workspace-status` draws the whole bar as one block, which leaves no room for the
usage limits (`usage-limits/`). This clone takes `props.part`:

- `"info"`: the machine, branch and agents, against the right end with `props.align: "end"`;
- `"hint"`: only the palette hint, against the right edge;
- none: the whole bar, as shipped.

## Apply

1. **Copy** the mod (CLAUDE.md, "Installing a mod"). No names to fill in.
2. Wiring is in `layout/main-navigation.json`'s `status-row`: block `status`
   (`{"mod": "status-bar", "props": {"part": "info", "align": "end"}}`, weight 1) and block
   `status-hint` (`{"part": "hint"}`, 150 px).

If Herdr's `workspace-status` has moved on a lot since 0.1.13, consider cloning the new one
(`mod.clone '{"name":"workspace-status","as":"status-bar"}'` into an empty slot) and
re-applying only the `part`/`align` split, then bringing that back here.

## Verify

```bash
cd ~/.config/herdr-app/mods/status-bar && node --test --test-reporter=spec test/*.test.mjs   # 5 pass
herdr-app check ~/.config/herdr-app/mods/status-bar
herdr-app status | grep errors                                                                # errors: []
```

By eye (after `layout/`): the bottom row ends with the machine, branch and agents, then the
palette hint at the right edge.
