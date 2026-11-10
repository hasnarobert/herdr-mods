// What this copy adds to or removes from h4ckm1n-dev's Git (see NOTES.md), against real repositories.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { commandsFor, dialogFor, doneText, READ } from "../git.js";
import { executeAction } from "../execute.js";
import { operationOf, repoOperation } from "../scm.js";
import { env, base, repo, git, tryGit, exec, act, commit, fresh } from "./repos.mjs";

const MOD = join(dirname(fileURLToPath(import.meta.url)), "..");
const sources = () => readdirSync(MOD).filter((f) => f.endsWith(".js")).map((f) => [f, readFileSync(join(MOD, f), "utf8")]);

test("no diff view: hunk actions are gone, and nothing runs a shell", () => {
  for (const type of ["stageHunk", "unstageHunk", "discardHunk"]) {
    assert.throws(() => commandsFor({ type, path: "a", patch: "diff --git a/a b/a\n@@ -1 +1 @@\n" }), /Unknown Git action/);
    assert.equal(dialogFor({ type, path: "a", patch: "" }, {}), null);
  }
  for (const [file, text] of sources()) {
    assert.doesNotMatch(text, /exec\("sh"/, `${file} runs sh`);
    assert.doesNotMatch(text, /hunks\.js/, `${file} still imports hunks.js`);
  }
});

const isDir = (d) => async (p) => (await exec("test", ["-d", p], { cwd: d })).code === 0;
const opOf = (d) => operationOf((args) => exec("git", args, { cwd: d }), isDir(d));

// A repository where picking `pick` onto main conflicts on f.txt.
function conflicting() {
  const d = repo();
  commit(d, "f.txt", "base\n");
  git(d, "checkout", "-qb", "side"); const pick = commit(d, "f.txt", "side\n", "side edit");
  git(d, "checkout", "-q", "main"); commit(d, "f.txt", "main\n", "main edit");
  return { d, pick };
}

test("a cherry-pick that stops on a conflict shows as one, with Continue, Skip and Abort", async () => {
  const { d, pick } = conflicting();
  assert.equal(tryGit(d, "cherry-pick", pick).status !== 0, true);
  assert.equal(await opOf(d), "cherry-pick");
  assert.equal(repoOperation(git(d, "rev-parse", "--absolute-git-dir"), existsSync), "cherry-pick");
  assert.match(dialogFor({ type: "abortOperation", op: "cherry-pick" }, { current: "main" }).title, /Abort cherry-pick/);
  // Resolve, stage, continue: the picked commit lands with its own message, no editor.
  writeFileSync(join(d, "f.txt"), "resolved\n"); git(d, "add", "f.txt");
  const r = await act(d, { type: "continueOperation", op: "cherry-pick" });
  assert.equal(r.ok, true, r.message);
  assert.equal(git(d, "log", "-1", "--format=%s"), "side edit");
  assert.equal(await opOf(d), null);
  assert.equal(doneText({ type: "continueOperation", op: "cherry-pick" }), "Cherry-pick continued");
});

test("a cherry-pick can be skipped or aborted", async () => {
  const { d, pick } = conflicting();
  const before = git(d, "rev-parse", "HEAD");
  tryGit(d, "cherry-pick", pick);
  assert.equal((await act(d, { type: "skipOperation", op: "cherry-pick" })).ok, true);
  assert.equal(await opOf(d), null); assert.equal(git(d, "rev-parse", "HEAD"), before);
  tryGit(d, "cherry-pick", pick);
  assert.equal((await act(d, { type: "abortOperation", op: "cherry-pick" })).ok, true);
  assert.equal(await opOf(d), null); assert.equal(git(d, "status", "--porcelain"), "");
  assert.equal(doneText({ type: "abortOperation", op: "cherry-pick" }), "Cherry-pick aborted");
  assert.equal(doneText({ type: "skipOperation", op: "cherry-pick" }), "Skipped the commit");
});

test("a revert that stops on a conflict shows as one and continues without an editor", async () => {
  const d = repo();
  commit(d, "f.txt", "one\n"); const target = commit(d, "f.txt", "two\n", "two"); commit(d, "f.txt", "three\n", "three");
  assert.equal(tryGit(d, "revert", "--no-edit", target).status !== 0, true);
  assert.equal(await opOf(d), "revert");
  writeFileSync(join(d, "f.txt"), "one\nthree\n"); git(d, "add", "f.txt");
  const r = await act(d, { type: "continueOperation", op: "revert" });
  assert.equal(r.ok, true, r.message);
  assert.match(git(d, "log", "-1", "--format=%s"), /^Revert "two"/);
  tryGit(d, "revert", "--no-edit", target);
  assert.equal((await act(d, { type: "abortOperation", op: "revert" })).ok, true);
  assert.equal(await opOf(d), null);
});

test("a rebase stopped on a conflict can be skipped; merges can't be skipped", async () => {
  const { d } = conflicting();
  git(d, "checkout", "-q", "side");
  assert.equal(tryGit(d, "rebase", "main").status !== 0, true);
  assert.equal(await opOf(d), "rebase");
  assert.equal((await act(d, { type: "skipOperation", op: "rebase" }, {}, { current: null })).ok, true);
  assert.equal(await opOf(d), null);
  assert.throws(() => commandsFor({ type: "skipOperation", op: "merge" }), /Invalid operation/);
  assert.throws(() => commandsFor({ type: "continueOperation", op: "bisect" }), /Invalid operation/);
});

// A clone of a bare stand-in remote, on main with its upstream set.
function withRemote() {
  const bare = join(base, fresh("remote") + ".git"); execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare], { env });
  const d = repo(); git(d, "remote", "add", "origin", bare);
  commit(d, "f.txt", "one\n"); git(d, "push", "-q", "-u", "origin", "main");
  return { d, bare };
}

