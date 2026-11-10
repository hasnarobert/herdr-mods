# CLAUDE.md

This repo is a **playbook for rebuilding my Herdr setup**, one item at a time. It stores
each mod's code, why it exists, how it is wired into Herdr, and the commands that prove it
works. There is no install script and there should not be one: **do not add
install/sync/symlink tooling.** You install by reading, copying, wiring and verifying.

## Before touching anything

1. **Read [`GOTCHAS.md`](GOTCHAS.md).** Several Herdr traps are silent: a mod that loads
   without errors and shows nothing, a key that never fires, a file Herdr quietly restores.
2. Check the live versions against the `Status` line of each item:
   ```bash
   herdr-app --version && hc --version && node --version && claude --version
   ```
3. Back up Herdr's folder once, before the first item:
   ```bash
   B=~/.local/state/herdr-mod-backups/$(date +%F)-before-install; mkdir -p "$B"
   rsync -a --exclude '*.sock' ~/.config/herdr-app/ "$B/herdr-app/"
   ```

## What is durable and what isn't

- **The mod code is the payload.** `<item>/mod/` is copied as it is into
  `~/.config/herdr-app/mods/<item>/`. Only the work-name placeholders change (see Names).
  Don't rewrite a mod while installing it; if it breaks on a newer Herdr, say so, fix it
  with a test, and bring the fix back into this repo.
- **The wiring is perishable.** Layout blocks, `keys.json` entries, Claude Code hooks and
  status-line lines are worked examples captured on the date in the item's `Status` line.
  Read them critically: does the mechanism still exist in this Herdr, and does it still do
  what the item's **Why** needs? If not, re-derive it from `~/.config/herdr-app/AGENTS.md`
  (Herdr rewrites it for each release) and `herdr.d.ts`, and say that you did.

Read each item in this order: **Goal → Why → Depends on → Verify → Apply.**

## The loop: one item at a time

1. **Read the item's `README.md`.** Goal and Why first.
2. **Run its `Verify` block before changing anything.** If the mod is already installed and
   identical to the repo (the "Same as the repo" check below) and Verify passes, the item is
   done: say so and move on. If something already sits at that path and differs, stop and
   ask: it may hold changes that never reached this repo.
3. **Check `Depends on`.** Install missing dependencies first, in the README's order.
4. **Apply**: copy the mod (below), fill in the names, then do the item's own wiring.
5. **Wait for Herdr to reload** (about 10–15 s after the last file is saved), then run
   `Verify` in full.
6. **Report** what passed, with the output. If anything had to change, update the item's
   README (and `Status` line) in this repo.

**Never batch items.** When something breaks halfway, batched changes make it impossible to
tell which one did it.

## Installing a mod (worked example)

```bash
M=git                                   # the item's folder name = the mod's name
H=~/.config/herdr-app
test -e "$H/mods/$M" && echo "already there: compare before overwriting"
mkdir -p "$H/mods/$M" && cp -a "$M/mod/." "$H/mods/$M/"
# then fill in the work names (next section), then:
herdr-app check "$H/mods/$M"            # "check passed: …"
```

Herdr writes `gpui-kit.d.ts` and `jsconfig.json` into each mod folder itself (editor
typings). They are not part of any mod and are git-ignored here.

### Same as the repo

Whether an installed mod is exactly this repo's copy, names filled in:

```bash
M=git; T=$(mktemp -d); cp -a "$M/mod/." "$T/"
# fill in the names in $T as below, then:
diff -r -x gpui-kit.d.ts -x jsconfig.json -x __pycache__ "$T" ~/.config/herdr-app/mods/$M && echo same
rm -rf "${T:?}"
```

## Names

My work profile changes when my job does, so the repo holds placeholders, and the real values
live in `~/.config/work-profile.env` on the machine (the same file omarchy-dotfiles uses):

| Key in `work-profile.env` | Placeholder | Meaning |
|---|---|---|
| `WORK_NAME` | `<Work>` | The work profile's display name ("Claude Code (`<Work>`)") |
| `WORK_SLUG` | `<work>` | Lower-case command name: `claude-<work>`, profile folder `~/.claude-<work>` |
| `WORK_EMAIL_DOMAIN` | `<WorkEmailDomain>` | Email domain of a work Linear login (`linear` picks the Claude account by it) |
| `WORK_GITHUB_ORG` | `<WorkGitHubOrg>` | GitHub organisation whose repositories are work (`ci-dash` Investigate) |

- **Before the first item, read that file.** If it is missing, or lacks a key above, **ask
  me** for the values and add them. Never guess them.
