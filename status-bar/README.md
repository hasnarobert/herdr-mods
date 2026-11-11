# status-bar

**Goal** — Herdr's own status bar, drawn in parts, so the layout can put other blocks between
them: the usage limits get nearly the whole row, then the machine and branch in a narrow block at
the right end. No agents count and no palette hint.

**Applies to** — `~/.config/herdr-app/mods/status-bar/`; the layout's `status-row`.

**Status** — a clone of Herdr's shipped `workspace-status` 0.1.13, made 2026-11-07. Captured
2026-11-10 (herdr-app 0.1.13). On 2026-11-11 the info part dropped the agents count and the hint
block left the layout, so the usage limits have room for their bars; its 7 tests pass. Not yet
installed on a fresh machine from this repo.

**Depends on** — nothing.

---

## Why

The shipped `workspace-status` draws the whole bar as one block, which leaves no room for the
usage limits (`usage-limits/`). This clone takes `props.part`:

- `"info"`: the machine and branch, against the right end with `props.align: "end"`. No agents
  count (nor its "· N needs you"): the Spaces cards already show each agent and who needs you.
  The block is a fixed width, so the machine stays whole and a long branch shortens with "…";
- `"hint"`: only the palette hint, against the right edge (no longer in the layout: not
  needed);
- none: the whole bar, as shipped (agents and hint included).

The usage limits drop their bars when the row is too narrow for them (`usage-limits/`), so this
part stays small: a quarter of the row (weight 1 against 3) plus a 150 px hint block took the room
the bars needed.

## Apply

1. **Copy** the mod (CLAUDE.md, "Installing a mod"). No names to fill in.
2. Wiring is in `layout/main-navigation.json`'s `status-row`: block `usage-limits` (weight 1,
   the rest of the row) and block `status`
   (`{"mod": "status-bar", "props": {"part": "info", "align": "end"}}`, 260 px: "This computer"
   and a branch of about 16 characters before it shortens).

If Herdr's `workspace-status` has moved on a lot since 0.1.13, consider cloning the new one
(`mod.clone '{"name":"workspace-status","as":"status-bar"}'` into an empty slot) and
re-applying only the `part`/`align` split, then bringing that back here.

## Verify

```bash
cd ~/.config/herdr-app/mods/status-bar && node --test --test-reporter=spec test/*.test.mjs   # 7 pass
herdr-app check ~/.config/herdr-app/mods/status-bar
herdr-app status | grep errors                                                                # errors: []
```

By eye (after `layout/`): the bottom row ends with the machine and branch at the right edge, no
agents count, no palette hint; the usage limits on the left show their bars.