test("force push is --force-with-lease plus --force-if-includes, to the upstream only", async () => {
  const { d, bare } = withRemote();
  commit(d, "f.txt", "two\n", "two"); git(d, "push", "-q");
  git(d, "commit", "-q", "--amend", "-m", "two, reworded");
  const extra = { upstream: "origin/main", remotes: ["origin"] };
  assert.notEqual(tryGit(d, "push").status, 0, "a plain push is refused");
  const action = { type: "forcePush", remote: "origin", branch: "main" };
  assert.deepEqual(commandsFor(action, {}, extra), [["push", "--force-with-lease", "--force-if-includes", "origin", "HEAD:refs/heads/main"]]);
  assert.equal(dialogFor(action, { current: "main", ...extra }).danger, true);
  const r = await act(d, action, {}, extra);
  assert.equal(r.ok, true, r.message);
  assert.equal(git(bare, "log", "-1", "--format=%s", "main"), "two, reworded");
  assert.throws(() => commandsFor({ ...action, remote: "elsewhere" }, {}, extra), /Invalid remote/);
  assert.throws(() => commandsFor({ ...action, branch: "-x" }, {}, extra), /Invalid ref name/);
});

test("force push refuses to overwrite commits someone else pushed, even after a fetch", async () => {
  const { d, bare } = withRemote();
  const other = join(base, fresh("other")); execFileSync("git", ["clone", "-q", bare, other], { env });
  commit(other, "g.txt", "theirs\n", "theirs"); git(other, "push", "-q");
  git(d, "commit", "-q", "--amend", "-m", "mine"); git(d, "fetch", "-q");
  const r = await act(d, { type: "forcePush", remote: "origin", branch: "main" }, {}, { upstream: "origin/main", remotes: ["origin"] });
  assert.equal(r.ok, false);
  assert.equal(git(bare, "log", "-1", "--format=%s", "main"), "theirs");
});

test("amend puts what's staged into the last commit, with the message given", async () => {
  const d = repo(); commit(d, "a.txt", "a\n", "first"); commit(d, "b.txt", "b\n", "second\n\nbody line");
  writeFileSync(join(d, "c.txt"), "c\n"); git(d, "add", "c.txt");
  const action = { type: "amend", message: "second\n\nbody line", pushed: false, staged: true };
  const spec = dialogFor(action, { current: "main" });
  assert.equal(spec.inputs[0].value, "second\n\nbody line"); assert.equal(spec.inputs[0].multiline, true);
  assert.equal(spec.checks[0].value, false, "staged changes go in; the rest only when ticked");
  const r = await act(d, action, { message: "second, amended\n\nnew body", all: false });
  assert.equal(r.ok, true, r.message);
  assert.equal(git(d, "rev-list", "--count", "HEAD"), "2");
  assert.equal(git(d, "log", "-1", "--format=%B"), "second, amended\n\nnew body");
  assert.equal(git(d, "show", "--name-only", "--format=", "HEAD").split("\n").sort().join(","), "b.txt,c.txt");
  assert.match(dialogFor({ ...action, pushed: true }, { current: "main" }).detail, /already pushed/);
  assert.throws(() => commandsFor(action, { message: "  " }), /Empty commit message/);
  assert.equal(doneText(action), "Amended the last commit");
});

test("stash staged changes leaves the unstaged ones where they are", async () => {
  const d = repo(); commit(d, "a.txt", "a\n"); commit(d, "b.txt", "b\n");
  writeFileSync(join(d, "a.txt"), "a2\n"); git(d, "add", "a.txt"); writeFileSync(join(d, "b.txt"), "b2\n");
  const r = await act(d, { type: "stashStaged" }, { message: "just a" });
  assert.equal(r.ok, true, r.message);
  assert.equal(git(d, "status", "--porcelain"), "M b.txt");
  assert.match(git(d, "stash", "list"), /just a/);
  assert.equal(doneText({ type: "stashStaged" }), "Stashed the staged changes");
});

test("Continue never opens an editor, even with GIT_EDITOR set (the test env sets it to `false`)", async () => {
  const { d } = conflicting();
  git(d, "checkout", "-q", "side");
  tryGit(d, "rebase", "main");
  writeFileSync(join(d, "f.txt"), "both\n"); git(d, "add", "f.txt");
  const r = await act(d, { type: "continueOperation", op: "rebase" });
  assert.equal(r.ok, true, r.message);
  assert.equal(await opOf(d), null);
  assert.equal(git(d, "log", "-1", "--format=%s"), "side edit");
});

