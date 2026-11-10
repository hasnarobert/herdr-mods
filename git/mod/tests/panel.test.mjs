// The panel as Herdr would draw it (tests/harness): every view, the menus and dialogs, rendered
// with stand-ins for Herdr's modules against a real repository. Catches what `herdr-app check`
// can't reach: the ready state, the Branches and Worktrees views, rewrite menus, dialogs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { harness, texts } from "./harness/index.js";
import { env, base, fresh, repo, git, commit, tryGit } from "./repos.mjs";

// main with three commits pushed to a stand-in remote, a branch, a worktree, a stash, staged and unstaged changes.
function busyRepo() {
  const bare = join(base, fresh("remote") + ".git"); execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare], { env });
  const d = repo(); git(d, "remote", "add", "origin", bare);
  commit(d, "a.txt", "a\n", "A"); commit(d, "b.txt", "b\n", "B"); const c = commit(d, "c.txt", "c\n", "C");
  git(d, "push", "-q", "-u", "origin", "main");
  git(d, "branch", "feat");
  const wt = join(base, fresh("wt")); git(d, "worktree", "add", "-q", "-b", "wt-branch", wt);
  writeFileSync(join(d, "s.txt"), "s\n"); git(d, "stash", "push", "-q", "-u", "-m", "kept");
  writeFileSync(join(d, "a.txt"), "a2\n"); git(d, "add", "a.txt"); writeFileSync(join(d, "b.txt"), "b2\n");
  return { d, wt, head: c };
}
const panel = async (d, extra = {}) => {
  const h = harness({ props: { folder: d }, env, ...extra });
  await h.start();
  assert.equal(h.state.error, undefined, String(h.state.error?.stack ?? ""));
  return h;
};

test("the graph view draws the repository: header, commit box, groups, the switch and the commits", async () => {
  const { d, head } = busyRepo();
  const h = await panel(d);
  const g = h.mod.part;
  assert.equal(g.state, "ready");
  for (const id of ["git", "graph-branch", "graph-refresh", "git-commit-message", "git-commit", "git-commit-menu", "git-group-staged", "git-group-changes", "git-view", "graph-scope", "graph-remotes", "git-pull", `c-${head}`])
    assert.ok(h.byId(id), id);
  assert.ok(texts(h.nodes).includes("Worktrees 1"), "the switch counts the worktree");
  assert.equal(h.byId("git").calls.bg[0], "#17191d", "the lighter background, not chrome");
});

test("the branch chip opens the Branches view; it lists branches with their actions", async () => {
  const { d } = busyRepo();
  const h = await panel(d);
  h.byId("graph-branch").events.on_click({}, h.cx); await h.drain(); h.render();
  assert.equal(h.mod.part.view, "branches");
  assert.equal(h.state.storage.view, "branches", "remembered");
  const words = texts(h.nodes);
  for (const name of ["main", "feat", "wt-branch", "New branch…"]) assert.ok(words.includes(name), name);
  // Right-click a branch: the graph label's menu, at the pointer.
  const feat = h.mod.part.branchesView.rows.findIndex((b) => b.name === "feat");
  h.byId(`git-branch-${feat}`).events.on_mouse_down({}, h.cx);
  const menu = h.state.overlays.at(-1);
  assert.equal(menu.props.role, "menu"); assert.deepEqual([menu.props.target.kind, menu.props.target.name], ["branch", "feat"]);
});

test("the Worktrees view lists the main checkout and the worktree, and deletes through a dialog", async () => {
  const { d, wt } = busyRepo();
  const h = await panel(d, { spacesList: [{ id: "s7", name: "wt", tabs: [{ id: "t7" }] }], panesList: [{ tab: "t7", terminal: "x", cwd: wt }] });
  h.mod.part.setView("worktrees", h.cx); await h.drain(); h.render();
  assert.ok(h.byId("git-worktree-0") && h.byId("git-worktree-1"));
  // Calmer than tags and dots on one line: a section per kind, the space as a link on the right.
  assert.ok(texts(h.nodes).includes("Main checkout")); assert.ok(texts(h.nodes).includes("Worktrees"));
  assert.ok(!texts(h.nodes).includes("main checkout"), "no tag in the row");
  assert.ok(h.byId("git-worktree-space-1"), "the space it's open in");
  assert.ok(texts(h.nodes).includes("wt"));
  // Hover the worktree, press its trash: the delete dialog, naming the space it closes.
  h.byId("git-worktree-1").events.on_hover(true, h.cx); h.render();
  h.byId("git-worktree-delete-1").events.on_click({}, h.cx);
  const dialog = h.state.overlays.at(-1);
  assert.equal(dialog.props.action.type, "removeWorktree");
  assert.deepEqual(dialog.props.action.space, { id: "s7", name: "wt", terminals: 1 });
  // A click on the row goes to that space.
  h.byId("git-worktree-1").events.on_click({}, h.cx);
  assert.deepEqual(h.state.runs.at(-1), { command: "space.select", args: { id: "s7" } });
});

