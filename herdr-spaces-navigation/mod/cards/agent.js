// The agent's own work on its card: the todo row and the subagents row. Pure (no herdr import),
// so node can test it.
//
// For a Claude Code agent on this computer, helpers/agent-state.sh prints:
//   @session <id> <profile folder> <cwd>
//   @transcript <session file>
//   @task <task file's JSON>                       one per file in <profile>/tasks/<id>/
//   @sub <agent id> <jsonl mtime s> <meta birth s> <meta JSON>   one per subagents/agent-*.meta.json
// A running subagent's meta has no "finished"; Claude writes "finished": true when it ends.
// When the tasks folder is empty (Claude may clear a finished list), replayTasks rebuilds the list
// from the session file's TaskCreate / TaskUpdate / TodoWrite lines.

import { age } from "./time.js";

const RECENT = 15 * 60_000; // finished subagents stay this long
const SILENT = 10 * 60_000; // a running one with no write for this long has stopped

/** The session's tasks and recent subagents, or null without a session. */
export function parseAgentState(text, now) {
  let s = null;
  const tasks = [], subs = [];
  for (const line of String(text ?? "").split("\n")) {
    if (line.startsWith("@session ")) {
      const [sessionId, profile, ...cwd] = line.slice(9).split(" ");
      s = { sessionId, profile, cwd: cwd.join(" "), transcript: null };
    } else if (line.startsWith("@transcript ")) { if (s) s.transcript = line.slice(12); }
    else if (line.startsWith("@task ")) { try { tasks.push(JSON.parse(line.slice(6))); } catch {} }
    else if (line.startsWith("@sub ")) {
      const m = /^@sub (\S+) (\d+) (\d+) (.*)$/.exec(line);
      if (!m) continue;
      let meta;
      try { meta = JSON.parse(m[4]); } catch { continue; }
      const wrote = Number(m[2]) * 1000, born = Number(m[3]) * 1000;
      const status = meta.finished ? "done" : now - wrote > SILENT ? "idle" : "working";
      // Finished a while ago, or silent for an hour: no longer part of what the agent is doing.
      if ((status === "done" && now - wrote > RECENT) || (status === "idle" && now - wrote > 4 * RECENT)) continue;
      subs.push({ id: m[1], name: meta.agentType ?? "agent", summary: meta.description ?? "", status, since: status === "working" ? born : wrote, born, terminal: null });
    }
  }
  if (!s) return null;
  s.tasks = tasks.length ? tasks.map(clean).sort((a, b) => Number(a.id) - Number(b.id) || String(a.id).localeCompare(String(b.id))) : null;
  s.subs = subs.sort((a, b) => a.born - b.born);
  return s;
}

const clean = (t) => ({ id: String(t.id), subject: t.subject ?? t.content ?? "", activeForm: t.activeForm ?? t.subject ?? t.content ?? "", status: t.status ?? "pending" });

const text = (content) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((c) => c?.text ?? "").join("") : "");

/** The latest task list, from the session file's task lines (oldest first). */
export function replayTasks(lines) {
  let tasks = new Map();
  const asked = new Map(); // tool_use id -> TaskCreate input, until its result names the id
  for (const line of lines) {
    let d;
    try { d = JSON.parse(line); } catch { continue; }
    for (const b of Array.isArray(d?.message?.content) ? d.message.content : []) {
      if (b?.type === "tool_use" && b.name === "TaskCreate") asked.set(b.id, b.input ?? {});
      else if (b?.type === "tool_use" && b.name === "TaskUpdate") {
        const t = tasks.get(String(b.input?.taskId));
        if (!t) continue;
        if (b.input.status === "deleted") { tasks.delete(t.id); continue; }
        for (const k of ["status", "subject", "activeForm"]) if (b.input[k]) t[k] = b.input[k];
      } else if (b?.type === "tool_use" && b.name === "TodoWrite") {
        tasks = new Map((b.input?.todos ?? []).map((x, i) => [String(i + 1), clean({ ...x, id: i + 1 })]));
      } else if (b?.type === "tool_result" && asked.has(b.tool_use_id)) {
        const m = /Task #(\S+?) created/.exec(text(b.content));
        const input = asked.get(b.tool_use_id);
        asked.delete(b.tool_use_id);
        if (!m) continue;
        // A list made after the last one was all done starts over.
        if (tasks.size && [...tasks.values()].every((t) => t.status === "completed")) tasks = new Map();
        tasks.set(m[1], clean({ ...input, id: m[1], status: "pending" }));
      }
    }
  }
  return [...tasks.values()];
}

/** The todo row: the item in hand (else the next to do), done/total, a progress bar. */
export function todoRow(tasks) {
  if (!tasks?.length) return null;
  const done = tasks.filter((t) => t.status === "completed").length, total = tasks.length;
  const full = done === total;
  const now = tasks.find((t) => t.status === "in_progress") ?? tasks.find((t) => t.status !== "completed");
  return {
    kind: "todo", icon: "todo", iconTone: "muted", prefix: null, suffix: null,
    lead: full ? `All ${total} done` : now.subject,
    tag: { tone: full ? "green" : "muted", parts: [{ text: `${done}/${total}` }] },
    progress: done / total, full, items: tasks,
  };
}

/** The subagents row: how many, and the most urgent state among them. */
export function subagentsRow(subs) {
  if (!subs?.length) return null;
  const n = (s) => subs.filter((x) => x.status === s).length;
  const tag = n("blocked") ? { tone: "red", parts: [{ text: `${n("blocked")} needs you` }] }
    : n("working") ? { tone: "yellow", parts: [{ text: `${n("working")} working` }] }
    : { tone: "blue", parts: [{ text: "done" }] };
  return { kind: "subs", icon: "subs", iconTone: "muted", prefix: null, suffix: null, lead: `${subs.length} subagent${subs.length === 1 ? "" : "s"}`, tag, subs };
}

/** One line per subagent, for the unfolded row. */
export function subagentLines(subs, now) {
  return subs.map((x) => ({ id: x.id, status: x.status, name: x.name, summary: x.summary, age: age(now - x.since), terminal: x.terminal ?? null }));
}