test("ui.js is the Review panel's, apart from the folder its icons come from", () => {
  const ours = readFileSync(join(MOD, "ui.js"), "utf8");
  const theirs = readFileSync(join(MOD, "..", "annotator", "ui.js"), "utf8");
  assert.equal(ours.replace("mods/git/icons/", "mods/annotator/"), theirs);
  for (const name of ["refresh", "spinner", "chevron-down"]) assert.ok(existsSync(join(MOD, "icons", `${name}.svg`)), name);
});

test("every icon the code names exists", () => {
  const names = new Set();
  for (const [, text] of sources()) {
    for (const m of text.matchAll(/(?:icon|item)\(\s*"([a-z0-9-]+)"/g)) names.add(m[1]);
    for (const m of text.matchAll(/item\("[^"]*",\s*"([a-z0-9-]+)"/g)) names.add(m[1]);
  }
  for (const name of names) assert.ok(existsSync(join(MOD, "icons", `${name}.svg`)), `icons/${name}.svg`);
});

test("a changed file's right-click menu: its own actions, then Open in Review and Copy path", async () => {
  const { fileMenu } = await import("../cursor.js");
  const labels = (items) => items.map((i) => (i.separator ? "—" : i.label));
  assert.deepEqual(labels(fileMenu({ path: "a.js", status: "M" }, "staged")), ["Unstage", "—", "Open in Review", "Copy path"]);
  assert.deepEqual(labels(fileMenu({ path: "b.js", status: "M" }, "changes")), ["Stage", "Discard changes…", "—", "Open in Review", "Copy path"]);
  assert.deepEqual(labels(fileMenu({ path: "n.txt", status: "U", untracked: true }, "changes")), ["Stage", "Delete…", "—", "Open in Review", "Copy path"]);
  assert.deepEqual(labels(fileMenu({ path: "c.js", status: "!" }, "changes")), ["Mark as resolved…", "—", "Open in Review", "Copy path"]);
  const items = fileMenu({ path: "b.js", status: "M" }, "changes");
  assert.deepEqual(items[0].action, { type: "stage", paths: ["b.js"] });
  assert.deepEqual(items[1].action, { type: "discard", tracked: ["b.js"], untracked: [] });
  assert.deepEqual(items.at(-1).action, { type: "copy", text: "b.js" });
  assert.deepEqual(items.at(-2).action, { type: "openReview" });
});

test("an upstream's remote and branch, for force push; the diverged dialog offers it", async () => {
  const { upstreamParts } = await import("../git.js");
  assert.deepEqual(upstreamParts("origin/feat/x", ["origin"]), { remote: "origin", branch: "feat/x" });
  assert.deepEqual(upstreamParts("my/fork/main", ["my", "my/fork"]), { remote: "my/fork", branch: "main" });
  assert.equal(upstreamParts("nowhere/main", ["origin"]), null);
  assert.equal(upstreamParts(null, ["origin"]), null);
  const spec = dialogFor({ type: "pullRebase", upstream: "origin/main", force: { remote: "origin", branch: "main" } }, { current: "main" });
  assert.deepEqual(spec.buttons.map((b) => b.label), ["Pull with rebase", "Pull with merge", "Force push", "Cancel"]);
  assert.deepEqual(spec.buttons[2].action, { type: "forcePush", remote: "origin", branch: "main" });
  assert.deepEqual(dialogFor({ type: "pullRebase", upstream: "origin/main" }, { current: "main" }).buttons.map((b) => b.label), ["Pull with rebase", "Pull with merge", "Cancel"]);
});

test("Push sends the current branch to its upstream; the diverged pull dialog only pulls", async () => {
  const { d, bare } = withRemote();
  commit(d, "g.txt", "g\n", "local");
  const extra = { upstream: "origin/main", remotes: ["origin"] };
  const action = { type: "pushUpstream", remote: "origin", branch: "main" };
  assert.deepEqual(commandsFor(action, {}, extra), [["push", "origin", "HEAD:refs/heads/main"]]);
  assert.equal(dialogFor(action, { current: "main", ...extra }), null, "a press pushes at once");
  const r = await act(d, action, {}, extra);
  assert.equal(r.ok, true, r.message);
  assert.equal(git(bare, "log", "-1", "--format=%s", "main"), "local");
  assert.equal(doneText(action), "Pushed to origin/main");
  assert.throws(() => commandsFor({ ...action, remote: "nope" }, {}, extra), /Invalid remote/);
  assert.deepEqual(commandsFor({ type: "pullRebase", upstream: "origin/main" }), [["pull", "--rebase"]]);
  assert.deepEqual(commandsFor({ type: "pullMerge", upstream: "origin/main" }), [["pull", "--no-rebase", "--no-edit"]]);
  assert.equal(doneText({ type: "pullRebase" }), "Pulled with rebase");
});
