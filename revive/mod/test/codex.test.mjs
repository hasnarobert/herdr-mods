// Revive with Codex: its sessions recorded from Codex's hooks (~/.codex/hooks.json), resumed with
// `codex resume <id>` and forked with `codex fork <id>`, a quit told from a restart by whether the
// terminal's shell outlived it, and a Codex nobody recorded found from the session log it holds open.
// The engine runs as itself, with a stand-in hc (fake-hc.mjs) and a home folder of its own.
// node --test test/ (from the mod's folder).

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, openSync, closeSync, chmodSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  agentKey, canFork, carriedFlags, command, endAction, hookPayload, isOneShot, readRecord, resumeLine, resumeScript,
} from "../lib/core.js";
import { findCodexSession } from "../lib/sessions.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ENGINE = join(HERE, "..", "revive.mjs");
const FAKE_HC = join(HERE, "fake-hc.mjs");
chmodSync(FAKE_HC, 0o755);
const ID = "01a27e60-6d80-7970-bf33-2b0dd7095d7a";
const CODEX = "/usr/lib/openai-codex/bin/codex";
const CWD = "/home/me/acme/orchard";
// Every home folder a test makes, removed once they have all run.
const HOMES = [];
const tempHome = () => { const h = mkdtempSync(join(tmpdir(), "revive-codex-")); HOMES.push(h); return h; };
after(() => { for (const h of HOMES) rmSync(h, { recursive: true, force: true }); });
const LOG = (home, id = ID) => join(home, ".codex", "sessions", "2026", "12", "16", `rollout-2026-12-16T12-22-58-${id}.jsonl`);

// ── the agent ───────────────────────────────────────────────────────────────

test("Codex is known by its program, wherever it is installed, and by what it reports", () => {
  assert.equal(agentKey(null, [CODEX, "resume", ID]), "codex");
  assert.equal(agentKey(null, ["node", "/home/me/.npm/bin/codex", "-m", "gpt-6.2-sol"]), "codex");
  assert.equal(agentKey("codex"), "codex");
  assert.equal(agentKey(null, ["claude", "--resume", ID]), "claude", "Claude stays Claude");
  assert.equal(canFork("codex"), true);
});

test("a Codex run that answers and quits is no session: exec, e, review", () => {
  for (const argv of [[CODEX, "exec", "hi"], [CODEX, "e", "hi"], [CODEX, "-m", "gpt-6.2-sol", "exec", "hi"], [CODEX, "review"]]) {
    assert.equal(isOneShot("codex", argv), true, argv.join(" "));
  }
  for (const argv of [[CODEX], [CODEX, "resume", ID], [CODEX, "-m", "exec"], [CODEX, "fix the tests"]]) {
    assert.equal(isOneShot("codex", argv), false, argv.join(" "));
  }
});

test("the launch options a resume keeps: model, sandbox, approvals, profile, search; not -c or a prompt", () => {
  assert.deepEqual(
    carriedFlags("codex", [CODEX, "-c", "check_for_update_on_startup=false", "-m", "gpt-6.3-astra", "--search", "--sandbox=workspace-write", "resume", ID, "--dangerously-bypass-approvals-and-sandbox"]),
    ["-m", "gpt-6.3-astra", "--search", "--sandbox=workspace-write", "--dangerously-bypass-approvals-and-sandbox"]);
  assert.deepEqual(carriedFlags("codex", [CODEX, "-a", "never", "-p", "work", "fix the tests"]), ["-a", "never", "-p", "work"]);
});

test("resumed with `codex resume <id>`, forked with `codex fork <id>`, its options kept, CODEX_HOME too", () => {
  const rec = { agent: "codex", session: ID, flags: ["-m", "gpt-6.3-astra"], env: {} };
  assert.deepEqual(command(rec, "resume", "/home/me"), ["codex", "resume", "-m", "gpt-6.3-astra", ID]);
  assert.deepEqual(command(rec, "fork", "/home/me"), ["codex", "fork", "-m", "gpt-6.3-astra", ID]);
  assert.deepEqual(command({ ...rec, flags: [], env: { CODEX_HOME: "/home/me/.codex-alt" } }, "resume", "/home/me"),
    ["env", "CODEX_HOME=/home/me/.codex-alt", "codex", "resume", ID]);
  assert.equal(resumeLine({ ...rec, cwd: CWD }, "/home/me"), `cd -- ${CWD} && codex resume -m gpt-6.3-astra ${ID}`);
  const script = resumeScript({ ...rec, cwd: CWD }, "/m/revive.mjs", "/home/me");
  assert.match(script, /resuming Codex session 01a27e60\./);
  assert.doesNotMatch(script, /Personal|Work|Claude/);
});

