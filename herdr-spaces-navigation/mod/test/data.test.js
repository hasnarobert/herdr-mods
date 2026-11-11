// Tests for cards/data.js's model row timing: a Claude card's model, effort and context follow the
// session's status line as it writes (the sidebar watches its folder), not the 3 s / 20 s looks.
// Herdr is stood in for (harness/stubs.js): hc, helpers/agent-state.sh and the files are a small
// world each test sets up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register(new URL("./harness/loader.js", import.meta.url));
const { CardData } = await import("../cards/data.js");

const HOME = "/home/someone";
const DIR = `${HOME}/.local/state/claude-statusline`;
const FILE = (id) => `${DIR}/${id}.json`;
const status = (model, effort, pct, id = "sess-w") => JSON.stringify({ session_id: id, model: { id: "x", display_name: model }, effort: { level: effort }, context_window: { used_percentage: pct } });

// The terminal t9 runs pid 4242. `sessions[pid]` is its Claude session once Claude is up.
function world() {
  const w = { files: {}, sessions: {}, execs: [], hold: null, notified: 0 };
  const agentState = (pid) => (w.sessions[pid] ? { code: 0, stdout: `@session ${w.sessions[pid]} ${HOME}/.claude-<work> /work/x\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" });
  globalThis.__herdr = {
    home: () => HOME, appHome: () => `${HOME}/.config/herdr-app`, terminals: () => [],
    readTextFile: async (p) => w.files[p] ?? null,
    exec: async (program, args = []) => {
      w.execs.push([program, ...args]);
      if (program === "hc" && args[0] === "get") return { code: 0, stdout: JSON.stringify({ foreground: { pid: 4242 } }), stderr: "" };
      if (program === "sh" && args[0].endsWith("/agent-state.sh")) {
        const reply = agentState(args[1]); // what Claude had written when asked
        return w.hold ? w.hold.then(() => reply) : reply;
      }
      return { code: 1, stdout: "", stderr: "" };
    },
  };
  w.cx = { notify() { w.notified++; }, spawn(fn) { Promise.resolve().then(() => fn(w.cx)); } };
  w.drain = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  w.up = (id = "sess-w") => { w.sessions[4242] = id; w.files[FILE(id)] = status("Sonnet 5.5", "high", 42, id); };
  w.runs = () => w.execs.filter((e) => e[0] === "sh").length;
  return w;
}
const card = { tab: { id: "tab-1", name: "Claude Code" }, pane: { terminal: "t9", status: "idle" }, claude: true, on: null, cwd: null };
const modelOf = (data) => data.dataFor(card).model;

test("a fresh card shows the model at Claude's first status line write, not at the 20 s look", async () => {
  const w = world(), data = new CardData();
  data.tick(w.cx, [card]); // the card shows as Claude starts: no session yet
  await w.drain();
  assert.equal(modelOf(data), null);
  w.up(); // its session file (0.3 s in), then its status line's first write (0.6 s)
  data.statusWrote(w.cx, [FILE("sess-w")]);
  data.tick(w.cx, [card]);
  await w.drain();
  assert.deepEqual(modelOf(data), { model: "Sonnet 5.5", effort: "high", context: 42 });
});

test("a card whose session is known before its status line wrote shows the model at that write", async () => {
  const w = world(), data = new CardData();
  w.sessions[4242] = "sess-w"; // the session file is there, the status line hasn't written yet
  data.tick(w.cx, [card]);
  await w.drain();
  assert.equal(modelOf(data), null);
  w.files[FILE("sess-w")] = status("Sonnet 5.5", "high", 42);
  data.statusWrote(w.cx, [FILE("sess-w")]);
  await w.drain();
  assert.deepEqual(modelOf(data), { model: "Sonnet 5.5", effort: "high", context: 42 });
});

test("a model or effort change shows on the card at the status line's write, reading only that file", async () => {
  const w = world(), data = new CardData();
  w.up();
  data.tick(w.cx, [card]);
  await w.drain();
  const runs = w.runs(), seen = w.notified;
  w.files[FILE("sess-w")] = status("Opus 5.5", "max", 43);
  data.statusWrote(w.cx, [FILE("sess-w")]);
  await w.drain();
  assert.deepEqual(modelOf(data), { model: "Opus 5.5", effort: "max", context: 43 });
  assert.equal(w.notified, seen + 1, "the sidebar redraws");
  assert.equal(w.runs(), runs, "no helper runs for it");
});

test("a /clear (a new session in the same Claude) shows the new session's numbers at its first write", async () => {
  const w = world(), data = new CardData();
  w.up();
  data.tick(w.cx, [card]);
  await w.drain();
  w.sessions[4242] = "sess-w2";
  w.files[FILE("sess-w2")] = status("Sonnet 5.5", "high", 0, "sess-w2");
  data.statusWrote(w.cx, [FILE("sess-w2")]);
  data.tick(w.cx, [card]);
  await w.drain();
  assert.equal(modelOf(data).context, 0);
});

test("status lines rewriting with nothing new run no helper and redraw nothing", async () => {
  const w = world(), data = new CardData();
  w.up();
  data.tick(w.cx, [card]);
  await w.drain();
  data.statusWrote(w.cx, [FILE("sess-o")]); // another session's first write since the sidebar started
  data.tick(w.cx, [card]);
  await w.drain();
  const runs = w.runs(), seen = w.notified;
  for (let i = 0; i < 3; i++) { data.statusWrote(w.cx, [FILE("sess-o"), FILE("sess-w")]); data.tick(w.cx, [card]); await w.drain(); }
  assert.equal(w.runs(), runs, "each session rewrites every 10 s: nothing to look up");
  assert.equal(w.notified, seen, "same numbers, no redraw");
});

test("the first write landing while the agent is being looked at gets it looked at again", async () => {
  const w = world(), data = new CardData();
  let release;
  w.hold = new Promise((r) => (release = r));
  data.tick(w.cx, [card]); // asks agent-state.sh before Claude is up
  await w.drain();
  w.hold = null;
  w.up();
  data.statusWrote(w.cx, [FILE("sess-w")]);
  release();
  await w.drain();
  data.tick(w.cx, [card]);
  await w.drain();
  assert.deepEqual(modelOf(data), { model: "Sonnet 5.5", effort: "high", context: 42 });
});
