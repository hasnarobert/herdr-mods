// The Claude Code hook (bridge.mjs) run the way Claude Code runs it: `node bridge.mjs`, the hook's
// JSON on stdin, HOME pointing at a throwaway folder. No bun.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BRIDGE = new URL("../bridge.mjs", import.meta.url).pathname;

function home(t) {
  const dir = mkdtempSync(join(tmpdir(), "filetree-bridge-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function hook(dir, input) {
  const raw = typeof input === "string" ? input : JSON.stringify({ session_id: "s1", tool_use_id: "u1", ...input });
  return spawnSync(process.execPath, [BRIDGE], { input: raw, encoding: "utf8", env: { ...process.env, HOME: dir }, timeout: 10000 });
}
const file = dir => join(dir, ".local/state/herdr-filetree/activity.jsonl");
const events = dir => existsSync(file(dir)) ? readFileSync(file(dir), "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];

test("runs on Node: a Read is recorded with its absolute path", t => {
  const dir = home(t);
  const r = hook(dir, { hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: "src/a.js" }, tool_response: {}, cwd: "/repo" });
  assert.equal(r.status, 0, r.stderr);
  const [e, ...rest] = events(dir);
  assert.deepEqual(rest, []);
  assert.equal(e.kind, "read");
  assert.deepEqual(e.paths, ["/repo/src/a.js"]);
  assert.deepEqual([e.cwd, e.session, e.id], ["/repo", "s1", "u1"]);
  assert.equal(typeof e.at, "number");
});

test("an edit is a write only when it succeeded", t => {
  const dir = home(t);
  hook(dir, { hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "/repo/b.js" }, tool_response: {}, cwd: "/repo" });
  hook(dir, { hook_event_name: "PostToolUseFailure", tool_name: "Edit", tool_input: { file_path: "/repo/c.js" }, tool_response: {}, cwd: "/repo" });
  assert.deepEqual(events(dir).map(e => [e.kind, e.paths]), [["write", ["/repo/b.js"]]]);
});

test("Grep's hit files are reads; @path in a prompt is a mention", t => {
  const dir = home(t);
  hook(dir, { hook_event_name: "PostToolUse", tool_name: "Grep", tool_input: { pattern: "x" }, tool_response: { filenames: ["a.js", "/abs/b.js"] }, cwd: "/repo" });
  hook(dir, { hook_event_name: "UserPromptSubmit", prompt: "look at @src/main.js, please", cwd: "/repo" });
  assert.deepEqual(events(dir).map(e => [e.kind, e.paths]), [["read", ["/repo/a.js", "/abs/b.js"]], ["mention", ["/repo/src/main.js"]]]);
});

test("a read-only shell command reads its files; any other is timed with a start and an end", t => {
  const dir = home(t);
  hook(dir, { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "cat README.md | head -5" }, tool_response: { stdout: "" }, cwd: "/repo" });
  hook(dir, { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "npm run build" }, cwd: "/repo" });
  hook(dir, { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "npm run build" }, tool_response: { stdout: "" }, cwd: "/repo" });
  assert.deepEqual(events(dir).map(e => [e.kind, e.paths ?? null]), [["read", ["/repo/README.md"]], ["bash-start", null], ["bash-end", null]]);
});

test("a git commit is announced while it runs, then recorded with its hash, subject and files", t => {
  const dir = home(t), repo = join(dir, "repo");
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  mkdirSync(repo);
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { env, encoding: "utf8" });
  git("init", "-q", "--initial-branch=main"); git("config", "user.name", "Test"); git("config", "user.email", "test@example.invalid");
  writeFileSync(join(repo, "a.txt"), "one\n"); git("add", "a.txt"); git("commit", "-q", "-m", "add a");
  const command = 'git commit -m "add a"';
  hook(dir, { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: repo });
  hook(dir, { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, tool_response: { stdout: "" }, cwd: repo });
  const all = events(dir), gits = all.filter(e => e.kind === "git");
  assert.deepEqual(all.map(e => e.kind), ["bash-start", "git", "bash-end", "git"]);
  assert.deepEqual(gits[0].actions, [{ verb: "git commit", label: "committing", tone: "green" }]);
  assert.equal(gits[0].state, "running");
  assert.equal(gits[1].state, "done");
  assert.deepEqual(gits[1].actions, [{ verb: "git commit", label: "committed", tone: "green" }]);
  assert.match(gits[1].detail, /^[0-9a-f]{7,} add a$/);
  assert.deepEqual(gits[1].paths, [join(repo, "a.txt")]);
});

test("bad input never fails Claude's tool call: exit 0, nothing written", t => {
  const dir = home(t);
  for (const input of ["", "not json", JSON.stringify({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: {} })]) {
    const r = hook(dir, input);
    assert.equal(r.status, 0, r.stderr);
  }
  assert.deepEqual(events(dir), []);
});

test("past 256 KB the file keeps its last 400 lines", t => {
  const dir = home(t);
  mkdirSync(join(dir, ".local/state/herdr-filetree"), { recursive: true });
  const old = Array.from({ length: 3000 }, (_, i) => JSON.stringify({ at: i, kind: "read", paths: [`/repo/${"x".repeat(80)}${i}`] }));
  writeFileSync(file(dir), old.join("\n") + "\n");
  hook(dir, { hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: "/repo/new.js" }, tool_response: {}, cwd: "/repo" });
  const kept = events(dir);
  assert.equal(kept.length, 400);
  assert.deepEqual(kept.at(-1).paths, ["/repo/new.js"]);
  assert.ok(statSync(file(dir)).size < 256 * 1024);
});
