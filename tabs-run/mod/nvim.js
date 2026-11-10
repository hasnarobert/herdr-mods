// The Vim button, between Review and Git: a new tab in the active space running nvim in the folder of the
// focused terminal or agent. While a panel or a mod pane holds the keyboard, the terminal last
// focused in the same tab counts (as the Git panel follows it), else a terminal in that tab (its
// focused one first), else the space's folder. No folder at all: nvim starts where tabs start.
// Pure (no herdr import), so node can test it.

/**
 * @param {{ focus: object|null, last: object|null, panes: object[], space: object|null }} at
 *   focus: focused() now; last: the last focused() that had a terminal; panes: panes();
 *   space: the active space.
 */
export function nvimFolder({ focus, last, panes, space }) {
  if (focus?.terminal && focus.cwd) return focus.cwd;
  const tab = focus?.tab ?? space?.tabs?.find((t) => t.active)?.id ?? null;
  if (last?.cwd && focus && last.space === focus.space && last.tab === tab) return last.cwd;
  const inTab = panes.filter((p) => p.tab === tab && p.terminal && p.cwd);
  return (inTab.find((p) => p.focused) ?? inTab[0])?.cwd ?? space?.folder ?? null;
}

/** tab.new's arguments. The tab is born named "Vim", a name of its own, so the tab renamer
 *  (tab-names.js) leaves it alone: nvim is Herdr's "nvim" program, named Neovim, and only a tab
 *  named after its program is taken over. programs.json gives nvim this mod's vim.svg, a simple Vim diamond (keep its name:
 *  renamed "Vim", the renamer would take these tabs over).
 *  Quitting nvim closes the tab (the user's ask). Herdr runs argv in the interactive shell as
 *  bash -lic 'unalias -- X 2>/dev/null; "$@"; exec "$0" -i' bash <argv>, so a program that exits
 *  normally leaves a shell behind (Ctrl+C cancels the rest of that line instead, which is why a
 *  run-scripts tab closes on Ctrl+C). "exec" as the first word makes the shell become nvim, after
 *  .bashrc (the same PATH): when nvim ends the terminal ends, and Herdr closes its pane and, with
 *  no other pane, the tab. Bash only: fish's wrapper (command $argv[2..]) has no `command exec`. */
export function nvimTab(folder) {
  const argv = ["exec", "nvim"];
  return folder ? { name: "Vim", argv, folder } : { name: "Vim", argv };
}
