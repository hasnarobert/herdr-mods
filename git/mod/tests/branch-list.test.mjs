// The Branches view's rows (git.js BRANCH_LIST, parseBranchList), against a real repository.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { BRANCH_LIST, parseBranchList } from "../git.js";
import { base, fresh, env, repo, git, commit } from "./repos.mjs";

test("local branches newest first with the current one on top, then remote-only branches", () => {
  const bare = join(base, fresh("remote") + ".git"); execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare], { env });
  const d = repo(); git(d, "remote", "add", "origin", bare);
  commit(d, "a.txt", "a\n", "A"); git(d, "push", "-q", "-u", "origin", "main");
  git(d, "checkout", "-qb", "ahead"); git(d, "push", "-q", "-u", "origin", "ahead"); commit(d, "b.txt", "b\n", "B on ahead");
  git(d, "checkout", "-qb", "gone"); git(d, "push", "-q", "-u", "origin", "gone"); git(d, "push", "-q", "origin", "--delete", "gone");
  git(d, "checkout", "-qb", "remote-only"); git(d, "push", "-q", "origin", "remote-only"); git(d, "checkout", "-q", "main"); git(d, "branch", "-qD", "remote-only");
  git(d, "checkout", "-qb", "plain", "main"); git(d, "checkout", "-q", "main");
  git(d, "fetch", "-q", "--prune");
  const rows = parseBranchList(git(d, ...BRANCH_LIST), ["origin"], "main");
  assert.deepEqual(rows.map((r) => r.name).sort(), ["ahead", "gone", "main", "origin/remote-only", "plain"]);
  assert.equal(rows[1].name, "ahead", "then the newest commit first");
  assert.equal(rows[0].name, "main"); assert.equal(rows[0].current, true);
  const by = Object.fromEntries(rows.map((r) => [r.name, r]));
  assert.deepEqual([by.ahead.upstream, by.ahead.ahead, by.ahead.behind, by.ahead.gone], ["origin/ahead", 1, 0, false]);
  assert.equal(by.ahead.subject, "B on ahead");
  assert.equal(by.gone.gone, true);
  assert.equal(by.plain.upstream, null);
  assert.deepEqual([by["origin/remote-only"].remote, by["origin/remote-only"].branch], ["origin", "remote-only"]);
  assert.equal(rows.at(-1).name, "origin/remote-only", "remote-only branches come last");
  assert.ok(!rows.some((r) => r.name === "origin/main" || r.name === "origin/HEAD"), "remotes with a local twin are left out");
  assert.ok(rows.every((r) => Number.isInteger(r.time) && r.time > 0));
});

test("ahead/behind text from %(upstream:track)", () => {
  const line = (track) => `refs/heads/x\0origin/x\0${track}\0${1700000000}\0s`;
  const one = (track) => parseBranchList(line(track), ["origin"], null)[0];
  assert.deepEqual([one("[ahead 2, behind 3]").ahead, one("[ahead 2, behind 3]").behind], [2, 3]);
  assert.deepEqual([one("[behind 4]").ahead, one("[behind 4]").behind], [0, 4]);
  assert.equal(one("[gone]").gone, true);
  assert.equal(one("").ahead, 0);
});
