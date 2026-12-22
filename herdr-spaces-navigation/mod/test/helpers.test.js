// Tests for helpers/git-state.sh and helpers/agent-state.sh, run for real against throwaway
// repositories and a made-up Claude profile in a temp folder (no global git config).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseGitState } from "../cards/git.js";
import { parseAgentState } from "../cards/agent.js";

const here = dirname(fileURLToPath(import.meta.url));
const GIT_STATE = join(here, "..", "helpers", "git-state.sh");
const AGENT_STATE = join(here, "..", "helpers", "agent-state.sh");
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_EDITOR: "true" };
let root;
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const tryGit = (cwd, ...args) => spawnSync("git", args, { cwd, env, encoding: "utf8" });
const state = (cwd) => parseGitState(execFileSync("sh", [GIT_STATE, cwd], { env, encoding: "utf8" }));

before(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "cards-helpers-")));
  // A "GitHub" remote (a bare repo) with develop as its default branch, and a clone of it.
  git(root, "init", "-q", "--bare", "-b", "develop", "origin.git");
  git(root, "clone", "-q", join(root, "origin.git"), "work");
  const w = join(root, "work");
  git(w, "checkout", "-q", "-b", "develop");
  writeFileSync(join(w, "a.txt"), "one\n");
  git(w, "add", "a.txt");
  git(w, "commit", "-q", "-m", "first");
  git(w, "push", "-q", "-u", "origin", "develop");
  git(w, "remote", "set-head", "origin", "develop");
  git(w, "remote", "set-url", "origin", "git@github.com:acme/orchard.git");
  git(w, "config", "remote.origin.pushurl", join(root, "origin.git"));
});
after(() => rmSync(root, { recursive: true, force: true }));

test("git-state: a clean branch in sync, its GitHub repo and default branch", () => {
  const g = state(join(root, "work"));
  assert.equal(g.branch, "develop");
  assert.equal(g.upstream, "origin/develop");
  assert.equal(g.ahead, 0);
  assert.equal(g.files, 0);
  assert.equal(g.repo, "acme/orchard");
  assert.equal(g.defaultBranch, "develop");
  assert.equal(g.linked, false);
  assert.equal(g.op, null);
  assert.equal(g.merged, false);
});

test("git-state: ahead with uncommitted files; never pushed", () => {
  const w = join(root, "work");
  git(w, "checkout", "-q", "-b", "orc-1");
  writeFileSync(join(w, "b.txt"), "b\n");
  git(w, "add", "b.txt");
  git(w, "commit", "-q", "-m", "b");
  let g = state(w);
  assert.equal(g.upstream, null);
  git(w, "push", "-q", "-u", "origin", "orc-1");
  writeFileSync(join(w, "c.txt"), "c\n");
  git(w, "commit", "-q", "--allow-empty", "-m", "empty");
  writeFileSync(join(w, "a.txt"), "changed\n");
  g = state(w);
  assert.equal(g.ahead, 1);
  assert.equal(g.files, 2); // a.txt changed, c.txt untracked
  git(w, "checkout", "-q", "--", "a.txt");
  rmSync(join(w, "c.txt"));
  git(w, "checkout", "-q", "develop");
});

test("git-state: a worktree is linked", () => {
  const w = join(root, "work");
  git(w, "worktree", "add", "-q", "-b", "orc-120", join(root, "wt"));
  const g = state(join(root, "wt"));
  assert.equal(g.branch, "orc-120");
  assert.equal(g.linked, true);
  assert.equal(g.repo, "acme/orchard");
});

test("git-state: a merge stopped on conflicts", () => {
  const w = join(root, "work");
  git(w, "checkout", "-q", "-b", "side");
  writeFileSync(join(w, "a.txt"), "side\n");
  git(w, "commit", "-q", "-am", "side");
  git(w, "checkout", "-q", "develop");
  git(w, "checkout", "-q", "-b", "mine");
  writeFileSync(join(w, "a.txt"), "mine\n");
  git(w, "commit", "-q", "-am", "mine");
  assert.notEqual(tryGit(w, "merge", "side").status, 0);
  const g = state(w);
  assert.deepEqual(g.op, { kind: "merge", branch: null });
  assert.equal(g.conflicts, 1);
  git(w, "merge", "--abort");
});

test("git-state: a rebase stopped names the branch being rebased", () => {
  const w = join(root, "work");
  git(w, "checkout", "-q", "mine");
  assert.notEqual(tryGit(w, "rebase", "side").status, 0);
  const g = state(w);
  assert.equal(g.detached, true);
  assert.deepEqual(g.op, { kind: "rebase", branch: "mine" });
  git(w, "rebase", "--abort");
  git(w, "checkout", "-q", "develop");
});

