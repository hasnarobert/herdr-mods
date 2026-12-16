// A Codex agent's card (the user's ask, 2026-12-16): the same model row as Claude's, from what Codex
// gives its status line. The user's Codex status line keeps it per Codex process in
// ~/.local/state/codex-statusline/<pid>.json ({ pid, at, state }); the card finds it by the
// terminal's foreground process. Colours go by how capable the model is, not by its maker.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register(new URL("./harness/loader.js", import.meta.url));
const { CardData } = await import("../cards/data.js");
const { parseCodexStatus, modelColor, modelLabel, modelRow } = await import("../cards/model.js");
const { isCodex, isClaude } = await import("../cards/card.js");

const HOME = "/home/someone";
const DIR = `${HOME}/.local/state/codex-statusline`;
const saved = (model, effort, context, pid = 5151) => JSON.stringify({ pid, at: 1, state: {
  thread: { id: "th-1", model: { display_name: model, id: model.toLowerCase(), provider: "openai", reasoning_level: effort }, usage: { context } },
  account: { rate_limits: [] },
} });

test("modelColor: a GPT model's colour is its tier, as Claude's (Astra, Sol, Terra, Luna)", () => {
  assert.equal(modelColor("GPT-6.3-Astra"), "#ff5cf0", "the most capable: as Fable");
  assert.equal(modelColor("GPT-6.2-Sol"), "#7aa2f7", "the go-to one: as Opus");
  assert.equal(modelColor("GPT-6.1 Terra"), "#2ac3de", "efficient: as Sonnet");
  assert.equal(modelColor("GPT-6-Luna"), "#c0caf5", "fast and affordable: as Haiku");
  assert.equal(modelColor("GPT-Reserve"), null, "no known tier: grey");
  assert.equal(modelColor("Codex Auto Review"), null);
  assert.equal(modelColor("GPT-Solaris"), null, "the family is a whole word");
});

test("parseCodexStatus: the model, its effort and the context without decimals", () => {
  assert.deepEqual(parseCodexStatus(saved("GPT-6.2-Sol", "xhigh", { used_percentage: 23.6, used_tokens: 109000, context_window_size: 463000 })),
    { model: "GPT-6.2-Sol", effort: "xhigh", context: 23 });
  assert.deepEqual(parseCodexStatus(saved("GPT-6.2-Sol", "xhigh", { used_tokens: 46300, context_window_size: 463000 })),
    { model: "GPT-6.2-Sol", effort: "xhigh", context: 10 }, "no percentage: from the tokens");
  assert.deepEqual(parseCodexStatus(saved("GPT-6.3-Astra", undefined, {})), { model: "GPT-6.3-Astra", effort: null, context: null }, "before the first turn");
  assert.equal(parseCodexStatus("not json"), null);
  assert.equal(parseCodexStatus(null), null);
  assert.equal(parseCodexStatus(JSON.stringify({ pid: 1, state: { thread: {} } })), null, "no model, no row");
});

test("the model row reads the same for Codex: model in its tier's colour, effort, ctx", () => {
  const row = modelRow({ model: "GPT-6.2-Sol", effort: "xhigh", context: 23 });
  assert.equal(row.lead, "Sol 6.2", "the family, then the version");
  assert.equal(row.tint, "#7aa2f7");
  assert.equal(row.suffix, "· xhigh");
  assert.deepEqual(row.tag.parts.map((p) => p.text), ["ctx ", "23%"]);
});

test("a Codex pane is told by what it reports (app codex), and isn't Claude", () => {
  assert.equal(isCodex({ app: "codex" }), true);
  assert.equal(isCodex({ app: null, program: { key: "codex" } }), true, "before it reports");
  assert.equal(isCodex({ app: "claude-code" }), false);
  assert.equal(isClaude({ app: "codex" }), false);
});

// The terminal t9 runs Codex as pid 5151.
function world() {
  const w = { files: {}, execs: [], notified: 0 };
  globalThis.__herdr = {
    home: () => HOME, appHome: () => `${HOME}/.config/herdr-app`, terminals: () => [],
    readTextFile: async (p) => w.files[p] ?? null,
    exec: async (program, args = []) => {
      w.execs.push([program, ...args]);
      if (program === "hc" && args[0] === "get") return { code: 0, stdout: JSON.stringify({ foreground: { pid: 5151 } }), stderr: "" };
      return { code: 1, stdout: "", stderr: "" };
    },
  };
  w.cx = { notify() { w.notified++; }, spawn(fn) { Promise.resolve().then(() => fn(w.cx)); } };
  w.drain = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  return w;
}
const card = { tab: { id: "tab-c", name: "Codex" }, pane: { terminal: "t9", status: "idle", app: "codex" }, claude: false, codex: true, on: null, cwd: null };

test("a Codex card shows its model row from its process's saved status line, and no Claude helper runs", async () => {
  const w = world(), data = new CardData();
  w.files[`${DIR}/5151.json`] = saved("GPT-6.2-Sol", "xhigh", { used_percentage: 23.6 });
  data.tick(w.cx, [card]);
  await w.drain();
  assert.deepEqual(data.dataFor(card).model, { model: "GPT-6.2-Sol", effort: "xhigh", context: 23 });
  assert.equal(data.dataFor(card).agent, null, "no Claude todos or subagents for Codex");
  assert.ok(!w.execs.some((e) => e[0] === "sh"), "agent-state.sh is Claude's: not run for Codex");
});

test("a Codex status line write re-reads that card's model at once (a /model shows now)", async () => {
  const w = world(), data = new CardData();
  w.files[`${DIR}/5151.json`] = saved("GPT-6.2-Sol", "xhigh", {});
  data.tick(w.cx, [card]);
  await w.drain();
  w.files[`${DIR}/5151.json`] = saved("GPT-6.3-Astra", "high", {});
  data.codexWrote(w.cx, [`${DIR}/5151.json`]);
  await w.drain();
  assert.deepEqual(data.dataFor(card).model, { model: "GPT-6.3-Astra", effort: "high", context: null });
  const before = w.notified;
  data.codexWrote(w.cx, [`${DIR}/777.json`]); // another Codex's write
  await w.drain();
  assert.equal(w.notified, before, "nothing to redraw");
});

test("the sidebar watches the Codex status-line folder too, so Codex cards' model rows follow it", async () => {
  const { harness } = await import("./harness/index.js");
  const h = harness();
  await h.start();
  await h.drain();
  assert.ok((h.state.watched ?? []).includes("/home/someone/.local/state/codex-statusline"));
});

test("modelLabel: a GPT model as its family then its version (Sol 6.2), any other name as it is", () => {
  for (const [name, label] of [
    ["GPT-6.2-Sol", "Sol 6.2"], ["GPT-6.3-Astra", "Astra 6.3"], ["GPT-6.1 Terra", "Terra 6.1"],
    ["GPT-5.6-Luna", "Luna 5.6"], ["GPT-6-Astra", "Astra 6"],
    ["GPT-Reserve", "GPT-Reserve"], ["Codex Auto Review", "Codex Auto Review"], ["Opus 5.5", "Opus 5.5"],
  ]) assert.equal(modelLabel(name), label, name);
  assert.equal(modelLabel(null), null);
});