test("a commit's right-click offers rewrites; Reword reads the message, then asks in a multi-line field", async () => {
  const { d, head } = busyRepo();
  const h = await panel(d);
  const g = h.mod.part;
  g.contextMenu(head, { local_position: { x: 2 } }, h.cx);
  const menu = h.state.overlays.at(-1);
  assert.deepEqual(menu.props.target.rewrite, { reword: true, drop: true, moveUp: false, moveDown: true, squash: true, fixup: true });
  // The menu, as its own copy of the mod draws and runs it.
  const m = harness({ props: { role: "menu", target: menu.props.target, ctx: menu.props.ctx }, env });
  m.mod.init(m.mod.props, m.cx); m.render();
  const labels = m.mod.part.items.filter((i) => !i.separator).map((i) => i.label);
  for (const l of ["Reword…", "Move down", "Squash into parent…", "Fixup into parent…", "Drop…"]) assert.ok(labels.includes(l), l);
  m.mod.part.choose(m.mod.part.items.findIndex((i) => i.label === "Reword…"), m.cx); await m.drain();
  const dialog = m.state.overlays.at(-1);
  assert.equal(dialog.props.role, "dialog");
  assert.equal(dialog.props.action.message, "C"); assert.equal(dialog.props.action.pushed, true);
  // The dialog: a textarea, and the pushed warning.
  const dl = harness({ props: { role: "dialog", action: dialog.props.action, ctx: dialog.props.ctx }, env });
  dl.mod.init(dl.mod.props, dl.cx); dl.render();
  assert.ok(dl.byId("textarea"));
  assert.ok(texts(dl.nodes).some((s) => /Force push/.test(s)));
  assert.ok(texts(dl.nodes).includes("Message (Ctrl+Enter to reword)"));
});

test("a file's right-click menu, the commit box's ⌄ menu, and Review's unsent warning", async () => {
  const { d, head } = busyRepo();
  const h = await panel(d, { sharedState: { "annotator.unsent": {} } });
  h.state.shared["annotator.unsent"] = { [`|${d}`]: { count: 2, head } }; h.render();
  assert.ok(h.byId("git-commit-warning"));
  assert.ok(texts(h.nodes).some((s) => /2 unsent Review comments/.test(s)));
  h.byId("git-file-changes-0").events.on_mouse_down({}, h.cx);
  assert.deepEqual(h.state.overlays.at(-1).props.items.filter((i) => !i.separator).map((i) => i.label), ["Stage", "Discard changes…", "Open in Review", "Copy path"]);
  h.byId("git-commit-menu").events.on_click({}, h.cx);
  assert.deepEqual(h.state.overlays.at(-1).props.items.filter((i) => !i.separator).map((i) => i.label).slice(0, 3), ["Amend last commit…", "Stash all changes…", "Stash staged changes…"]);
  // Open in Review, as the menu runs it: the layout's `changes` block.
  const m = harness({ props: { role: "menu", items: [{ label: "Open in Review", icon: "review", action: { type: "openReview" } }], ctx: h.mod.part.ctx }, env });
  m.mod.init(m.mod.props, m.cx); m.render(); m.mod.part.choose(0, m.cx);
  assert.deepEqual(m.state.runs, [{ command: "layout.select", args: { stack: "panel-body", child: "changes" } }, { command: "layout.show", args: { id: "panel" } }]);
});

test("a cherry-pick stopped on a conflict shows its banner with Continue, Skip and Abort", async () => {
  const d = repo(); commit(d, "f.txt", "base\n");
  git(d, "checkout", "-qb", "side"); const pick = commit(d, "f.txt", "side\n", "side");
  git(d, "checkout", "-q", "main"); commit(d, "f.txt", "main\n", "main");
  tryGit(d, "cherry-pick", pick);
  const h = await panel(d);
  assert.equal(h.mod.part.operation, "cherry-pick");
  assert.ok(texts(h.nodes).includes("Cherry-picking…"));
  assert.ok(h.byId("git-skip") && h.byId("git-abort"));
  assert.equal(h.byId("git-pull"), undefined, "the banner takes the transfer buttons' place");
  assert.equal(h.byId("git-continue"), undefined, "Continue waits for the conflict to be resolved");
});