test("git-state: an upstream gone after its branch was merged into the default branch", () => {
  const w = join(root, "work");
  git(w, "checkout", "-q", "-b", "orc-104");
  writeFileSync(join(w, "d.txt"), "d\n");
  git(w, "add", "d.txt");
  git(w, "commit", "-q", "-m", "d");
  git(w, "push", "-q", "-u", "origin", "orc-104");
  git(w, "checkout", "-q", "develop");
  git(w, "merge", "-q", "--no-ff", "-m", "merge orc-104", "orc-104");
  git(w, "push", "-q", "origin", "develop");
  git(w, "push", "-q", "origin", "--delete", "orc-104");
  git(w, "fetch", "-q", "--prune", join(root, "origin.git"), "+refs/heads/*:refs/remotes/origin/*");
  git(w, "checkout", "-q", "orc-104");
  const g = state(w);
  assert.equal(g.gone, true);
  assert.equal(g.merged, true);
  git(w, "checkout", "-q", "develop");
});

test("git-state: not a repository prints nothing parsable", () => {
  mkdirSync(join(root, "plain"));
  const r = spawnSync("sh", [GIT_STATE, join(root, "plain")], { env, encoding: "utf8" });
  assert.equal(parseGitState(r.stdout), null);
});

test("agent-state: the session of a pid, its task files and its subagents, in the profile that has it", () => {
  const empty = join(root, "profile-a"), p = join(root, "profile-b"), id = "7c233308-c485-4212-91e4-f83396a2abf3";
  mkdirSync(join(empty, "sessions"), { recursive: true });
  mkdirSync(join(p, "sessions"), { recursive: true });
  writeFileSync(join(p, "sessions", "4242.json"), JSON.stringify({ pid: 4242, sessionId: id, cwd: "/home/r/repos/orchard" }));
  const proj = join(p, "projects", "-home-r-repos-orchard");
  mkdirSync(join(proj, id, "subagents"), { recursive: true });
  writeFileSync(join(proj, `${id}.jsonl`), "{}\n");
  writeFileSync(join(proj, id, "subagents", "agent-a1.jsonl"), "{}\n");
  writeFileSync(join(proj, id, "subagents", "agent-a1.meta.json"), JSON.stringify({ agentType: "Explore", description: "finding imports" }, null, 2));
  mkdirSync(join(p, "tasks", id), { recursive: true });
  writeFileSync(join(p, "tasks", id, "1.json"), JSON.stringify({ id: "1", subject: "Write the parser", activeForm: "Writing", status: "in_progress" }, null, 2));
  writeFileSync(join(p, "tasks", id, ".highwatermark"), "1");
  const out = execFileSync("sh", [AGENT_STATE, "4242", empty, p], { encoding: "utf8" });
  const s = parseAgentState(out, Date.now());
  assert.equal(s.sessionId, id);
  assert.equal(s.profile, p);
  assert.equal(s.cwd, "/home/r/repos/orchard");
  assert.equal(s.transcript, join(proj, `${id}.jsonl`));
  assert.deepEqual(s.tasks.map((t) => t.subject), ["Write the parser"]);
  assert.deepEqual(s.subs.map((x) => [x.id, x.name, x.status]), [["a1", "Explore", "working"]]);
});

test("agent-state: the record's own session, not an earlier one it lists (formerNames)", () => {
  // As Claude writes it once a terminal's session has changed: the old session is kept, nested.
  const p = join(root, "profile-c"), id = "caf50bee-0000-4000-8000-000000000001", old = "397c890f-0000-4000-8000-000000000002";
  mkdirSync(join(p, "sessions"), { recursive: true });
  writeFileSync(join(p, "sessions", "4343.json"), JSON.stringify({
    pid: 4343, sessionId: id, cwd: "/home/r/repos/orchard", name: "Fix {it} [now]", status: "busy",
    formerNames: [{ name: "An \"older\" one", until: 1, sessionId: old, cwd: "/home/r/old" }],
  }));
  const s = parseAgentState(execFileSync("sh", [AGENT_STATE, "4343", p], { encoding: "utf8" }), Date.now());
  assert.equal(s.sessionId, id);
  assert.equal(s.cwd, "/home/r/repos/orchard");
});

test("agent-state: no session for that pid, or a bad pid, exits 1", () => {
  assert.equal(spawnSync("sh", [AGENT_STATE, "999999", join(root, "profile-a")]).status, 1);
  assert.equal(spawnSync("sh", [AGENT_STATE, "12;rm", join(root, "profile-a")]).status, 1);
});
