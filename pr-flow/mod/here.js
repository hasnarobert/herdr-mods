// Local change (the user's ask, 2026-11-10): the PRs panel lists only the PRs of the focused
// terminal's repository, as the CI panel (mods/ci-dash) does, and the PRs button's dot counts
// only those. No Herdr imports, so node can test it (test/here.test.js).

// A mod pane has no folder of its own, so look at the terminals around it: the focused pane,
// then its tab, then the rest of its space (ci-dash's location()). `last` is the folder found
// before; it stays when nothing is focused, so clicking the panel never loses the repository.
// `found` says whether this is a new find (to keep as the next `last`).
export function focusFolder({ focus, spaceList = [], paneList = [], last = null }) {
  const space = spaceList.find((s) => s.id === focus?.space) ?? spaceList.find((s) => s.active);
  const pane = focus?.pane ? paneList.find((p) => p.pane === focus.pane) : null;
  const on = focus?.pane === null && String(focus?.terminal ?? "").includes("/")
    ? focus.terminal.split("/")[0] : space?.machine ?? null;
  const inTab = paneList.find((p) => p.tab === focus?.tab && p.cwd)?.cwd;
  const spaceTabs = new Set((space?.tabs ?? []).map((tab) => tab.id));
  const inSpace = paneList.find((p) => spaceTabs.has(p.tab) && p.cwd)?.cwd;
  const near = pane?.cwd || focus?.cwd || inTab || inSpace;
  return { cwd: near || last || space?.folder || null, on, found: Boolean(near) };
}

// GitHub names are case-insensitive; a remote and a PR URL may spell one differently.
export const sameRepo = (a, b) => Boolean(a && b) && String(a).toLowerCase() === String(b).toLowerCase();

// The cards of one repository ("owner/name"); none without one (not a GitHub repository).
export const inRepo = (cards, repo) => (repo ? (cards ?? []).filter((c) => sameRepo(c.repo, repo)) : []);
