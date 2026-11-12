// Opening the PRs panel (the user's ask, 2026-11-12): if the focused terminal's branch has a PR,
// the panel opens at it; otherwise at the list. Back still goes to the list. While it shows, what
// you opened stays until you switch to another tab or space: then that one's PR, or the list.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register(new URL("./loader.mjs", import.meta.url));
const { default: PrFlow } = await import("../main.js");
const { translator } = await import("../i18n.js");

const URL7 = "https://github.com/acme/orchard/pull/7", URL8 = "https://github.com/acme/orchard/pull/8";
const card = (number, branch) => ({ url: `https://github.com/acme/orchard/pull/${number}`, repo: "acme/orchard", number, branch,
  pr: { state: "OPEN", headRefName: branch, headRefOid: `oid-${number}`, title: `PR ${number}`, url: `https://github.com/acme/orchard/pull/${number}`, latestReviews: [] } });

// The panel copy as init leaves it, with the focused terminal in acme/orchard on `branch`.
function panel({ branch = "orc-7", fresh = branch, cards = [card(7, "orc-7"), card(8, "orc-8")] } = {}) {
  const p = new PrFlow();
  const heads = [];
  Object.assign(p, {
    t: translator("en"), viewer: false, watcher: false, url: null, issueUrl: null, settingsOpen: false, mergeMenu: null, mergeConfirm: null, logs: new Map(),
    handle: { focus() {} }, lastCwd: "/home/me/repos/orchard",
    here: { key: "|/home/me/repos/orchard", repo: "acme/orchard", head: { oid: "x", branch }, resolving: false },
    tracker: { cards: () => cards },
    remoteOf: async () => "acme/orchard",
    headOf: async (cwd) => { heads.push(cwd); return { oid: "x", branch: TABS[cwd] ?? fresh }; },
  });
  p.heads = heads;
  return p;
}
// Two worktrees of acme/orchard, each in a tab of its own, and a third tab on develop.
const TABS = { "/home/me/wt/orc-7": "orc-7", "/home/me/wt/orc-8": "orc-8", "/home/me/repos/orchard-dev": "develop" };
const at = (space, tab, cwd) => ({ space, tab, pane: `${tab}-p`, terminal: `${tab}-t`, shown: null, agent: null, cwd });
const A = at("s1", "t1", "/home/me/wt/orc-7"), B = at("s1", "t2", "/home/me/wt/orc-8"), DEV = at("s2", "t3", "/home/me/repos/orchard-dev");
const focus = (f) => { globalThis.__herdr = { ...(globalThis.__herdr ?? {}), focused: f }; };

const cx = () => {
  const c = { notified: 0, jobs: [], notify() { c.notified++; }, spawn(fn) { const j = Promise.resolve().then(() => fn(c)); c.jobs.push(j); return j; }, sleep: async () => {} };
  c.settle = async () => { while (c.jobs.length) await c.jobs.shift(); };
  return c;
};

test("opening the panel on a branch with a PR shows that PR at once", async () => {
  const p = panel(), c = cx();
  p.noteOpen(true, c);
  assert.equal(p.url, URL7, "from the branch already known: no flash of the list");
  await c.settle();
  assert.equal(p.url, URL7, "and it stays after checking the branch again");
  assert.deepEqual(p.heads, ["/home/me/repos/orchard"], "the branch is read again in the focused terminal's folder");
});

test("opening the panel on a branch without a PR shows the list, even if a PR was open before", async () => {
  const p = panel({ branch: "develop" }), c = cx();
  p.url = URL8;
  p.noteOpen(true, c);
  assert.equal(p.url, null);
  await c.settle();
  assert.equal(p.url, null);
});

test("while the panel shows, it keeps what you opened: Back to the list stays on the list", async () => {
  const p = panel(), c = cx();
  p.noteOpen(true, c); await c.settle();
  p.back(c);
  p.noteOpen(true, c); await c.settle();
  assert.equal(p.url, null, "still open: nothing changes");
  p.noteOpen(false, c);
  p.noteOpen(true, c); await c.settle();
  assert.equal(p.url, URL7, "closed and opened again: the branch's PR again");
});

test("a branch switched since the panel last looked: the fresh one decides", async () => {
  const p = panel({ branch: "orc-7", fresh: "orc-8" }), c = cx();
  p.noteOpen(true, c);
  await c.settle();
  assert.equal(p.url, URL8);
  assert.equal(p.here.head.branch, "orc-8", "and it's remembered for next time");
});

test("going somewhere before the check finishes wins over it", async () => {
  const p = panel({ branch: "develop", fresh: "orc-7" }), c = cx();
  p.noteOpen(true, c);
  p.openPr(URL8, c);
  await c.settle();
  assert.equal(p.url, URL8, "the PR you clicked, not the branch's");
});

test("opening also leaves settings and an open issue, for the PR or the list", async () => {
  const p = panel(), c = cx();
  Object.assign(p, { settingsOpen: true, issueUrl: "https://linear.app/x/issue/ORC-7" });
  p.noteOpen(true, c);
  assert.equal(p.settingsOpen, false);
  assert.equal(p.issueUrl, null);
});