- Fill them in **only on the machine**, right after copying a mod:
  ```bash
  . ~/.config/work-profile.env
  grep -rlZ -e '<work>' -e '<Work>' -e '<WorkEmailDomain>' -e '<WorkGitHubOrg>' ~/.config/herdr-app/mods/$M \
    | xargs -0 -r sed -i -e "s/<WorkGitHubOrg>/$WORK_GITHUB_ORG/g" -e "s/<WorkEmailDomain>/$WORK_EMAIL_DOMAIN/g" \
                         -e "s/<Work>/$WORK_NAME/g" -e "s/<work>/$WORK_SLUG/g"
  ```
  Afterwards `grep -rn '<work>\|<Work>' ~/.config/herdr-app/mods/$M` must print nothing.
- **Never write the real values into this repo**, including Status lines, captured output and
  test fixtures.
- **Nothing here names my real projects or me**, work or personal: test fixtures, comments and
  notes use neutral stand-ins: repositories `acme/shop-api` and `acme/orchard`, Linear keys
  `ORC-…`, `OPS-…`, `QA-…`, home `/home/me`, shell prompt `me@laptop`. Upstream credits (the
  mods' original authors and repositories) stay.

Mods with placeholders: `ci-dash`, `filetree` (notes only), `herdr-spaces-navigation`, `linear`,
`revive`, `usage-limits`, and `app-settings/`'s `programs.json` entry.

## Keeping the repo in step

When a mod changes on the machine, bring it back here the same day:

```bash
M=git
rsync -a --delete --exclude gpui-kit.d.ts --exclude jsconfig.json --exclude __pycache__ \
  ~/.config/herdr-app/mods/$M/ "$M/mod/"
. ~/.config/work-profile.env
grep -rlZ -F -e "$WORK_GITHUB_ORG" -e "$WORK_EMAIL_DOMAIN" -e "$WORK_NAME" -e "claude-$WORK_SLUG" "$M/mod" \
  | xargs -0 -r sed -i -e "s/$WORK_GITHUB_ORG/<WorkGitHubOrg>/g" -e "s/@$WORK_EMAIL_DOMAIN/@<WorkEmailDomain>/g" \
                       -e "s/$WORK_NAME/<Work>/g" -e "s/claude-$WORK_SLUG/claude-<work>/g"
grep -rni -e "$WORK_NAME" -e "$WORK_SLUG" -e "$WORK_GITHUB_ORG" -e "$WORK_EMAIL_DOMAIN" "$M/mod"   # must print nothing
git diff -- "$M"
```

Read the whole diff before committing: the substitution is mechanical, and a real repository,
Linear key, user name or home folder in a test fixture or comment has to become a neutral one by
hand (see Names).

Known difference: on the original machine (2026-11-10), test fixtures, notes and a few comments
in these mods still name real repositories, Linear keys and my home folder; the repo's copies
use the neutral stand-ins. When exporting from that machine, keep the repo's side of those hunks
(`git checkout -p`): `filetree/NOTES.md`, `herdr-spaces-navigation/{CARDS.md,test/*}`,
`linear/main.js`, `pr-flow/{local.js,main.js}`, `tabs-run/{tab-names.js,test/*}`,
`usage-limits/test/*`.

## Hard rules

- **Being written here is not evidence; the running app is.** A mod is installed when its
  tests pass in its installed folder, `herdr-app check` passes, `herdr-app status` shows
  `errors: []`, and (once the layout is in) it shows and works on screen.
- **Report faithfully.** If a step failed or you skipped it, say so with the output.
- **Never edit Herdr's shipped mods, layouts or `frame/`.** Herdr restores shipped files on the
  next start; clone with `mod.clone` / `layout.clone` instead.
- **Back up before overwriting** a mod folder, a layout, `keys.json` or a Claude Code
  `settings.json`: copy it under `~/.local/state/herdr-mod-backups/<date>-<what>/`.
- **Don't drive my window.** Don't click in it, type into my terminals, open tabs, or send test
  prompts to my real Claude Code sessions. Check with tests, `herdr-app check`, `herdr-app status`
  and `herdr-app shot <file>`; ask me to look when only eyes can tell.
- **Don't touch the clipboard** to test anything: it holds my real copies.
- **Never run `hc server stop`**: it ends every terminal.
- **Node, never bun**, for scripts and hooks.
- **No new keyboard shortcuts** unless I ask, and ask before replacing a key I already use.
- Guard every `rm -rf` with `${VAR:?}`.

## Repo map

| Path | What it is |
|---|---|
| `README.md` | What this is and the order, for humans |
| `GOTCHAS.md` | Herdr traps found while building these mods; read first |
| `<item>/README.md` | Goal / Applies to / Status / Depends on / Why / Apply / Verify / Gotchas |
| `<item>/mod/` | The mod's files, copied as they are into `~/.config/herdr-app/mods/<item>/` |
| `<item>/mod/NOTES.md`, `CARDS.md` | The mod's own notes: what differs from upstream, data, tests |
| `layout/main-navigation.json` | The layout file, copied as it is |