test("no sync: Fetch, Pull, Push and Force push always show; stashing lives in the commit button's ⌄", async () => {
  const { d } = busyRepo();
  const h = await panel(d);
  for (const id of ["git-fetch", "git-pull", "git-push", "git-force-push"]) assert.ok(h.byId(id), id);
  assert.equal(h.byId("git-sync"), undefined); assert.equal(h.byId("git-sync-menu"), undefined);
  const items = h.mod.part.changes.commitMenuItems().map((i) => i.label);
  for (const l of ["Amend last commit…", "Stash all changes…", "Stash staged changes…", "Apply stash@{0}: On main: kept", "Pop stash@{0}: On main: kept", "Drop stash@{0}: On main: kept"]) assert.ok(items.includes(l), l);
  // Force push asks first; Push and Fetch go at once.
  h.byId("git-force-push").events.on_click({}, h.cx);
  assert.equal(h.state.overlays.at(-1).props.action.type, "forcePush");
});

test("Pull on a diverged branch asks how to combine them, and never pushes", async () => {
  const { d } = busyRepo();
  git(d, "stash", "push", "-q");
  git(d, "commit", "-q", "--allow-empty", "-m", "local only");
  const other = join(base, fresh("other")); execFileSync("git", ["clone", "-q", git(d, "remote", "get-url", "origin"), other], { env });
  commit(other, "o.txt", "o\n", "theirs"); git(other, "push", "-q"); git(d, "fetch", "-q");
  const h = await panel(d);
  assert.deepEqual([h.mod.part.ahead, h.mod.part.behind], [1, 1]);
  h.byId("git-pull").events.on_click({}, h.cx); await h.drain();
  const dialog = h.state.overlays.at(-1);
  assert.equal(dialog.props.action.type, "pullRebase");
  assert.deepEqual(dialog.props.action.force, { remote: "origin", branch: "main" });
});

test("the view switch keeps its size: the graph's toggles sit in the graph's own column header", async () => {
  const { d } = busyRepo();
  const h = await panel(d);
  const bar = () => h.byId("git-view-bar").children.length;
  const sizes = [];
  for (const view of ["graph", "branches", "worktrees"]) { h.mod.part.setView(view, h.cx); await h.drain(); h.render(); sizes.push(bar()); }
  assert.deepEqual(sizes, [1, 1, 1]);
  // The user's order: Branches, Worktrees, then Graph.
  assert.deepEqual(h.nodes.map((n) => n.id).filter((id) => /^git-view-(branches|worktrees|graph)$/.test(id ?? "")), ["git-view-branches", "git-view-worktrees", "git-view-graph"]);
  h.mod.part.setView("graph", h.cx); await h.drain(); h.render();
  assert.ok(h.byId("graph-columns").children.flatMap((c) => c?.__data ? [c.__data] : []).length > 0);
  assert.ok(h.byId("graph-scope") && h.byId("graph-remotes"));
});

test("an amend dialog renders", async () => {
  const { d } = busyRepo();
  const h = await panel(d);
  const dl = harness({ props: { role: "dialog", action: { type: "amend", message: "C\n\nbody", pushed: false }, ctx: h.mod.part.ctx }, env });
  dl.mod.init(dl.mod.props, dl.cx); dl.render();
  assert.ok(dl.byId("textarea")); assert.ok(dl.byId("gd-ok"));
});

test("no keyboard mode on show: no accent border, no key hints, no cursor, even while the panel has the keyboard", async () => {
  const { d, head } = busyRepo();
  const h = await panel(d);
  h.state.focusedPanel = true; h.render();
  assert.equal(h.byId("git").calls.border_color[0], "#ffffff18", "the plain border, never the accent");
  assert.equal(h.byId("git-keys"), undefined, "no key hints at the bottom");
  // Arrow keys and letters do nothing; Esc still hands the keyboard back.
  const before = h.state.overlays.length;
  for (const key of ["down", "up", "enter", "s", "d", "m", "tab"]) h.mod.part.onKey({ key, keystroke: key, modifiers: {} }, h.cx);
  assert.equal(h.state.overlays.length, before, "no menu or dialog opened by a key");
  assert.equal(h.byId(`c-${head}`).calls.bg?.[0] === "#ffffff17", false, "no cursor row");
});
