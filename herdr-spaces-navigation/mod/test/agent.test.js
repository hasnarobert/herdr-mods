// Tests for cards/agent.js (todos and subagents) and cards/time.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAgentState, replayTasks, todoRow, subagentsRow, subagentLines } from "../cards/agent.js";
import { age } from "../cards/time.js";

const MIN = 60_000;
const NOW = 1_800_000_000_000;
const sec = (ms) => Math.floor(ms / 1000);

test("age: under a minute, minutes, hours, days", () => {
  assert.equal(age(20_000), "<1m");
  assert.equal(age(4 * MIN), "4m");
  assert.equal(age(3 * 60 * MIN + 5), "3h");
  assert.equal(age(2 * 24 * 60 * MIN), "2d");
  assert.equal(age(-5), "<1m");
  assert.equal(age(null), "");
});

// What helpers/agent-state.sh prints.
const helperOut = [
  "@session 7c23-aa /home/r/.claude-<work> /home/r/repos/orchard",
  "@transcript /home/r/.claude-<work>/projects/-home-r-repos-orchard/7c23-aa.jsonl",
  '@task {"id":"2","subject":"Validate rows","activeForm":"Validating rows","status":"pending"}',
  '@task {"id":"1","subject":"Write the import parser","activeForm":"Writing the import parser","status":"in_progress"}',
  '@task {"id":"10","subject":"Update the docs","activeForm":"Updating the docs","status":"completed"}',
  `@sub a1 ${sec(NOW - 1 * MIN)} ${sec(NOW - 2 * MIN)} {"agentType":"Explore","description":"finding where imports start"}`,
  `@sub a2 ${sec(NOW - 3 * MIN)} ${sec(NOW - 9 * MIN)} {"agentType":"reviewer","description":"2 notes on naming","finished":true}`,
  `@sub a3 ${sec(NOW - 40 * MIN)} ${sec(NOW - 50 * MIN)} {"agentType":"old","description":"long done","finished":true}`,
  `@sub a4 ${sec(NOW - 20 * MIN)} ${sec(NOW - 30 * MIN)} {"agentType":"stuck","description":"no word for 20 min"}`,
  "@sub broken 1 2 {not json",
].join("\n");

test("parseAgentState: the session, its tasks in id order, its recent subagents", () => {
  const s = parseAgentState(helperOut, NOW);
  assert.equal(s.sessionId, "7c23-aa");
  assert.equal(s.profile, "/home/r/.claude-<work>");
  assert.equal(s.transcript, "/home/r/.claude-<work>/projects/-home-r-repos-orchard/7c23-aa.jsonl");
  assert.deepEqual(s.tasks.map((t) => [t.id, t.status]), [["1", "in_progress"], ["2", "pending"], ["10", "completed"]]);
  // Running, or finished within 15 minutes; a running one silent for 10 minutes has stopped.
  // In the order they started.
  assert.deepEqual(s.subs.map((x) => [x.id, x.name, x.summary, x.status]), [
    ["a4", "stuck", "no word for 20 min", "idle"],
    ["a2", "reviewer", "2 notes on naming", "done"],
    ["a1", "Explore", "finding where imports start", "working"],
  ]);
  assert.equal(s.subs[2].since, NOW - 2 * MIN); // working: since it started
  assert.equal(s.subs[1].since, NOW - 3 * MIN); // done: since it finished
  assert.equal(s.subs[0].since, NOW - 20 * MIN); // stopped: since its last word
});

test("parseAgentState: no session is null; no task files is tasks null", () => {
  assert.equal(parseAgentState("", NOW), null);
  assert.equal(parseAgentState("@session x /p /c", NOW).tasks, null);
  assert.deepEqual(parseAgentState("@session x /p /c", NOW).subs, []);
});

// Transcript lines as Claude Code writes them (only the fields read).
const use = (id, name, input) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } });
const result = (id, text, asArray = false) => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: asArray ? [{ type: "text", text }] : text }] } });

test("replayTasks: creations get their ids from the results; updates change status; deleted ones go", () => {
  const lines = [
    use("u1", "TaskCreate", { subject: "Read the requirements", activeForm: "Reading" }),
    result("u1", "Task #1 created successfully: Read the requirements"),
    use("u2", "TaskCreate", { subject: "Write the parser", activeForm: "Writing" }),
    result("u2", "Task #2 created successfully: Write the parser", true),
    use("u3", "TaskCreate", { subject: "Throwaway" }),
    result("u3", "Task #3 created successfully: Throwaway"),
    use("u4", "TaskUpdate", { taskId: "1", status: "completed" }),
    use("u5", "TaskUpdate", { taskId: "2", status: "in_progress", subject: "Write the import parser" }),
    use("u6", "TaskUpdate", { taskId: "3", status: "deleted" }),
  ];
  assert.deepEqual(replayTasks(lines), [
    { id: "1", subject: "Read the requirements", activeForm: "Reading", status: "completed" },
    { id: "2", subject: "Write the import parser", activeForm: "Writing", status: "in_progress" },
  ]);
});

