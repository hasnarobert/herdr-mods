import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, existsSync, readFileSync, readdirSync, utimesSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MOD, HERE } from "./_util.js";

const FAKE = join(HERE, "fake-cli", "claude");

function run(helper, env, args = []) {
  const t0 = Date.now();
  const r = spawnSync("sh", [join(MOD, "helpers", helper), ...args], { env: { ...process.env, ...env }, encoding: "utf8", timeout: 30000 });
  assert.doesNotMatch(r.stderr ?? "", /No such file|can't open/, "helper script missing");
  return { ...r, ms: Date.now() - t0 };
}

// Only the processes themselves: a shell whose command line merely mentions them doesn't count.
function alive(pattern) {
  const exact = pattern === "sleep 60" ? ["-x", "-f", "sleep 60"] : ["-f", `^(/usr)?/bin/sh [^ ]*${pattern} `];
  return spawnSync("pgrep", exact, { encoding: "utf8" }).stdout.trim() !== "";
}

test("claude helper: bogus bin → exit 127", () => {
  const r = run("claude-usage.sh", { HERDR_USAGE_CLAUDE_BIN: "/nonexistent/claude" });
  assert.equal(r.status, 127);
  assert.equal(r.stdout, "");
});

test("claude helper: skips banner and system events, prints the control_response line", () => {
  const r = run("claude-usage.sh", { HERDR_USAGE_CLAUDE_BIN: FAKE });
  assert.equal(r.status, 0);
  const msg = JSON.parse(r.stdout.trim());
  assert.equal(msg.type, "control_response");
  assert.equal(msg.response.request_id, "herdr-usage-limits");
  assert.ok(r.ms < 5000, `took ${r.ms} ms`);
  assert.equal(alive("fake-cli/claude") || alive("sleep 60"), false, "fake CLI left running");
});

test("claude helper: CLI that never answers → exit 1 within 20 s and no leftover process", { timeout: 30000 }, () => {
  const r = run("claude-usage.sh", { HERDR_USAGE_CLAUDE_BIN: FAKE, HANG: "1" });
  assert.equal(r.status, 1);
  assert.equal(r.stdout, "");
  assert.ok(r.ms < 20000, `took ${r.ms} ms`);
  assert.equal(alive("sleep 60"), false, "hung CLI left running");
});

// The fake CLI puts what it was started with into its reply.
const startedWith = (r) => JSON.parse(r.stdout.trim()).response.response;

test("claude helper: asks the profile it is given, with that profile's own settings only", () => {
  const r = run("claude-usage.sh", { HERDR_USAGE_CLAUDE_BIN: FAKE, CLAUDE_CONFIG_DIR: "/somewhere/else" }, ["/home/x/.claude-<work>"]);
  assert.equal(r.status, 0);
  const cli = startedWith(r);
  assert.equal(cli.config_dir, "/home/x/.claude-<work>");
  assert.match(cli.argv, /(^| )--safe-mode( |$)/);
  assert.match(cli.argv, /(^| )--setting-sources user( |$)/);
});

test("claude helper: with no profile given, the CLI keeps its own default", () => {
  const r = run("claude-usage.sh", { HERDR_USAGE_CLAUDE_BIN: FAKE, CLAUDE_CONFIG_DIR: "/from/env" });
  assert.equal(startedWith(r).config_dir, "/from/env");
});

test("claude helper: asks a profile which models it offers (initialize), with no prompt", () => {
  const r = run("claude-request.sh", { HERDR_USAGE_CLAUDE_BIN: FAKE }, ["/home/x/.claude-<work>", "initialize"]);
  assert.equal(r.status, 0);
  const reply = startedWith(r);
  assert.equal(reply.config_dir, "/home/x/.claude-<work>");
  assert.deepEqual(reply.models.map((m) => m.value), ["opus"]);
  assert.equal(alive("fake-cli/claude") || alive("sleep 60"), false, "fake CLI left running");
});

test("claude helper: a request it doesn't know is refused before anything starts", () => {
  const r = run("claude-request.sh", { HERDR_USAGE_CLAUDE_BIN: FAKE }, ["/home/x/.claude", "end_session"]);
  assert.deepEqual([r.status, r.stdout], [1, ""]);
});

// ---- save-status.sh: what the status line receives, kept per session for the bar ----

function saveStatus(id, input, dir) {
  return spawnSync("sh", [join(MOD, "helpers", "save-status.sh"), id], { input, env: { ...process.env, HERDR_STATUS_DIR: dir }, encoding: "utf8" });
}
const statusDir = () => join(mkdtempSync(join(tmpdir(), "ul-state-")), "claude-statusline");

test("save-status: keeps what the status line received, under the session's id, whole", () => {
  const dir = statusDir();
  const input = '{"session_id":"abc-123","model":{"display_name":"Opus 5.5"}}';
  assert.equal(saveStatus("abc-123", input, dir).status, 0);
  assert.equal(readFileSync(join(dir, "abc-123.json"), "utf8"), input);
  assert.deepEqual(readdirSync(dir), ["abc-123.json"], "no temporary file left behind");
});

test("save-status: an id that isn't a session id writes nothing", () => {
  for (const id of ["", "../escape", "a b", "x/y"]) {
    const dir = statusDir();
    assert.equal(saveStatus(id, "{}", dir).status, 0, id);
    assert.equal(existsSync(dir) ? readdirSync(dir).length : 0, 0, id);
  }
});

test("save-status: when a new session shows up, sessions unseen for a week are forgotten", () => {
  const dir = statusDir();
  mkdirSync(dir, { recursive: true });
  const day = 86400;
  const t = Date.now() / 1000;
  writeFileSync(join(dir, "old.json"), "{}");
  utimesSync(join(dir, "old.json"), t - 8 * day, t - 8 * day);
  writeFileSync(join(dir, "recent.json"), "{}");
  utimesSync(join(dir, "recent.json"), t - day, t - day);
  saveStatus("new-1", "{}", dir);
  assert.deepEqual(readdirSync(dir).sort(), ["new-1.json", "recent.json"]);
});

const STATUSLINE = join(homedir(), ".claude", "statusline-command.sh");

test("the status line (both profiles use it) keeps its input for the bar, and still prints", { skip: !existsSync(STATUSLINE) }, () => {
  for (const settings of [".claude", ".claude-<work>"]) {
    const s = JSON.parse(readFileSync(join(homedir(), settings, "settings.json"), "utf8"));
    assert.equal(s.statusLine?.command, STATUSLINE, `${settings} uses the shared status line`);
    // Claude redraws a status line only when something happens: an idle session would never write.
    assert.ok(s.statusLine.refreshInterval >= 1 && s.statusLine.refreshInterval <= 15, `${settings} re-runs it every few seconds`);
  }
  const dir = statusDir();
  const input = JSON.stringify({ session_id: "line-1", cwd: tmpdir(), model: { id: "claude-opus-5-5", display_name: "Opus 5.5" }, effort: { level: "high" } });
  const r = spawnSync("bash", [STATUSLINE], { input, env: { ...process.env, HERDR_STATUS_DIR: dir }, encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Opus 5\.5/);
  assert.equal(readFileSync(join(dir, "line-1.json"), "utf8"), input);
});

test("there is no Codex helper any more", () => {
  assert.equal(existsSync(join(MOD, "helpers", "codex-limits.sh")), false);
});

// ---- session.sh ----

function session(args, env) {
  return spawnSync("sh", [join(MOD, "helpers", "session.sh"), ...args], { env: { ...process.env, ...env }, encoding: "utf8", timeout: 10000 });
}

function claudeHome(fixture) {
  const dir = mkdtempSync(join(tmpdir(), "ul-claude-"));
  mkdirSync(join(dir, "sessions"));
  mkdirSync(join(dir, "projects", "-some-project"), { recursive: true });
  writeFileSync(join(dir, "sessions", "123.json"), JSON.stringify({ pid: 123, sessionId: "abc-1", cwd: "/x" }));
  copyFileSync(join(HERE, "fixtures", fixture), join(dir, "projects", "-some-project", "abc-1.jsonl"));
  return dir;
}

test("session helper, claude: numbers from the main thread, not from quoted text or subagents", () => {
  const home = claudeHome("claude-session.jsonl");
  const r = session(["claude", "123"], { CLAUDE_CONFIG_DIR: home });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, `tokens=182010 calls=3 compactions=2 lastTrigger=auto lastPre=259912 lastPost=10364 config=${home}\n`, "prompts only: the trap line, a string and a text block");
});

test("session helper, claude: the record's own session, not an earlier one it lists (formerNames)", () => {
  // As Claude writes it once a terminal's session has changed: the old session is kept, nested.
  const home = claudeHome("claude-session.jsonl");
  writeFileSync(join(home, "sessions", "123.json"), JSON.stringify({
    pid: 123, sessionId: "abc-1", cwd: "/x", name: "Fix {it} [now]",
    formerNames: [{ name: "An \"older\" one", until: 1, sessionId: "old-2" }],
  }));
  copyFileSync(join(HERE, "fixtures", "claude-session-compacted.jsonl"), join(home, "projects", "-some-project", "old-2.jsonl"));
  const r = session(["claude", "123"], { CLAUDE_CONFIG_DIR: home });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^tokens=182010 /, "abc-1's numbers, not old-2's (tokens=10364)");
});

