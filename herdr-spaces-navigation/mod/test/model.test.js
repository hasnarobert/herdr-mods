// Tests for cards/model.js: the first row, the agent's model, effort and context.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseModelStatus, contextLevel, modelRow, modelColor, statusIds } from "../cards/model.js";

// What Claude Code gives the status line (~/.local/state/claude-statusline/<session>.json).
const status = (o = {}) => JSON.stringify({
  session_id: "4f9948a7", model: { id: "claude-opus-5-5[1m]", display_name: "Opus 5.5 (1M context)" },
  effort: { level: "xhigh" }, context_window: { used_percentage: 56.8, total_input_tokens: 558460, context_window_size: 1000000 }, ...o,
});

test("parseModelStatus: the model as the status line shows it, the effort, the context without decimals", () => {
  assert.deepEqual(parseModelStatus(status()), { model: "Opus 5.5", effort: "xhigh", context: 56 });
  assert.deepEqual(parseModelStatus(status({ effort: undefined, context_window: undefined })), { model: "Opus 5.5", effort: null, context: null });
  assert.equal(parseModelStatus("not json"), null);
  assert.equal(parseModelStatus(null), null);
  assert.equal(parseModelStatus(JSON.stringify({ session_id: "x" })), null);
});

test("contextLevel: the status line's rule, green below 50, yellow from 50, red from 80", () => {
  assert.equal(contextLevel(49), "ok");
  assert.equal(contextLevel(50), "warn");
  assert.equal(contextLevel(79), "warn");
  assert.equal(contextLevel(80), "hot");
});

const text = (row) => row.tag.parts.map((p) => p.text).join("");

test("model row: the model, its effort muted after it, ctx on the right in the level's colour with the word quiet", () => {
  const row = modelRow({ model: "Opus 5.5", effort: "xhigh", context: 56 });
  assert.equal(row.kind, "model");
  assert.equal(row.icon, "model");
  assert.equal(row.lead, "Opus 5.5");
  assert.equal(row.suffix, "· xhigh");
  assert.equal(text(row), "ctx 56%");
  assert.equal(row.tag.tone, "yellow");
  assert.deepEqual(row.tag.parts[0], { text: "ctx ", tone: "muted" });
  assert.equal(modelRow({ model: "Fable 5.1", effort: "max", context: 12 }).tag.tone, "green");
  assert.equal(modelRow({ model: "Fable 5.1", effort: "max", context: 91 }).tag.tone, "red");
});

// The user's colours (mockup A, Fable in fuchsia): one per family, any version, fixed whatever the theme.
test("modelColor: one colour per model family, whatever the version", () => {
  assert.equal(modelColor("Fable 5.2"), "#ff5cf0");
  assert.equal(modelColor("Fable 5.1"), "#ff5cf0");
  assert.equal(modelColor("Opus 5.5"), "#7aa2f7");
  assert.equal(modelColor("Sonnet 5.5"), "#2ac3de");
  assert.equal(modelColor("Haiku 5.5"), "#c0caf5");
  assert.equal(modelColor("fable 6"), "#ff5cf0", "any case");
});

test("modelColor: a model of no known family, or none, has no colour (it stays grey)", () => {
  assert.equal(modelColor("Mythos 1"), null);
  assert.equal(modelColor("Opusculum 2"), null, "the family is a whole word");
  assert.equal(modelColor(""), null);
  assert.equal(modelColor(null), null);
});

test("model row: tinted with its model's colour; an unknown model isn't", () => {
  assert.equal(modelRow({ model: "Fable 5.2", effort: "high", context: 3 }).tint, "#ff5cf0");
  assert.equal(modelRow({ model: "Opus 5.5", effort: "xhigh", context: 56 }).tint, "#7aa2f7");
  assert.equal(modelRow({ model: "Mythos 1", effort: null, context: null }).tint, null);
});

test("model row: no effort, no suffix; no context yet, a quiet dash", () => {
  const row = modelRow({ model: "Sonnet 5.5", effort: null, context: null });
  assert.equal(row.suffix, null);
  assert.equal(text(row), "ctx —");
  assert.equal(row.tag.tone, "muted");
  assert.equal(modelRow(null), null);
});

test("statusIds: the sessions whose status line wrote, from a folder watch's paths", () => {
  const dir = "/home/someone/.local/state/claude-statusline";
  assert.deepEqual(statusIds([`${dir}/a-1.json`, `${dir}/.a-1.4242`, `${dir}/b.json`, `${dir}/b.json`], dir), ["a-1", "b"], "save-status.sh's temporary file isn't one");
  assert.deepEqual(statusIds([], dir), []);
  assert.deepEqual(statusIds(["/elsewhere/c.json"], dir), [], "only files in the folder");
});

test("statusIds: the folder itself (Herdr's 'refresh everything') can't tell, so null", () => {
  const dir = "/home/someone/.local/state/claude-statusline";
  assert.equal(statusIds([`${dir}/a.json`, dir], dir), null);
  assert.equal(statusIds([`${dir}/`], dir), null);
});