test("replayTasks: a list made after the last one was all done starts over", () => {
  const lines = [
    use("a", "TaskCreate", { subject: "Old one" }), result("a", "Task #1 created successfully: Old one"),
    use("b", "TaskUpdate", { taskId: "1", status: "completed" }),
    use("c", "TaskCreate", { subject: "New one" }), result("c", "Task #2 created successfully: New one"),
  ];
  assert.deepEqual(replayTasks(lines).map((t) => t.subject), ["New one"]);
});

test("replayTasks: TodoWrite replaces the whole list; junk lines are skipped", () => {
  const lines = [
    "not json",
    use("t1", "TodoWrite", { todos: [{ content: "One", status: "completed", activeForm: "Doing one" }, { content: "Two", status: "pending", activeForm: "Doing two" }] }),
  ];
  assert.deepEqual(replayTasks(lines), [
    { id: "1", subject: "One", activeForm: "Doing one", status: "completed" },
    { id: "2", subject: "Two", activeForm: "Doing two", status: "pending" },
  ]);
  assert.deepEqual(replayTasks([]), []);
});

const task = (id, subject, status) => ({ id: String(id), subject, activeForm: subject, status });

test("todo row: the item in hand, done/total, progress", () => {
  const row = todoRow([task(1, "Read", "completed"), task(2, "List", "completed"), task(3, "Sketch", "completed"), task(4, "Write the import parser", "in_progress"), task(5, "Validate", "pending"), task(6, "Test", "pending"), task(7, "Docs", "pending")]);
  assert.equal(row.kind, "todo");
  assert.equal(row.icon, "todo");
  assert.equal(row.lead, "Write the import parser");
  assert.deepEqual(row.tag, { tone: "muted", parts: [{ text: "3/7" }] });
  assert.equal(Math.round(row.progress * 100), 43);
  assert.equal(row.full, false);
  assert.equal(row.items.length, 7);
});

test("todo row: nothing started shows the first to do; all done is green", () => {
  const fresh = todoRow([task(1, "Read the requirements", "pending"), task(2, "B", "pending")]);
  assert.equal(fresh.lead, "Read the requirements");
  assert.equal(fresh.tag.parts[0].text, "0/2");
  assert.equal(fresh.progress, 0);
  const done = todoRow([task(1, "A", "completed"), task(2, "B", "completed")]);
  assert.equal(done.lead, "All 2 done");
  assert.deepEqual(done.tag, { tone: "green", parts: [{ text: "2/2" }] });
  assert.equal(done.full, true);
  assert.equal(todoRow([]), null);
  assert.equal(todoRow(null), null);
});

const sub = (id, status, o = {}) => ({ id, name: id, summary: "", status, since: NOW, ...o });

test("subagents row: the count and the most urgent state", () => {
  const working = subagentsRow([sub("a", "working"), sub("b", "working"), sub("c", "done")]);
  assert.equal(working.kind, "subs");
  assert.equal(working.lead, "3 subagents");
  assert.deepEqual(working.tag, { tone: "yellow", parts: [{ text: "2 working" }] });
  assert.deepEqual(subagentsRow([sub("a", "blocked"), sub("b", "working")]).tag, { tone: "red", parts: [{ text: "1 needs you" }] });
  assert.deepEqual(subagentsRow([sub("a", "done"), sub("b", "idle")]).tag, { tone: "blue", parts: [{ text: "done" }] });
  assert.equal(subagentsRow([sub("a", "done")]).lead, "1 subagent");
  assert.equal(subagentsRow([]), null);
});

test("subagent lines: status, name, what it does, age", () => {
  const lines = subagentLines([sub("Explore", "working", { summary: "finding imports", since: NOW - 60_000 }), sub("reviewer", "done", { summary: "2 notes", since: NOW - 3 * MIN })], NOW);
  assert.deepEqual(lines, [
    { id: "Explore", status: "working", name: "Explore", summary: "finding imports", age: "1m", terminal: null },
    { id: "reviewer", status: "done", name: "reviewer", summary: "2 notes", age: "3m", terminal: null },
  ]);
});
