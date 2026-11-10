// Rewriting commits on the current branch (rewrite.js), against real repositories.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { rewriteOptions, todoFor, prepareAction } from "../rewrite.js";
import { dialogFor, doneText, menuFor } from "../git.js";
import { operationOf } from "../scm.js";
import { repo, git, exec, act, commit, ctxOf } from "./repos.mjs";

const c = (hash, ...parents) => ({ hash, parents });
// Newest first, as the graph holds them: D → C → B → A (root); M merges X into B's line.
const linear = [c("d", "c"), c("c", "b"), c("b", "a"), c("a")];

test("which rewrites a commit offers: only on the straight line below HEAD", () => {
  assert.deepEqual(rewriteOptions(linear, "d", "d"), { reword: true, drop: true, moveUp: false, moveDown: true, squash: true, fixup: true });
  assert.deepEqual(rewriteOptions(linear, "d", "c"), { reword: true, drop: true, moveUp: true, moveDown: true, squash: true, fixup: true });
  // B's parent is the root: there is no base under it to replay from.
  assert.deepEqual(rewriteOptions(linear, "d", "b"), { reword: true, drop: true, moveUp: true, moveDown: false, squash: false, fixup: false });
  assert.equal(rewriteOptions(linear, "d", "a"), null, "the root commit");
  const merged = [c("e", "m"), c("m", "d", "x"), c("x", "b"), ...linear];
  assert.ok(rewriteOptions(merged, "e", "e"));
  assert.equal(rewriteOptions(merged, "e", "m"), null, "a merge commit");
  assert.equal(rewriteOptions(merged, "e", "d"), null, "below a merge");
  assert.equal(rewriteOptions(linear, "d", "zzz"), null, "not on this branch");
  assert.equal(rewriteOptions(linear, null, "d"), null, "no HEAD");
  // A parent past the loaded page: nothing that needs the commit under it.
  assert.deepEqual(rewriteOptions([c("d", "c"), c("c", "b")], "d", "c"), { reword: true, drop: true, moveUp: true, moveDown: false, squash: false, fixup: false });
});