test("a record's variables are only Codex's own (CODEX_HOME): a label can't set others", () => {
  const rec = readRecord({ "revive.agent": "codex", "revive.session": ID, "revive.env": JSON.stringify({ CODEX_HOME: "/x", LD_PRELOAD: "/evil.so" }) });
  assert.deepEqual(rec.env, { CODEX_HOME: "/x" });
});

test("SessionEnd: a /new or /resume starts another session (ignored); any other reason waits to see who ended it", () => {
  assert.equal(endAction("codex", "clear"), "ignore");
  assert.equal(endAction("codex", "resume"), "ignore");
  for (const reason of ["other", "logout", "prompt_input_exit", null]) assert.equal(endAction("codex", reason), "settle", String(reason));
  assert.equal(endAction("claude", "other"), "keep", "Claude's reasons as they were");
  assert.equal(endAction("claude", "prompt_input_exit"), "forget");
});

test("a hook's payload from Codex: its session, folder and session log", () => {
  const log = `/home/me/.codex/sessions/2026/12/16/rollout-2026-12-16T12-22-58-${ID}.jsonl`;
  const p = hookPayload({ hook_event_name: "SessionStart", session_id: ID, cwd: CWD, transcript_path: log, source: "startup" });
  assert.deepEqual([p.event, p.session, p.cwd, p.transcript, p.agent], ["SessionStart", ID, CWD, log, "codex"]);
  assert.equal(hookPayload({ transcript_path: "/home/me/.claude/projects/-x/a.jsonl" }).agent, "claude");
});

test("findCodexSession: the session of a Codex process, from the session log it holds open", () => {
  const home = tempHome();
  const other = "11111111-2222-4333-8444-555555555555";
  mkdirSync(dirname(LOG(home, other)), { recursive: true });
  writeFileSync(LOG(home, other), "");
  assert.equal(findCodexSession(process.pid), null, "no log open: nothing");
  const fd = openSync(LOG(home, other), "a");
  try {
    assert.deepEqual(findCodexSession(process.pid), { session: other, transcript: LOG(home, other) });
  } finally { closeSync(fd); }
  assert.equal(findCodexSession(null), null);
});

// ── the engine, with a stand-in hc ──────────────────────────────────────────

/** A home folder, a world for the stand-in hc, and a way to run the engine in them. */
function setup({ terminals = {}, codex = true } = {}) {
  const home = tempHome();
  if (codex) mkdirSync(join(home, ".codex"), { recursive: true });
  const world = join(home, "world.json");
  writeFileSync(world, JSON.stringify({ terminals }));
  const env = { PATH: process.env.PATH, HOME: home, REVIVE_HC: FAKE_HC, REVIVE_TEST_WORLD: world, REVIVE_SETTLE_MS: "0", HC_TERMINAL_ID: "t1" };
  const run = (args, input = "") => spawnSync(process.execPath, [ENGINE, ...args], { env, input, encoding: "utf8" });
  const read = () => JSON.parse(readFileSync(world, "utf8"));
  const set = (fn) => { const w = read(); fn(w); writeFileSync(world, JSON.stringify(w)); };
  return { home, run, read, set, labels: () => read().terminals.t1?.labels ?? {} };
}

// The hook's parent is this test process: the terminal's foreground (Codex) is this process,
// its shell this process's parent. Both are alive, as they would be.
const SHELL = process.ppid;
const codexTerminal = (argv = [CODEX, "-m", "gpt-6.3-astra", "resume", ID], labels = {}) =>
  ({ t1: { pid: SHELL, cwd: CWD, foreground: { pid: process.pid, argv, cwd: CWD }, status: { app: "codex" }, labels } });
