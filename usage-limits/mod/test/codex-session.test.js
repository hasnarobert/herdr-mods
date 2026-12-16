// lib/codex-session.js: the focused Codex session on the bar. What its status-line provider saved
// (~/.local/state/codex-statusline/<pid>.json), the models Codex lists (~/.codex/models_cache.json),
// the effort a model switch keeps, why a menu can't type, and how the typist is run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HERE } from "./_util.js";
import { CODEX_TYPIST, codexBlockedReason, codexEffortFor, codexPids, codexTypistArgs, parseCodexModels, parseCodexStatus } from "../lib/codex-session.js";
import { controlView, modelColor, modelLabel, modelMenu, effortLevels, typistNote } from "../lib/claude-session.js";

const fixture = (name) => readFileSync(join(HERE, "fixtures", name), "utf8");
const STATUS = JSON.parse(fixture("codex-status.json"));
const withThread = (change) => JSON.stringify({ ...STATUS, state: { ...STATUS.state, thread: change(structuredClone(STATUS.state.thread)) } });

test("parseCodexStatus: the status the bar shows, in the same shape as a Claude session's", () => {
  assert.deepEqual(parseCodexStatus(fixture("codex-status.json")), {
    sessionId: "0f3c2a10-5b7e-4c1d-9e21-7a4b8c6d2e90", model: "GPT-6.2-Sol", modelId: "gpt-6.2-sol", effort: "high",
    context: 4, contextTokens: 22859, contextSize: 475000,
  });
});

test("parseCodexStatus: context from tokens when Codex gives no percent; none before the first turn", () => {
  const tokens = parseCodexStatus(withThread((t) => { delete t.usage.context.used_percentage; return t; }));
  assert.equal(tokens.context, 4, "22859 of 475000, decimals dropped");
  const fresh = parseCodexStatus(withThread((t) => { t.usage.context = {}; return t; }));
  assert.deepEqual([fresh.context, fresh.contextTokens, fresh.contextSize], [null, null, null]);
});

test("parseCodexStatus: no effort reported, no model, or not JSON", () => {
  assert.equal(parseCodexStatus(withThread((t) => { delete t.model.reasoning_level; return t; })).effort, null);
  assert.equal(parseCodexStatus(withThread((t) => { delete t.model; return t; })), null);
  assert.equal(parseCodexStatus("{half"), null);
  assert.equal(parseCodexStatus(null), null);
});

test("codexPids: the Codex processes whose status was written, each once; null for the folder itself", () => {
  const dir = "/home/me/.local/state/codex-statusline";
  assert.deepEqual(codexPids([`${dir}/5151.json`, `${dir}/5151.json.tmp`, `${dir}/77.json`, `${dir}/5151.json`, "/elsewhere/9.json"], dir), [5151, 77]);
  assert.equal(codexPids([dir], dir), null);
  assert.deepEqual(codexPids([], dir), []);
});

test("parseCodexModels: the models Codex lists, in its order, hidden ones left out, older ones marked", () => {
  const models = parseCodexModels(fixture("codex-models-cache.json"));
  assert.deepEqual(models.map((m) => m.name), ["GPT-6.3-Astra", "GPT-6.2-Astra", "GPT-6.2-Sol", "GPT-6.1 Terra", "GPT-6.1-Sol", "GPT-6-Astra", "GPT-6-Sol", "GPT-6-Luna", "GPT-5.6-Luna"]);
  assert.deepEqual(models.filter((m) => m.older).map((m) => m.name), ["GPT-6.2-Astra", "GPT-6.1-Sol", "GPT-6-Astra", "GPT-6-Sol", "GPT-5.6-Luna"],
    "Codex's own words: \"Previous generation …\" and \"Legacy …\"");
  assert.deepEqual(models[0], {
    value: "gpt-6.3-astra", name: "GPT-6.3-Astra", description: "Our most capable and intuitive model.", modelId: "gpt-6.3-astra",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"], defaultEffort: "low", older: false,
  });
  assert.equal(parseCodexModels("not json"), null);
  assert.equal(parseCodexModels(JSON.stringify({ models: "x" })), null);
});

test("the model and effort menus take Codex's models as they take Claude's", () => {
  const models = parseCodexModels(fixture("codex-models-cache.json"));
  const { main, older } = modelMenu(models, "gpt-6.2-sol");
  assert.deepEqual(main.filter((m) => m.current).map((m) => m.name), ["GPT-6.2-Sol"]);
  assert.equal(older.length, 5);
  assert.deepEqual(effortLevels(models, "gpt-6-luna", "max").map((e) => e.level), ["low", "medium", "high", "xhigh", "max"]);
});

