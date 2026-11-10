# prerequisites

**Goal** — Everything the mods need from the machine is there before the first mod goes in:
Herdr itself, the command-line tools the mods run, the logins they use, both Claude Code
profiles, and the work names.

**Applies to** — packages, `gh` and `linear` logins, `~/.claude`, `~/.claude-<work>`,
`~/.config/work-profile.env`

**Status** — captured 2026-11-10 from the working setup (Omarchy 4.5.0-3, herdr-app 0.1.13,
hc 0.1.18, Node 22.23.3, Claude Code 2.1.322, gh 2.103.3). Not yet run on a fresh machine.

---

## Why

Each mod runs other programs: `gh` for PRs, CI and the cards; the `linear` CLI for Linear;
`git`, `python3` and `node` for helpers and tests; `wl-copy` and `xdg-open` for copy and open;
`nvim` for the Vim tab; `claude` for the usage limits. A missing one usually shows up as an
empty panel, not an error.

## Apply

**1. Herdr.** The desktop app and its core, from the AUR:

```bash
omarchy pkg aur add herdr-app        # pulls herdr-core (hc); `herdr` (the TUI) is separate
herdr-app --version && hc --version
```

Start it once, so `~/.config/herdr-app/` exists with Herdr's own `AGENTS.md`, `herdr.d.ts`
and the shipped mods. Read that `AGENTS.md`: it is rewritten for each release and is the
reference for anything here that needs re-deriving.

**2. Tools.**

```bash
omarchy pkg add git jq python nodejs-lts-jod wl-clipboard neovim xdg-utils
omarchy pkg aur add linear-cli-schpet-bin
```

`gh` and `claude` come from mise on my machine (`mise use -g gh`, Claude Code's own
installer or mise). Whatever installs them, they must be on the login PATH, because Herdr
starts programs with the login environment.

**3. Logins.**

```bash
gh auth status || gh auth login       # PRs, CI, the cards' PR and CI rows
linear auth login                     # Linear panel and the cards' Linear row
```

The Linear panel changes issues only if the CLI's key has write access; the panel checks
this and says how to fix it.

**4. Claude Code profiles.** Personal `claude` with `~/.claude`, and work `claude-<work>` with
`~/.claude-<work>`. omarchy-dotfiles' `claude-work-account/` sets up the second one, and its
`claude-statusline/` the status line that `usage-limits` hooks into. Apply those first.

<a id="work-names"></a>
**5. Work names.** Read `~/.config/work-profile.env`. It needs these keys (the first two come
from omarchy-dotfiles' `chromium-work-profile/`; the last two are this repo's):

```bash
WORK_NAME="<Work>"                    # display name
WORK_SLUG="<work>"                    # lower-case command name: claude-<work>
WORK_EMAIL_DOMAIN="<WorkEmailDomain>" # e.g. example.com, without the @
WORK_GITHUB_ORG="<WorkGitHubOrg>"     # the work organisation on GitHub
```

If the file or a key is missing, **ask me** for the value and add it. Never guess, and never
copy the values into this repo.

## Verify

```bash
for b in herdr-app hc git jq python3 node wl-copy nvim xdg-open gh linear claude; do
  command -v $b >/dev/null || echo "missing: $b"; done
node --version                                  # v22 or newer
gh auth status >/dev/null 2>&1 && echo "gh ok"
linear api '{ viewer { id } }' >/dev/null 2>&1 && echo "linear ok"
. ~/.config/work-profile.env && for k in WORK_NAME WORK_SLUG WORK_EMAIL_DOMAIN WORK_GITHUB_ORG; do
  [ -n "${!k}" ] || echo "missing $k"; done
test -d ~/.claude && test -d ~/.claude-"$WORK_SLUG" && echo "both profiles"
command -v claude-"$WORK_SLUG" >/dev/null && echo "work command ok"
```

Expect no `missing` lines, and `gh ok`, `linear ok`, `both profiles`, `work command ok`.

## Gotchas

- **bash, not fish**, as the shell Herdr starts. `revive`'s resume block lives in
  `~/.bashrc`, and the Vim tab closing with nvim relies on Herdr's bash wrapper.
- **No bun.** The upstream `filetree` hook was bun; it was ported to Node.
