// The Worktrees view (worktrees.js): listing a repository's worktrees and deleting one, against real repositories.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, existsSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseWorktrees, readWorktrees, spaceFor, removeAction } from "../worktrees.js";
import { commandsFor, dialogFor, doneText } from "../git.js";
import { executeAction } from "../execute.js";
import { base, fresh, repo, git, exec, ctxOf, commit } from "./repos.mjs";

// main plus: feat (merged into main), wip (one commit main lacks, and dirty), a detached one, and one whose folder is gone.
function withWorktrees() {
  const d = repo(); commit(d, "a.txt", "a\n", "A");
  const at = (name) => join(base, fresh(`wt-${name}-`));
  const w = { feat: at("feat"), wip: at("wip"), detached: at("detached"), gone: at("gone") };
  git(d, "worktree", "add", "-q", "-b", "feat", w.feat);
  git(d, "worktree", "add", "-q", "-b", "wip", w.wip); commit(w.wip, "w.txt", "w\n", "W"); writeFileSync(join(w.wip, "dirty.txt"), "x\n");
  git(d, "worktree", "add", "-q", "--detach", w.detached);
  git(d, "worktree", "add", "-q", "-b", "gone", w.gone); rmSync(w.gone, { recursive: true, force: true });
  return { d, w };
}

test("git worktree list --porcelain, main checkout first", () => {
  const text = "worktree /r\nHEAD " + "a".repeat(40) + "\nbranch refs/heads/main\n\nworktree /r-x\nHEAD " + "b".repeat(40)
    + "\ndetached\nlocked moving disks\n\nworktree /r-y\nHEAD " + "c".repeat(40) + "\nbranch refs/heads/feat/one\nprunable gitdir file points to non-existent location\n\n";
  const list = parseWorktrees(text);
  assert.deepEqual(list.map((x) => [x.path, x.branch, x.main, x.detached, x.locked, x.prunable]),
    [["/r", "main", true, false, false, false], ["/r-x", null, false, true, true, false], ["/r-y", "feat/one", false, false, false, true]]);
  assert.equal(list[1].lockReason, "moving disks");
  assert.deepEqual(parseWorktrees(""), []);
});

test("each worktree with its uncommitted changes and whether its branch is merged", async () => {
  const { d, w } = withWorktrees();
  const list = await readWorktrees(d, null, exec);
  const by = Object.fromEntries(list.map((x) => [x.branch ?? (x.detached ? "detached" : x.path), x]));
  assert.equal(list[0].main, true); assert.equal(list[0].branch, "main");
  assert.equal(by.feat.dirty, 0); assert.equal(by.feat.merged, true); assert.equal(by.feat.unmerged, 0);
  assert.equal(by.wip.dirty, 1); assert.equal(by.wip.merged, false); assert.equal(by.wip.unmerged, 1);
  assert.equal(by.detached.detached, true);
  assert.equal(by.gone.prunable, true);
  // Asked from inside a worktree, the list is the same: main first.
  assert.deepEqual((await readWorktrees(w.wip, null, exec)).map((x) => x.path), list.map((x) => x.path));
});

test("the Herdr space showing a worktree: the one whose first terminal is in it", () => {
  const spaces = [{ id: "s1", name: "repo", tabs: [{ id: "t1" }] }, { id: "s2", name: "feat", tabs: [{ id: "t2" }, { id: "t3" }] }];
  const panes = [{ tab: "t1", terminal: "a", cwd: "/r" }, { tab: "t2", terminal: "b", cwd: "/r-feat/src" }, { tab: "t3", terminal: "c", cwd: "/r-feat" }, { tab: "t3", mod: "git", cwd: null }];
  assert.deepEqual(spaceFor("/r-feat", spaces, panes), { id: "s2", name: "feat", terminals: 2 });
  assert.equal(spaceFor("/r-fe", spaces, panes), null, "a folder that only starts the same");
  assert.deepEqual(spaceFor("/r", spaces, panes), { id: "s1", name: "repo", terminals: 1 });
  assert.equal(spaceFor("/elsewhere", spaces, panes), null);
});

test("deleting a clean, merged worktree also deletes its branch by default", async () => {
  const { d, w } = withWorktrees();
  const list = await readWorktrees(d, null, exec), feat = list.find((x) => x.branch === "feat");
  const action = removeAction(feat, list[0], null);
  const spec = dialogFor(action, {});
  assert.equal(spec.checks[0].value, true, "merged: ticked");
  assert.match(spec.checks[0].label, /feat/);
  const r = await executeAction(action, { branch: true }, ctxOf(d), exec);
  assert.equal(r.ok, true, r.message);
  assert.equal(existsSync(w.feat), false);
  assert.equal(git(d, "branch", "--list", "feat"), "");
  assert.equal(doneText(action, { branch: true }), "Deleted worktree feat and its branch");
});

test("a dirty worktree with unmerged work: warned in red, forced, and its branch kept unless ticked", async () => {
  const { d, w } = withWorktrees();
  const list = await readWorktrees(d, null, exec), wip = list.find((x) => x.branch === "wip");
  const action = removeAction(wip, list[0], { id: "s9", name: "wip", terminals: 3 });
  const spec = dialogFor(action, {});
  assert.equal(spec.danger, true);
  assert.equal(spec.checks[0].value, false, "unmerged: not ticked");
  assert.match(spec.detail, /uncommitted/); assert.match(spec.detail, /space wip/); assert.match(spec.detail, /3 terminals/);
  assert.match(spec.checks[0].label, /1 commit/);
  // Run from inside the worktree being deleted: it still works (git runs in the main checkout).
  const r = await executeAction(action, { branch: false }, ctxOf(w.wip), exec);
  assert.equal(r.ok, true, r.message);
  assert.equal(existsSync(w.wip), false);
  assert.equal(git(d, "branch", "--list", "wip"), "wip");
  assert.deepEqual(commandsFor(action, { branch: true }, {}).at(-1), ["branch", "-D", "wip"]);
});

test("worktrees that changed since the dialog opened, or the main checkout, are refused", async () => {
  const { d, w } = withWorktrees();
  const list = await readWorktrees(d, null, exec), feat = list.find((x) => x.branch === "feat");
  const action = removeAction(feat, list[0], null);
  commit(w.feat, "late.txt", "late\n", "late");
  let r = await executeAction(action, { branch: true }, ctxOf(d), exec);
  assert.equal(r.ok, false); assert.equal(r.stale, true); assert.ok(existsSync(w.feat));
  assert.throws(() => commandsFor(removeAction(list[0], list[0], null), {}, {}), /main/);
  assert.throws(() => commandsFor({ ...action, path: "relative/path" }, {}, {}), /Invalid worktree/);
});

test("worktrees whose folders are gone are cleaned up by prune", async () => {
  const { d } = withWorktrees();
  assert.deepEqual(commandsFor({ type: "pruneWorktrees" }, {}, {}), [["worktree", "prune"]]);
  const r = await executeAction({ type: "pruneWorktrees" }, {}, ctxOf(d), exec);
  assert.equal(r.ok, true, r.message);
  assert.ok(!(await readWorktrees(d, null, exec)).some((x) => x.prunable));
});