test("codexEffortFor: a model switch keeps the effort if the new model offers it, else takes its default", () => {
  const models = parseCodexModels(fixture("codex-models-cache.json"));
  assert.equal(codexEffortFor(models, "GPT-6.3-Astra", "xhigh"), "xhigh");
  assert.equal(codexEffortFor(models, "GPT-6-Luna", "ultra"), "medium", "Luna has no Ultra: its default");
  assert.equal(codexEffortFor(models, "GPT-6-Luna", null), "medium");
  assert.equal(codexEffortFor(null, "GPT-6-Luna", "high"), "high", "the list unknown: as it is");
});

test("codexBlockedReason: only at Codex's prompt; the same words as the typist's", () => {
  assert.equal(codexBlockedReason("idle", "switch"), null);
  assert.equal(codexBlockedReason("done", "compact"), null);
  assert.match(codexBlockedReason("working", "switch"), /Codex is working/);
  assert.match(codexBlockedReason("working", "compact"), /Codex is working/);
  assert.match(codexBlockedReason("blocked", "switch"), /Codex is asking you something/);
  assert.match(codexBlockedReason(undefined, "switch"), /isn't reporting/);
});

test("codexTypistArgs: Python isolated; a switch names the model and effort, a compaction neither", () => {
  assert.equal(CODEX_TYPIST, "helpers/codex-type.py");
  assert.deepEqual(codexTypistArgs("/m/helpers/codex-type.py", { terminal: "t9", kind: "switch", model: "GPT-6.1 Terra", effort: "low" }),
    ["-I", "/m/helpers/codex-type.py", "--terminal", "t9", "--kind", "switch", "--model", "GPT-6.1 Terra", "--effort", "low"]);
  assert.deepEqual(codexTypistArgs("/m/h.py", { terminal: "t9", kind: "compact" }), ["-I", "/m/h.py", "--terminal", "t9", "--kind", "compact"]);
});

test("typistNote: in Codex's words for a Codex session, a saved default warned about", () => {
  assert.match(typistNote({ ok: false, reason: "draft", message: "There's text in Codex's prompt." }, "Codex").title, /Clear Codex's prompt first/);
  assert.match(typistNote({ ok: false, reason: "unknown" }, "Codex").title, /Codex isn't at its prompt/);
  assert.match(typistNote({ ok: true, shown: false }, "Codex").title, /Codex hasn't shown it yet/);
  const saved = typistNote({ ok: true, shown: true, saved: true }, "Codex");
  assert.equal(saved.level, "warning");
  assert.match(saved.body, /default for new sessions/);
  assert.equal(typistNote({ ok: true, shown: true, saved: false }, "Codex"), null);
  assert.match(typistNote({ ok: false, reason: "unknown" }).title, /Claude isn't at its prompt/, "Claude's words stay the default");
});

test("modelColor: GPT models by tier as on the Spaces cards, smartest fuchsia, any version", () => {
  assert.deepEqual(["GPT-6.3-Astra", "GPT-6.2-Sol", "GPT-6.1 Terra", "GPT-5.6-Luna", "GPT-Reserve", "Codex Auto Review"].map(modelColor),
    ["#ff5cf0", "#7aa2f7", "#2ac3de", "#c0caf5", null, null]);
  assert.equal(modelColor("Fable 5.2"), "#ff5cf0", "Claude's stay");
});

test("modelLabel: a GPT model as its family then its version (Sol 6.2), any other name as it is", () => {
  for (const [name, label] of [
    ["GPT-6.2-Sol", "Sol 6.2"], ["GPT-6.3-Astra", "Astra 6.3"], ["GPT-6.1 Terra", "Terra 6.1"],
    ["GPT-5.6-Luna", "Luna 5.6"], ["GPT-6-Astra", "Astra 6"],
    ["GPT-Reserve", "GPT-Reserve"], ["Codex Auto Review", "Codex Auto Review"], ["Opus 5.5", "Opus 5.5"],
  ]) assert.equal(modelLabel(name), label, name);
  assert.equal(modelLabel(null), null);
});

test("controlView: the bar shows the short name, coloured by its family", () => {
  const v = controlView({ model: "GPT-6.2-Sol", modelId: "gpt-6.2-sol", effort: "xhigh", context: 71 });
  assert.equal(v.model, "Sol 6.2");
  assert.equal(v.modelColor, "#7aa2f7");
});