test("the todo list: one verb changed, or two lines swapped", () => {
  const list = ["b", "c", "d"]; // oldest first, as git lists it
  assert.deepEqual(todoFor("reword", list, "c"), ["pick b", "reword c", "pick d"]);
  assert.deepEqual(todoFor("drop", list, "c"), ["pick b", "drop c", "pick d"]);
  assert.deepEqual(todoFor("squash", list, "c"), ["pick b", "squash c", "pick d"]);
  assert.deepEqual(todoFor("fixup", list, "c"), ["pick b", "fixup c", "pick d"]);
  assert.deepEqual(todoFor("moveUp", list, "c"), ["pick b", "pick d", "pick c"]);
  assert.deepEqual(todoFor("moveDown", list, "c"), ["pick c", "pick b", "pick d"]);
  assert.throws(() => todoFor("moveUp", list, "d"), /can't move/);
  assert.throws(() => todoFor("squash", list, "b"), /no commit before/);
  assert.throws(() => todoFor("exec", list, "c"), /Unknown/);
});

// A–B–C–D on main, each adding its own file, so reordering never conflicts.
function abcd() {
  const d = repo(), h = {};
  for (const x of ["a", "b", "c", "d"]) h[x] = commit(d, `${x}.txt`, `${x}\n`, x.toUpperCase());
  return { d, h };
}
const subjects = (d) => git(d, "log", "--format=%s").split("\n");
const run = async (d, op, hash, values = {}) => {
  const ctx = ctxOf(d);
  const action = await prepareAction({ type: "rewrite", op, hash, short: hash.slice(0, 8) }, ctx, exec);
  return act(d, action, values);
};

test("reword sets a commit's whole message, # lines and all, with no editor opening", async () => {
  const { d, h } = abcd();
  const prepared = await prepareAction({ type: "rewrite", op: "reword", hash: h.c, short: "c" }, ctxOf(d), exec);
  assert.equal(prepared.message, "C", "the dialog starts from the commit's message");
  assert.equal(dialogFor(prepared, { current: "main" }).inputs[0].multiline, true);
  const r = await run(d, "reword", h.c, { message: "C, reworded\n\n#42 stays\nbody" });
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(subjects(d), ["D", "C, reworded", "B", "A"]);
  assert.equal(git(d, "log", "-1", "--format=%B", "HEAD~1"), "C, reworded\n\n#42 stays\nbody");
  assert.equal(doneText(prepared), "Reworded c");
});

test("squash keeps both messages; fixup keeps the earlier one", async () => {
  let { d, h } = abcd();
  assert.equal((await run(d, "squash", h.c)).ok, true);
  assert.deepEqual(subjects(d), ["D", "B", "A"]);
  assert.equal(git(d, "log", "-1", "--format=%B", "HEAD~1"), "B\n\nC");
  assert.equal(git(d, "show", "--name-only", "--format=", "HEAD~1").split("\n").sort().join(","), "b.txt,c.txt");
  ({ d, h } = abcd());
  assert.equal((await run(d, "fixup", h.c)).ok, true);
  assert.deepEqual(subjects(d), ["D", "B", "A"]);
  assert.equal(git(d, "log", "-1", "--format=%B", "HEAD~1"), "B");
});

test("drop removes a commit; moves swap it with its neighbour", async () => {
  let { d, h } = abcd();
  assert.equal((await run(d, "drop", h.b)).ok, true);
  assert.deepEqual(subjects(d), ["D", "C", "A"]);
  assert.equal(existsSync(join(d, "b.txt")), false);
  ({ d, h } = abcd());
  assert.equal((await run(d, "moveUp", h.b)).ok, true);
  assert.deepEqual(subjects(d), ["D", "B", "C", "A"]);
  assert.equal((await run(d, "moveDown", git(d, "rev-parse", "HEAD"))).ok, true);
  assert.deepEqual(subjects(d), ["B", "D", "C", "A"]);
});

test("uncommitted changes come through a rewrite", async () => {
  const { d, h } = abcd();
  writeFileSync(join(d, "a.txt"), "edited\n"); writeFileSync(join(d, "new.txt"), "n\n"); git(d, "add", "new.txt");
  assert.equal((await run(d, "drop", h.c)).ok, true);
  assert.equal(readFileSync(join(d, "a.txt"), "utf8"), "edited\n");
  assert.ok(existsSync(join(d, "new.txt")));
});

test("a rewrite refuses a merge in the way, a moved HEAD, and a commit off the branch", async () => {
  const { d, h } = abcd();
  git(d, "checkout", "-qb", "side", h.b); const x = commit(d, "x.txt", "x\n", "X");
  git(d, "checkout", "-q", "main"); git(d, "merge", "-q", "--no-edit", "--no-ff", "side");
  const top = commit(d, "e.txt", "e\n", "E");
  const ctx = ctxOf(d);
  let r = await act(d, await prepareAction({ type: "rewrite", op: "drop", hash: h.c, short: "c" }, ctx, exec));
  assert.equal(r.ok, false); assert.match(r.message, /merge/);
  r = await act(d, await prepareAction({ type: "rewrite", op: "drop", hash: x, short: "x" }, ctx, exec));
  assert.equal(r.ok, false);
  // A dialog opened before HEAD moved acts on nothing.
  const stale = await prepareAction({ type: "rewrite", op: "drop", hash: top, short: "e" }, ctx, exec);
  commit(d, "f.txt", "f\n", "F");
  const { executeAction } = await import("../execute.js");
  r = await executeAction(stale, {}, ctx, exec);
  assert.equal(r.ok, false); assert.equal(r.stale, true);
  assert.deepEqual(subjects(d).slice(0, 2), ["F", "E"]);
});

test("a rewrite that conflicts stops as a rebase that Abort undoes", async () => {
  const d = repo();
  commit(d, "f.txt", "1\n", "one"); commit(d, "f.txt", "1\n2\n", "two"); const three = commit(d, "f.txt", "1\n2\n3\n", "three");
  const before = git(d, "rev-parse", "HEAD");
  const r = await run(d, "moveDown", three);
  assert.equal(r.ok, false);
  assert.equal(r.conflict, true);
  const isDir = async (p) => (await exec("test", ["-d", p], { cwd: d })).code === 0;
  assert.equal(await operationOf((a) => exec("git", a, { cwd: d }), isDir), "rebase");
  assert.equal((await act(d, { type: "abortOperation", op: "rebase" })).ok, true);
  assert.equal(git(d, "rev-parse", "HEAD"), before);
});

test("pushed commits are flagged, so the dialog can say a force push follows", async () => {
  const { d, h } = abcd();
  let p = await prepareAction({ type: "rewrite", op: "drop", hash: h.c, short: "c" }, ctxOf(d), exec);
  assert.equal(p.pushed, false);
  const bare = join(d, "..", `${d.split("/").pop()}-remote.git`);
  git(d, "init", "-q", "--bare", bare); git(d, "remote", "add", "origin", bare); git(d, "push", "-q", "origin", "main");
  p = await prepareAction({ type: "rewrite", op: "drop", hash: h.c, short: "c" }, ctxOf(d), exec);
  assert.equal(p.pushed, true);
  assert.match(dialogFor(p, { current: "main" }).detail, /Force push/);
  const amend = await prepareAction({ type: "amend" }, ctxOf(d), exec);
  assert.equal(amend.pushed, true); assert.equal(amend.message, "D");
});

test("the commit menu lists the rewrites the graph says this commit allows", () => {
  const ctx = { current: "main", head: "d".repeat(40), branches: ["main"], remotes: [] };
  const commitOf = { hash: "c".repeat(40), parents: ["b".repeat(40)], subject: "C" };
  const labels = (rewrite) => menuFor({ kind: "commit", commit: commitOf, rewrite }, ctx).filter((i) => !i.separator).map((i) => i.label);
  const all = labels({ reword: true, drop: true, moveUp: true, moveDown: true, squash: true, fixup: true });
  for (const l of ["Reword…", "Move up", "Move down", "Squash into parent…", "Fixup into parent…", "Drop…"]) assert.ok(all.includes(l), l);
  const none = labels(null);
  assert.ok(!none.some((l) => /Reword|Squash|Fixup|Drop|Move/.test(l)));
  assert.ok(!labels({ reword: true, drop: true, moveUp: false, moveDown: false, squash: false, fixup: false }).includes("Move up"));
});
