# herdr-mods

My [Herdr](https://herdr.dev) desktop app setup: the mods I built or adapted, the layout
that places them, and the keys, settings and Claude Code wiring they need. Organised so an
agent can rebuild it on a fresh Herdr install **one mod at a time, verifying each**, the
same way [omarchy-dotfiles](../omarchy-dotfiles/) rebuilds the desktop.

## What this is

Each item gets a folder with a `README.md` stating what it is for, why it exists, what it
depends on, how it is wired in, and the commands that prove it works. Mods also carry their
code in `<item>/mod/`.

One difference from omarchy-dotfiles: there, the config snippets are examples to re-derive
for each release. Here, **the mod code is what gets installed**. It is copied byte for byte
into `~/.config/herdr-app/mods/<name>/` (after filling in the work names, below). What may
need re-deriving on a newer Herdr is the *wiring*: layout blocks, keys, hooks, and anything
a newer Herdr does differently.

There is no install script, on purpose. Installing means reading an item, checking whether
it is still wanted and still works on the Herdr in front of you, copying it, wiring it, and
proving it with its `Verify` block.

## How to use it

Open a Claude Code session in this directory and say something like:

> Read this repo and install every item on this machine, one at a time, verifying each.

Or, for a single item:

> Read `git/` and install the Git panel.

[`CLAUDE.md`](CLAUDE.md) loads automatically and carries the full operating rules. The
short version:

1. **Read [`GOTCHAS.md`](GOTCHAS.md) first.** Several Herdr traps fail silently.
2. **One item at a time**, in the order below, each verified before the next.
3. **Work names are placeholders** (`<work>`, `<Work>`, …). They are filled in when a mod
   is copied onto the machine, from `~/.config/work-profile.env`, and never written back
   into this repo.
4. **The repo gets updated** whenever a mod changes on the machine, or the wiring had to be
   re-derived.

### Items, in recommended order

| # | Folder | What it gives |
|---|--------|---------------|
| 1 | [`prerequisites/`](prerequisites/) | Packages, logins, the two Claude profiles, the work names |
| 2 | [`app-settings/`](app-settings/) | `settings.json` and the `claude-<work>` program in `programs.json` |
| 3 | [`omarchy-theme/`](omarchy-theme/) | Herdr's theme follows the current Omarchy theme |
| 4 | [`usage-limits/`](usage-limits/) | Status bar: both Claude accounts' limits, Codex's tokens, and the focused Claude or Codex session's model, effort and context as menus |
| 5 | [`pane-header/`](pane-header/) | Pane headers, with no line under them (the full review tab is titled "Review") |
| 6 | [`file-icons/`](file-icons/) | Material file icons; `filetree` loads its icons from here |
| 7 | [`filetree/`](filetree/) | **Files** panel: git status, search, previews, Claude's activity in the tree |
| 8 | [`annotator/`](annotator/) | **Review** panel: comment on local changes and send them to the agent |
| 9 | [`git/`](git/) | **Git** panel: stage, commit, branches, rewrite commits, worktrees |
| 10 | [`pr-flow/`](pr-flow/) | **PRs** panel: your open PRs, CI, reviews, merge; a background watcher |
| 11 | [`ci-dash/`](ci-dash/) | **CI** panel: GitHub Actions runs, filters, Investigate |
| 12 | [`linear/`](linear/) | **Linear** panel: issues, status changes, plays |
| 13 | [`revive/`](revive/) | **Revive** panel: resume Claude Code and Codex sessions lost to a restart |
| 14 | [`run-scripts/`](run-scripts/) | The package.json script runner the tab bar opens |
| 15 | [`tabs-run/`](tabs-run/) | Tab bar: browser-like tabs joined to the pane, panel buttons, script runner, automatic tab names, Vim tab |
| 16 | [`herdr-spaces-navigation/`](herdr-spaces-navigation/) | Spaces sidebar: Work/Personal headings, each space a card holding a card per Claude or Codex agent (git, PR, CI, Linear, todos, subagents) |
| 17 | [`layout/`](layout/) | `main-navigation`, the layout that places all of the above |
| 18 | [`keys/`](keys/) | Ctrl+Space chords, Alt+arrows between spaces and tabs |

Mods come before the layout because the layout names every one of them. Until `layout/` is
in, a mod is checked by its tests and `herdr-app check`; its by-eye check comes after.

## Names that stay out of this repo

My work profile (the second Claude Code account, the work GitHub organisation and the email
domain that marks a work Linear login) is written as placeholders, so the repo doesn't depend
on one employer. The values live on the machine in `~/.config/work-profile.env`, shared with
omarchy-dotfiles. See [`prerequisites/`](prerequisites/#work-names).

## Environment this assumes

| | |
|---|---|
| Herdr | the desktop app `herdr-app` **0.1.13**, with `herdr-core` (`hc` 0.1.18), from the AUR |
| Desktop | Omarchy 4.5 (Hyprland, Wayland); `omarchy-theme` and the clipboard code assume it |
| Shell | bash (Herdr starts terminals as interactive bash; `revive` and the Vim tab rely on it) |
| Node | 22 (`nodejs-lts-jod`): the mods' tests and two Claude Code hooks; never bun |
| Claude Code | two profiles: `~/.claude` (personal) and `~/.claude-<work>` (work) |

## Ground rules

- **Never edit Herdr's shipped mods or layouts.** Herdr restores them on the next start.
  Clone first (`mod.clone`, `layout.clone`); every mod here is already a clone or a separate mod.
- Back up before overwriting anything in `~/.config/herdr-app/`.
- `herdr-app status` must show `errors: []` after every change.