test("session helper, claude: looks in each profile it is given, and says which one runs the session", () => {
  const personal = mkdtempSync(join(tmpdir(), "ul-personal-"));
  mkdirSync(join(personal, "sessions"));
  const work = claudeHome("claude-session.jsonl");
  const r = session(["claude", "123", personal, work], { CLAUDE_CONFIG_DIR: "/nowhere" });
  assert.equal(r.status, 0);
  assert.match(r.stdout, new RegExp(`^tokens=182010 .* config=${work}\\n$`));
});

test("session helper, claude: in none of the profiles → exit 1, never a guess", () => {
  const r = session(["claude", "999", claudeHome("claude-session.jsonl"), claudeHome("claude-session.jsonl")]);
  assert.deepEqual([r.status, r.stdout], [1, ""]);
});

test("session helper, claude: right after a compaction the context is what's left", () => {
  const r = session(["claude", "123"], { CLAUDE_CONFIG_DIR: claudeHome("claude-session-compacted.jsonl") });
  assert.match(r.stdout, /^tokens=10364 /);
});

test("session helper, claude: a turn with server tools counts its last request, not their sum", () => {
  const r = session(["claude", "123"], { CLAUDE_CONFIG_DIR: claudeHome("claude-session-iterations.jsonl") });
  assert.match(r.stdout, /^tokens=321002 /);
});

test("session helper, claude: prints no conversation text", () => {
  const r = session(["claude", "123"], { CLAUDE_CONFIG_DIR: claudeHome("claude-session.jsonl") });
  assert.doesNotMatch(r.stdout, /secret/);
});

test("session helper, claude: unknown process → exit 1, no output", () => {
  const r = session(["claude", "999"], { CLAUDE_CONFIG_DIR: claudeHome("claude-session.jsonl") });
  assert.deepEqual([r.status, r.stdout], [1, ""]);
});

test("session helper: a pid that isn't a number is refused", () => {
  const r = session(["claude", "../../etc/passwd"], { CLAUDE_CONFIG_DIR: claudeHome("claude-session.jsonl") });
  assert.deepEqual([r.status, r.stdout], [1, ""]);
});

test("session helper: Codex sessions aren't read any more", () => {
  assert.deepEqual([session(["codex", "123"]).status, session(["codex", "123"]).stdout], [1, ""]);
});