test("an agent card's PR row that asked for a PR wins over the branch's", async () => {
  globalThis.__herdr = { shared: { "pr-flow.open": { url: URL8, at: Date.now() } } };
  try {
    const p = panel(), c = cx();
    p.noteOpen(true, c);
    await c.settle();
    assert.notEqual(p.url, URL7, "the branch's PR doesn't replace the card's request");
  } finally { delete globalThis.__herdr; }
});

const stack = (hidden, active) => ({ id: "root", children: [{ id: "panel", hidden, children: [{ id: "panel-body", active, children: [
    { id: "files", content: { mod: "filetree" } }, { id: "prs", content: { mod: "pr-flow", props: { mine: true } } }] }] }] });

test("render notices the panel opening in the right panel's stack", () => {
  const p = panel(), seen = [];
  p.noteOpen = (open) => seen.push(open);
  for (const layout of [stack(true, "prs"), stack(false, "files"), stack(false, "prs")]) {
    globalThis.__herdr = { layout };
    try { p.render(cx()); } catch { /* the rest of the panel needs more than this test gives it */ }
  }
  delete globalThis.__herdr;
  assert.deepEqual(seen, [false, false, true], "hidden, another panel, then the PRs panel on screen");
});

test("the once-a-second look notices the panel closing too (Herdr may not draw a hidden panel)", async () => {
  const p = panel(), c = cx();
  c.timer = { every() {} };
  globalThis.__herdr = { layout: stack(false, "prs") };
  try {
    p.look(c); await c.settle();
    assert.equal(p.url, URL7, "opened: the branch's PR");
    p.back(c);
    globalThis.__herdr = { layout: stack(true, "prs") };
    p.look(c); await c.settle();
    assert.equal(p.wasOpen, false, "closed");
    globalThis.__herdr = { layout: stack(false, "prs") };
    p.look(c); await c.settle();
    assert.equal(p.url, URL7, "opened again: the branch's PR again");
  } finally { delete globalThis.__herdr; }
});

test("a new folder in focus: its branch is read with its repository, ready for the next opening", async () => {
  const p = panel({ branch: "orc-7", fresh: "orc-8" }), c = cx();
  p.here = { key: null, repo: null, head: null, resolving: false };
  globalThis.__herdr = { layout: stack(true, "prs") }; // the panel closed: the watcher checks GitHub, not this copy
  try {
    p.follow(c); await c.settle();
    assert.equal(p.here.repo, "acme/orchard");
    assert.deepEqual(p.here.head, { oid: "x", branch: "orc-8" });
  } finally { delete globalThis.__herdr; }
});

test("while the panel shows, switching to another tab shows that tab's PR", async () => {
  try {
    const p = panel(), c = cx();
    focus(A); p.noteOpen(true, c); await c.settle();
    assert.equal(p.url, URL7);
    focus(B); p.noteOpen(true, c); await c.settle();
    assert.equal(p.url, URL8, "the other worktree's PR");
    focus(A); p.noteOpen(true, c); await c.settle();
    assert.equal(p.url, URL7, "and back");
  } finally { delete globalThis.__herdr; }
});

test("switching to a space whose branch has no PR shows the list, leaving settings or an issue", async () => {
  try {
    const p = panel(), c = cx();
    focus(A); p.noteOpen(true, c); await c.settle();
    p.issueUrl = "https://linear.app/x/issue/ORC-7";
    focus(DEV); p.noteOpen(true, c); await c.settle();
    assert.equal(p.url, null);
    assert.equal(p.issueUrl, null);
    p.settingsOpen = true;
    focus(B); p.noteOpen(true, c); await c.settle();
    assert.equal(p.settingsOpen, false);
    assert.equal(p.url, URL8);
  } finally { delete globalThis.__herdr; }
});

test("in the same tab, what you opened stays; so it does when nothing is focused (the panel clicked)", async () => {
  try {
    const p = panel(), c = cx();
    focus(A); p.noteOpen(true, c); await c.settle();
    p.openPr(URL8, c);
    p.noteOpen(true, c); await c.settle();
    assert.equal(p.url, URL8, "same tab: the PR you clicked stays");
    focus(null); p.noteOpen(true, c); await c.settle();
    assert.equal(p.url, URL8, "nothing focused: stays");
    focus(A); p.noteOpen(true, c); await c.settle();
    assert.equal(p.url, URL8, "focus back on the same tab: not a switch");
  } finally { delete globalThis.__herdr; }
});

test("two quick switches: the last tab decides", async () => {
  try {
    const p = panel(), c = cx();
    focus(A); p.noteOpen(true, c); await c.settle();
    focus(DEV); p.noteOpen(true, c);
    focus(B); p.noteOpen(true, c);
    await c.settle();
    assert.equal(p.url, URL8);
  } finally { delete globalThis.__herdr; }
});

test("a switch made by an agent card's PR row leaves its PR to it", async () => {
  try {
    const p = panel(), c = cx();
    focus(A); p.noteOpen(true, c); await c.settle();
    globalThis.__herdr.shared = { "pr-flow.open": { url: URL8, at: Date.now() } };
    focus(DEV); p.noteOpen(true, c); await c.settle();
    assert.equal(p.url, URL7, "not the list: the card's request decides (openRequested)");
  } finally { delete globalThis.__herdr; }
});
