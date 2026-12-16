// helpers/codex-usage.py: Codex's token use on this machine, summed from its own session logs
// (every response writes a token_usage_record line), and the last limits Codex was sent. Nothing
// asks Codex or OpenAI, and auth.json is never opened. Run on a made-up Codex home.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MOD } from "./_util.js";

const HELPER = join(MOD, "helpers", "codex-usage.py");
const TZ = "Europe/Berlin";
const NOW = Date.parse("2026-12-16T12:00:00+01:00") / 1000; // noon, local

// Lines as Codex 0.175 writes them (shapes copied from a real rollout, values made up).
const record = (timestamp, { input, cached = 0, output, id }) => JSON.stringify({ timestamp, type: "token_usage_record", payload: {
  thread_id: "t-1", turn_id: "u-1", response_id: id, model: "gpt-6.2-sol",
  usage: { input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: output, reasoning_output_tokens: 0, total_tokens: input + output },
} });
const limits = (timestamp, rateLimits) => JSON.stringify({ timestamp, type: "event_msg", payload: { type: "token_count", info: null, rate_limits: rateLimits } });
const RL = (extra = {}) => ({ limit_id: "codex", limit_name: null, primary: null, secondary: null, credits: { has_credits: true, unlimited: false, balance: null }, spend_control_reached: null, plan_type: "plus", rate_limit_reached_type: null, ...extra });
const chatter = (timestamp) => JSON.stringify({ timestamp, type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "the token_usage_record lines say {\"input_tokens\": 999999}" }] } });

function codexHome(t) {
  const home = mkdtempSync(join(tmpdir(), "ul-codex-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const write = (rel, lines, mtime = NOW) => {
    const path = join(home, rel);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, lines.join("\n") + "\n");
    utimesSync(path, mtime, mtime);
  };
  return { home, write };
}

function run(args, env = {}) {
  const r = spawnSync("python3", ["-I", HELPER, ...args], { encoding: "utf8", env: { ...process.env, TZ, ...env } });
  return { code: r.status, out: r.stdout, err: r.stderr, json: r.status === 0 ? JSON.parse(r.stdout) : null };
}

test("today (since local midnight) and the last 7 days, from every session's response records", (t) => {
  const { home, write } = codexHome(t);
  write("sessions/2026/12/16/rollout-2026-12-16T09-00-00-a.jsonl", [
    record("2026-12-16T10:30:00Z", { input: 1000, cached: 800, output: 50, id: "r1" }), // 11:30 local
    chatter("2026-12-16T10:31:00Z"),
    record("2026-12-15T23:30:00Z", { input: 500, output: 10, id: "r2" }),               // 00:30 local: today
  ]);
  write("sessions/2026/12/15/rollout-2026-12-15T20-00-00-b.jsonl", [
    record("2026-12-08T12:00:00Z", { input: 9000, output: 900, id: "r0" }),             // 8 days ago
    record("2026-12-15T22:30:00Z", { input: 2000, cached: 1000, output: 100, id: "r3" }), // 23:30 local: yesterday
  ], NOW - 3600);
  write("archived_sessions/rollout-2026-12-16T08-00-00-c.jsonl", [record("2026-12-16T07:00:00Z", { input: 100, output: 5, id: "r4" })]);
  const r = run([home, "--now", String(NOW)]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.json.today, { input: 1600, cached: 800, output: 65, responses: 3 });
  assert.deepEqual(r.json.week, { input: 3600, cached: 1800, output: 165, responses: 4 });
  assert.deepEqual(r.json.since, { today: Date.parse("2026-12-16T00:00:00+01:00") / 1000, week: NOW - 7 * 86400 });
});

test("a response is counted once, however many logs repeat it (a forked session copies its history)", (t) => {
  const { home, write } = codexHome(t);
  const line = record("2026-12-16T10:30:00Z", { input: 1000, output: 50, id: "same" });
  write("sessions/2026/12/16/rollout-a.jsonl", [line]);
  write("sessions/2026/12/16/rollout-fork.jsonl", [line, record("2026-12-16T10:40:00Z", { input: 10, output: 1, id: "other" })]);
  const r = run([home, "--now", String(NOW)]);
  assert.deepEqual(r.json.today, { input: 1010, cached: 0, output: 51, responses: 2 });
});

test("logs not written in the last week aren't read", (t) => {
  const { home, write } = codexHome(t);
  write("sessions/2026/11/30/rollout-old.jsonl", [record("2026-12-16T10:30:00Z", { input: 1000, output: 50, id: "x" })], NOW - 9 * 86400);
  const r = run([home, "--now", String(NOW)]);
  assert.deepEqual(r.json.week, { input: 0, cached: 0, output: 0, responses: 0 });
});

test("the limits are the last ones Codex was sent, with when", (t) => {
  const { home, write } = codexHome(t);
  write("sessions/2026/12/16/rollout-a.jsonl", [limits("2026-12-16T09:00:00Z", RL()), limits("2026-12-16T10:00:00Z", RL({ spend_control_reached: true }))]);
  write("sessions/2026/12/16/rollout-b.jsonl", [limits("2026-12-16T09:30:00Z", RL({ plan_type: "pro" }))]);
  const r = run([home, "--now", String(NOW)]);
  assert.deepEqual([r.json.limits.spend_control_reached, r.json.limits.plan_type], [true, "plus"]);
  assert.equal(r.json.limitsAt, Date.parse("2026-12-16T10:00:00Z") / 1000);
});

test("no logs yet: zeros and no limits; no Codex home at all: exit 127 (not installed)", (t) => {
  const { home } = codexHome(t);
  const r = run([home, "--now", String(NOW)]);
  assert.deepEqual([r.json.today.responses, r.json.week.responses, r.json.limits, r.json.limitsAt], [0, 0, null, null]);
  assert.equal(run([join(home, "nope"), "--now", String(NOW)]).code, 127);
});

test("a half-written last line and other junk are skipped", (t) => {
  const { home, write } = codexHome(t);
  write("sessions/2026/12/16/rollout-a.jsonl", [record("2026-12-16T10:30:00Z", { input: 100, output: 5, id: "a" }), "not json", '{"timestamp":"2026-12-16T10:31:00Z","type":"token_usage_record","payload":{"usa']);
  const r = run([home, "--now", String(NOW)]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.today.responses, 1);
});

test("auth.json is never opened: every file the helper opens is a session log", (t) => {
  const { home, write } = codexHome(t);
  write("sessions/2026/12/16/rollout-a.jsonl", [record("2026-12-16T10:30:00Z", { input: 100, output: 5, id: "a" })]);
  writeFileSync(join(home, "auth.json"), "{}");
  writeFileSync(join(home, "config.toml"), "");
  // Python's audit hook sees every open; the helper runs as __main__ under it.
  const watch = [
    "import runpy, sys",
    "opened = []",
    "sys.addaudithook(lambda event, args: opened.append(str(args[0])) if event == 'open' else None)",
    `sys.argv = [${JSON.stringify(HELPER)}, ${JSON.stringify(home)}, "--now", "${NOW}"]`,
    "try:\n    runpy.run_path(sys.argv[0], run_name='__main__')\nexcept SystemExit:\n    pass",
    "sys.stderr.write('\\n'.join(p for p in opened if p.startswith(" + JSON.stringify(home) + ")))",
  ].join("\n");
  const r = spawnSync("python3", ["-I", "-c", watch], { encoding: "utf8", env: { ...process.env, TZ } });
  const opened = r.stderr.split("\n").filter(Boolean);
  assert.deepEqual(opened, [join(home, "sessions/2026/12/16/rollout-a.jsonl")], r.stderr);
});