const atPrompt = (labels) => ({ t1: { pid: SHELL, cwd: CWD, foreground: { pid: SHELL, argv: ["/usr/bin/bash"], cwd: CWD }, labels } });
const start = (home) => JSON.stringify({ hook_event_name: "SessionStart", session_id: ID, cwd: CWD, transcript_path: LOG(home), source: "startup" });
const end = (reason) => JSON.stringify({ hook_event_name: "SessionEnd", session_id: ID, reason });
const RECORDED = (home) => ({ "revive.agent": "codex", "revive.session": ID, "revive.cwd": CWD, "revive.flags": "[]", "revive.transcript": LOG(home), "revive.shell": String(SHELL) });

test("install: Revive's hooks go into ~/.codex/hooks.json after Herdr's own, SessionEnd capped at 3 s; again: nothing", () => {
  const w = setup();
  const herdr = { hooks: { SessionStart: [{ hooks: [{ command: "bash '/home/me/.codex/herdr-agent-state.sh' session", timeout: 10, type: "command" }] }] } };
  const file = join(w.home, ".codex", "hooks.json");
  writeFileSync(file, JSON.stringify(herdr, null, 2) + "\n");
  const r = w.run(["install", "--no-shell"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /hooks\.json/);
  assert.match(r.stdout, /Codex asks .*trust/i, "says Codex will ask to trust them");
  const ours = (timeout) => ({ matcher: "", hooks: [{ type: "command", command: `node ${ENGINE} hook`, timeout }] });
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { hooks: {
    SessionStart: [herdr.hooks.SessionStart[0], ours(10)],
    SessionEnd: [ours(3)],
  } }, "Herdr's group first and untouched, so its trust stays");
  assert.match(w.run(["install", "--no-shell"]).stdout, /^Nothing to change\./);
  assert.equal(JSON.parse(w.run(["doctor"]).stdout).hooks.codex, true);
  w.run(["uninstall", "--no-shell"]);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), herdr, "uninstall leaves Herdr's hook alone");
  assert.equal(JSON.parse(w.run(["doctor"]).stdout).hooks.codex, false);
});

test("install without Codex: no ~/.codex made, and the setup doesn't ask for its hooks", () => {
  const w = setup({ codex: false });
  w.run(["install", "--no-shell"]);
  assert.equal(existsSync(join(w.home, ".codex")), false);
  assert.equal(JSON.parse(w.run(["doctor"]).stdout).hooks.codex, null);
});

test("SessionStart from Codex records the session on its terminal: folder, log, the options to keep", () => {
  const w = setup({ terminals: codexTerminal() });
  const r = w.run(["hook"], start(w.home));
  assert.equal(r.status, 0, r.stderr);
  const l = w.labels();
  assert.deepEqual([l["revive.agent"], l["revive.session"], l["revive.cwd"], l["revive.transcript"], l["revive.shell"]],
    ["codex", ID, CWD, LOG(w.home), String(SHELL)]);
  assert.deepEqual(JSON.parse(l["revive.flags"]), ["-m", "gpt-6.3-astra"]);
});

test("SessionStart from `codex exec` records nothing: it answers and quits", () => {
  const w = setup({ terminals: codexTerminal([CODEX, "exec", "hi"]) });
  w.run(["hook"], start(w.home));
  assert.deepEqual(w.labels(), {});
});

test("Codex quit with its shell left at the prompt: the session is forgotten (/quit, Ctrl+C)", () => {
  const w = setup();
  w.set((x) => { x.terminals = atPrompt(RECORDED(w.home)); });
  const r = w.run(["hook"], end("other"));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(w.labels(), {}, "nothing left to resume");
});

test("SessionEnd from a /new or /resume: the record stays for the next session's start", () => {
  const w = setup();
  w.set((x) => { x.terminals = codexTerminal(undefined, RECORDED(w.home)); });
  w.run(["hook"], end("clear"));
  assert.equal(w.labels()["revive.session"], ID);
});

