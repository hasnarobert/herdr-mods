import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSession, sessionView, sessionOnBar } from "../lib/session.js";

// A log that records its context window and no compactions (the parser stays general).
const WINDOWED = "tokens=115225 window=475000 calls=4\n";
const CLAUDE = "tokens=182010 calls=32 compactions=2 lastTrigger=auto lastPre=259912 lastPost=10364\n";

test("parseSession: reads the helper's line", () => {
  assert.deepEqual(parseSession(WINDOWED, "claude"), { app: "claude", tokens: 115225, window: 475000, calls: 4, compactions: null, last: null, config: null });
  assert.deepEqual(parseSession(CLAUDE, "claude"), { app: "claude", tokens: 182010, window: null, calls: 32, compactions: 2, last: { trigger: "auto", pre: 259912, post: 10364 }, config: null });
});

test("parseSession: the profile folder the session runs in", () => {
  assert.equal(parseSession(CLAUDE.trim() + " config=/home/x/.claude-<work>\n", "claude").config, "/home/x/.claude-<work>");
});

test("sessionView: names the profile, when there is one", () => {
  assert.equal(sessionView(parseSession(CLAUDE, "claude"), "repo", "Work").profile, "Work");
  assert.equal(sessionView(parseSession(CLAUDE, "claude"), "repo").profile, null);
});

test("parseSession: no compaction yet has a count of 0 and no last", () => {
  const s = parseSession("tokens=5 calls=1 compactions=0\n", "claude");
  assert.deepEqual([s.compactions, s.last], [0, null]);
});

test("parseSession: nothing usable is null, never zeros", () => {
  assert.equal(parseSession("", "claude"), null);
  assert.equal(parseSession("garbage\n", "claude"), null);
  assert.equal(parseSession("calls=3\n", "claude"), null);
});

test("sessionView: a known window gives a percent, bar and level", () => {
  const v = sessionView(parseSession(WINDOWED, "claude"), "herdr");
  assert.equal(v.title, "herdr");
  assert.deepEqual(v.context, { text: "24%", detail: "115k of 475k", fill: 115225 / 475000, level: "ok" });
  assert.equal(v.calls, "4 calls");
});

test("sessionView: a nearly full window warns", () => {
  const s = { app: "claude", tokens: 450000, window: 475000, calls: 1, compactions: null, last: null };
  assert.equal(sessionView(s, "x").context.level, "hot");
});

test("sessionView: the context's level is the status line's (yellow from 50%, red from 80%), decimals dropped", () => {
  const at = (tokens) => sessionView({ app: "claude", tokens, window: 1000000, calls: 1, compactions: null, last: null }, "x").context;
  assert.deepEqual([at(499000).level, at(500000).level, at(799000).level, at(800000).level], ["ok", "warn", "warn", "hot"]);
  assert.equal(at(499900).text, "49%");
  assert.equal(at(499900).level, "ok");
});

test("sessionView: an unknown window shows tokens, no made-up percent", () => {
  const v = sessionView(parseSession(CLAUDE, "claude"), "x");
  assert.deepEqual(v.context, { text: "182k", detail: null, fill: null, level: "ok" });
});

test("sessionView: compactions spell out the last one", () => {
  const v = sessionView(parseSession(CLAUDE, "claude"), "x");
  assert.equal(v.compactions, "2 compactions");
  assert.equal(v.last, "last: auto, 260k → 10k");
});

test("sessionView: singular and zero read right", () => {
  const v = sessionView({ app: "claude", tokens: 1, window: null, calls: 1, compactions: 1, last: null }, "x");
  assert.deepEqual([v.calls, v.compactions], ["1 call", "1 compaction"]);
  assert.equal(sessionView({ app: "claude", tokens: 1, window: null, calls: 0, compactions: 0, last: null }, "x").compactions, "0 compactions");
});

test("sessionView: a log that doesn't count compactions has no compaction line rather than a false 0", () => {
  const v = sessionView(parseSession(WINDOWED, "claude"), "x");
  assert.deepEqual([v.compactions, v.last], [null, null]);
});

test("sessionView: no session means no block", () => {
  assert.equal(sessionView(null, "x"), null);
});

const onBar = (...rows) => ({ sessionOnBar: rows });

test("sessionOnBar: nothing unless ticked", () => {
  assert.deepEqual(sessionOnBar(parseSession(CLAUDE, "claude"), onBar()), []);
  assert.deepEqual(sessionOnBar(null, onBar("context", "calls")), []);
});

test("sessionOnBar: the ticked numbers, in a fixed order", () => {
  assert.deepEqual(sessionOnBar(parseSession(CLAUDE, "claude"), onBar("compactions", "context", "calls")), [
    { id: "context", text: "ctx 182k", level: "ok" },
    { id: "calls", text: "⇄ 32", level: "ok" },
    { id: "compactions", text: "▼ 2", level: "ok" },
  ]);
});

test("sessionOnBar: a known window shows a percent, and warns", () => {
  assert.deepEqual(sessionOnBar(parseSession(WINDOWED, "claude"), onBar("context")), [{ id: "context", text: "ctx 24%", level: "ok" }]);
  const full = { app: "claude", tokens: 450000, window: 475000, calls: 1, compactions: null, last: null };
  assert.equal(sessionOnBar(full, onBar("context"))[0].level, "hot");
});

test("sessionOnBar: a log that doesn't count compactions has no compaction number rather than a false 0", () => {
  assert.deepEqual(sessionOnBar(parseSession(WINDOWED, "claude"), onBar("compactions")), []);
});