test("settle keeps the session when its terminal went down with it: a reboot, a core restart, a new shell", () => {
  const args = ["settle", "t1", ID, String(SHELL), String(process.pid)];
  const down = setup();
  down.set((x) => { x.terminals = atPrompt(RECORDED(down.home)); x.down = true; });
  down.run(args);
  assert.equal(down.read().terminals.t1.labels["revive.session"], ID, "the core is down: kept");
  const replaced = setup();
  replaced.set((x) => { x.terminals = atPrompt(RECORDED(replaced.home)); x.terminals.t1.pid = 999999; });
  replaced.run(args);
  assert.equal(replaced.labels()["revive.session"], ID, "another shell: kept");
  const resuming = setup();
  resuming.set((x) => { x.terminals = codexTerminal([CODEX, "resume", ID], RECORDED(resuming.home)); x.terminals.t1.foreground.pid = SHELL; });
  resuming.run(["settle", "t1", ID, String(SHELL), "999998"]);
  assert.equal(resuming.labels()["revive.session"], ID, "another Codex there, resuming it: kept");
  const quit = setup();
  quit.set((x) => { x.terminals = atPrompt(RECORDED(quit.home)); });
  quit.run(args);
  assert.deepEqual(quit.labels(), {}, "same shell, at its prompt: forgotten");
});

test("a lost Codex session comes back with `codex resume`: by hand from the panel, and from the new shell", () => {
  const w = setup();
  mkdirSync(dirname(LOG(w.home)), { recursive: true });
  writeFileSync(LOG(w.home), "{}\n");
  const lost = { ...RECORDED(w.home), "revive.flags": JSON.stringify(["-m", "gpt-6.3-astra"]), "revive.shell": "999997" };
  w.set((x) => { x.terminals = atPrompt(lost); });
  const listed = JSON.parse(w.run(["list", "--focus", "t1"]).stdout).entries[0];
  assert.equal(listed.state, "lost");
  const checked = w.run(["check", "--shell", String(SHELL)]);
  assert.match(checked.stdout, new RegExp(`cd -- ${CWD} && codex resume -m gpt-6.3-astra ${ID}`));
  assert.match(checked.stdout, /resuming Codex session 01a27e60/);
  w.set((x) => { x.terminals = atPrompt(lost); });
  const r = w.run(["resume", "t1"]);
  assert.equal(r.status, 0, r.stderr);
  const sent = w.read().calls.find((c) => c[0] === "send");
  assert.deepEqual(sent, ["send", "t1", `cd -- ${CWD} && codex resume -m gpt-6.3-astra ${ID}`]);
});

test("a Codex session whose log is gone has nothing to resume: forgotten; an archived one still resumes", () => {
  const w = setup();
  const lost = { ...RECORDED(w.home), "revive.shell": "999997" };
  w.set((x) => { x.terminals = atPrompt(lost); });
  const r = w.run(["resume", "t1"]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /nothing to resume/);
  assert.deepEqual(w.labels(), {});
  const a = setup();
  const archived = join(a.home, ".codex", "archived_sessions", `rollout-2026-12-16T12-22-58-${ID}.jsonl`);
  mkdirSync(dirname(archived), { recursive: true });
  writeFileSync(archived, "{}\n");
  a.set((x) => { x.terminals = atPrompt({ ...RECORDED(a.home), "revive.shell": "999997" }); });
  assert.equal(a.run(["resume", "t1"]).status, 0, "found in archived_sessions");
});

test("a running Codex nobody recorded: the panel finds its session from the log it holds open, and can fork it", () => {
  const w = setup({ terminals: codexTerminal([CODEX]) });
  mkdirSync(dirname(LOG(w.home)), { recursive: true });
  writeFileSync(LOG(w.home), "{}\n");
  const fd = openSync(LOG(w.home), "a");
  try {
    const e = JSON.parse(w.run(["list", "--focus", "t1"]).stdout).entries[0];
    assert.deepEqual([e.rec.agent, e.rec.session, e.state, e.unrecorded, e.forkable], ["codex", ID, "running", true, true]);
  } finally { closeSync(fd); }
});
