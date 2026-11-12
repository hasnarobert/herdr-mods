// The focused Claude session on the bar: what its status line said (model, effort, context), the
// models its account offers, what gets typed, and how the typist (helpers/type-into.py) is run and read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStatus, parseModels, modelMenu, effortLevels, controlView, controlWidth, modelColor, blockedReason, statusIds, COMMANDS, COMPACT_KEEP_PROMPT, TYPIST, typistArgs, typistResult, typistNote } from "../lib/claude-session.js";

// As Claude Code hands it to the status line (2.1.318), trimmed to what matters.
const STATUS = JSON.stringify({
  session_id: "4f9948a7-6b84-4d21-b4e9-4f3d2b9d72b3",
  model: { id: "claude-opus-5-5", display_name: "Opus 5.5" },
  effort: { level: "xhigh" },
  context_window: { total_input_tokens: 349427, context_window_size: 1000000, used_percentage: 35, remaining_percentage: 65 },
});

// The CLI's initialize reply, as the helper prints it.
const MODELS = JSON.stringify({ type: "control_response", response: { subtype: "success", response: { models: [
  { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)", description: "Opus 5.5 · Best for everyday, complex tasks", supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
  { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", description: "For complex work and everyday tasks", supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
  { value: "fable", resolvedModel: "claude-fable-5-1", displayName: "Fable 5.1", description: "For your toughest challenges", supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet 5.5", description: "Most efficient for simpler tasks", supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
  { value: "claude-haiku-4-5-20251001", resolvedModel: "claude-haiku-4-5-20251001", displayName: "Haiku 4.5", description: "Fastest for quick answers" },
  { value: "claude-opus-4-6", resolvedModel: "claude-opus-4-6", displayName: "Opus 4.6", description: "Best for everyday, complex tasks", supportedEffortLevels: ["low", "medium", "high", "max"] },
] } } });

test("parseStatus: the model, effort and context the status line was given", () => {
  assert.deepEqual(parseStatus(STATUS), { sessionId: "4f9948a7-6b84-4d21-b4e9-4f3d2b9d72b3", model: "Opus 5.5", modelId: "claude-opus-5-5", effort: "xhigh", context: 35, contextTokens: 349427, contextSize: 1000000 });
});

test("parseStatus: the context-size note comes off the name, as the status line itself does", () => {
  const s = parseStatus(JSON.stringify({ session_id: "a", model: { id: "claude-opus-5-5[1m]", display_name: "Opus 5.5 (1M context)" } }));
  assert.deepEqual([s.model, s.modelId, s.effort, s.context, s.contextTokens, s.contextSize], ["Opus 5.5", "claude-opus-5-5", null, null, null, null]);
});

test("parseStatus: nothing usable is null", () => {
  for (const text of [null, "", "not json", "{}", '{"session_id":"a"}']) assert.equal(parseStatus(text), null, String(text));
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

test("parseModels: each model once, by what /model takes, with its effort levels", () => {
  const m = parseModels(MODELS);
  assert.deepEqual(m.map((x) => [x.value, x.name, x.modelId, x.older]), [
    ["opus", "Opus 5.5", "claude-opus-5-5", false],
    ["fable", "Fable 5.1", "claude-fable-5-1", false],
    ["sonnet", "Sonnet 5.5", "claude-sonnet-5-5", false],
    ["claude-haiku-4-5-20251001", "Haiku 4.5", "claude-haiku-4-5-20251001", true],
    ["claude-opus-4-6", "Opus 4.6", "claude-opus-4-6", true],
  ], "the 'default' entry repeats Opus 5.5, so it goes");
  assert.deepEqual(m[4].efforts, ["low", "medium", "high", "max"]);
  assert.deepEqual(m[3].efforts, [], "a model without effort levels");
});

test("parseModels: no reply or an error is null", () => {
  assert.equal(parseModels(""), null);
  assert.equal(parseModels('{"type":"control_response","response":{"subtype":"error","error":"x"}}'), null);
});

test("modelMenu: the current models first, older ones apart, the one in use checked", () => {
  const { main, older } = modelMenu(parseModels(MODELS), "claude-opus-5-5");
  assert.deepEqual(main.map((m) => [m.value, m.current]), [["opus", true], ["fable", false], ["sonnet", false]]);
  assert.deepEqual(older.map((m) => [m.value, m.current]), [["claude-haiku-4-5-20251001", false], ["claude-opus-4-6", false]]);
});

test("effortLevels: the levels the model in use supports, the current one checked", () => {
  const models = parseModels(MODELS);
  assert.deepEqual(effortLevels(models, "claude-opus-5-5", "xhigh").map((e) => [e.level, e.current]),
    [["low", false], ["medium", false], ["high", false], ["xhigh", true], ["max", false]]);
  assert.deepEqual(effortLevels(models, "claude-opus-4-6", "high").map((e) => e.level), ["low", "medium", "high", "max"]);
  assert.deepEqual(effortLevels(models, "claude-haiku-4-5-20251001", null), []);
});

test("effortLevels: models not known yet still offer the usual levels", () => {
  assert.deepEqual(effortLevels(null, "claude-opus-5-5", "high").map((e) => e.level), ["low", "medium", "high", "xhigh", "max"]);
});

test("the commands typed into the session", () => {
  assert.equal(COMMANDS.model("sonnet"), "/model sonnet");
  assert.equal(COMMANDS.effort("high"), "/effort high");
  assert.equal(COMMANDS.compact(), "/compact");
  assert.equal(COMMANDS.compactKeep(), `/compact ${COMPACT_KEEP_PROMPT}`);
});

test("the keep-the-work prompt is the one agreed on, on one line", () => {
  assert.equal(COMPACT_KEEP_PROMPT, "Focus the summary on the work, not the path to it. Keep: the goal and the user's requirements, preferences and decisions (verbatim where wording matters); the problem and its root cause; the solution as it stands now: files changed, key code, commands and config, and why this approach was chosen; facts learned that still hold (how the system behaves, constraints, gotchas); what was verified and how; open questions and next steps. Drop: individual tool calls and their raw output, file contents that can be re-read, failed attempts and dead ends, superseded plans, and back-and-forth that changed nothing. For each approach that was ruled out, keep one line saying what it was and why it failed, so it is not tried again.");
  assert.doesNotMatch(COMPACT_KEEP_PROMPT, /\n/);
});

// The Spaces cards' model colours (herdr-spaces-navigation cards/model.js), so a model looks the
// same on the bar as on its card: one per family, any version.
test("modelColor: one colour per model family, whatever the version, as on the Spaces cards", () => {
  assert.equal(modelColor("Fable 5.2"), "#ff5cf0");
  assert.equal(modelColor("Fable 5.1"), "#ff5cf0");
  assert.equal(modelColor("Opus 5.5"), "#7aa2f7");
  assert.equal(modelColor("Sonnet 5.5"), "#2ac3de");
  assert.equal(modelColor("Haiku 5.5"), "#c0caf5");
  assert.equal(modelColor("fable 6"), "#ff5cf0", "any case");
  assert.equal(modelColor("Mythos 1"), null, "no known family: no colour");
  assert.equal(modelColor("Opusculum 2"), null, "the family is a whole word");
  assert.equal(modelColor(null), null);
});

test("controlView: a model of no known family has no colour", () => {
  assert.equal(controlView({ ...parseStatus(STATUS), model: "Mythos 1" }).modelColor, null);
  assert.equal(controlView({ ...parseStatus(STATUS), model: "Fable 5.2" }).modelColor, "#ff5cf0");
});

test("controlView: what the bar shows, the context coloured like the status line's ctx", () => {
  assert.deepEqual(controlView(parseStatus(STATUS)), { model: "Opus 5.5", modelColor: "#7aa2f7", effort: "xhigh", context: "ctx 35%", level: "ok" });
  const full = { ...parseStatus(STATUS), context: 92, effort: null };
  assert.deepEqual(controlView(full), { model: "Opus 5.5", modelColor: "#7aa2f7", effort: null, context: "ctx 92%", level: "hot" });
  assert.equal(controlView({ ...full, context: null }).context, "ctx —");
  assert.equal(controlView(null), null);
});

test("controlView: ctx coloured as the status line colours it: yellow from 50%, red from 80%", () => {
  const at = (context) => controlView({ ...parseStatus(STATUS), context }).level;
  assert.deepEqual([at(18), at(49), at(50), at(79), at(80), at(92)], ["ok", "ok", "warn", "warn", "hot", "hot"]);
});

test("parseStatus: the context percent drops its decimals, as the status line does (49.7 is 49, green)", () => {
  const status = (pct) => parseStatus(JSON.stringify({ ...JSON.parse(STATUS), context_window: { used_percentage: pct } }));
  assert.equal(status(49.7).context, 49);
  assert.equal(controlView(status(49.7)).level, "ok");
  assert.equal(controlView(status(79.9)).context, "ctx 79%");
  assert.equal(status(18).context, 18);
});

test("controlWidth: room for each part, nothing for no session", () => {
  const v = controlView(parseStatus(STATUS));
  assert.ok(controlWidth(v) > controlWidth({ ...v, effort: null }));
  assert.equal(controlWidth(null), 0);
});

// Checked on a throwaway session (2.1.319): /model and /effort typed while Claude works are taken at
// once and apply from its next request; the answer in progress finishes as it began.
test("blockedReason: model and effort can change while Claude works, as in its own prompt box", () => {
  for (const status of ["idle", "done", "working"]) assert.equal(blockedReason(status, "switch"), null, status);
});

test("blockedReason: compaction waits until Claude stops", () => {
  for (const status of ["idle", "done"]) assert.equal(blockedReason(status, "compact"), null, status);
  assert.match(blockedReason("working", "compact"), /stops working/);
});

test("blockedReason: while Claude asks something, nothing is typed (it would answer the question)", () => {
  for (const kind of ["switch", "compact"]) assert.match(blockedReason("blocked", kind), /asking you something/);
  assert.match(blockedReason(undefined, "switch"), /isn't reporting/);
});

// ---- the typist: helpers/type-into.py, run once per click (test/type-into.test.js tries it itself) ----

test("typistArgs: Python isolated, the helper, then the click: terminal, text, kind, the model to confirm, the defaults to put back", () => {
  assert.equal(TYPIST, "helpers/type-into.py");
  assert.deepEqual(typistArgs("/mods/usage-limits/helpers/type-into.py", { terminal: "t9", text: "/model sonnet", kind: "switch", confirm: "Sonnet 5.5", settings: "/home/someone/.claude/settings.json" }),
    ["-I", "/mods/usage-limits/helpers/type-into.py", "--terminal", "t9", "--text", "/model sonnet", "--kind", "switch", "--confirm", "Sonnet 5.5", "--settings", "/home/someone/.claude/settings.json"]);
  assert.deepEqual(typistArgs("h.py", { terminal: "t9", text: "/compact", kind: "compact" }), ["-I", "h.py", "--terminal", "t9", "--text", "/compact", "--kind", "compact"], "nothing to confirm or put back");
});

test("typistResult: its JSON line, or that it crashed (the last line it wrote)", () => {
  assert.deepEqual(typistResult({ code: 0, stdout: '{"ok": true, "shown": true, "confirmed": false, "defaults": null, "ms": {}}\n' }), { ok: true, shown: true, confirmed: false, defaults: null, ms: {} });
  assert.deepEqual(typistResult({ code: 0, stdout: 'warning: x\n{"ok": false, "reason": "draft", "message": "m"}\n' }), { ok: false, reason: "draft", message: "m" });
  assert.deepEqual(typistResult({ code: 1, stdout: "", stderr: "Traceback (most recent call last):\n  File x\nModuleNotFoundError: No module named pty\n" }),
    { ok: false, reason: "crash", message: "ModuleNotFoundError: No module named pty" });
  assert.deepEqual(typistResult({ code: 127, stdout: "", stderr: "" }), { ok: false, reason: "crash", message: "python3 exited with 127" });
});

test("typistNote: nothing to say when the change went in and the defaults are back; otherwise why not", () => {
  assert.equal(typistNote({ ok: true, shown: true, confirmed: true, defaults: { restored: true } }), null);
  assert.equal(typistNote({ ok: true, shown: true, defaults: { restored: false, reason: "unchanged" } }), null, "Claude saved nothing new");
  assert.equal(typistNote({ ok: true, shown: true, defaults: null }), null, "a compaction");
  const slow = typistNote({ ok: true, shown: false, defaults: null });
  assert.deepEqual([slow.level, slow.title], ["info", "Typed, but Claude hasn't shown it yet"]);
  const kept = typistNote({ ok: true, shown: true, defaults: { restored: false, error: "EACCES" } });
  assert.deepEqual([kept.level, kept.title], ["warning", "Your saved default wasn't put back"]);
  assert.match(kept.body, /EACCES/);
});

test("typistNote: each refusal in its own words", () => {
  const blocked = typistNote({ ok: false, reason: "blocked", message: "Compaction waits until Claude stops working." });
  assert.deepEqual(blocked, { title: "Not typed", body: "Compaction waits until Claude stops working.", level: "warning" });
  const draft = typistNote({ ok: false, reason: "draft", message: "There's text in Claude's box and a prompt stashed already, so nothing was typed." });
  assert.deepEqual([draft.level, draft.title, draft.body], ["warning", "Clear Claude's prompt first", "There's text in Claude's box and a prompt stashed already, so nothing was typed."]);
  assert.deepEqual(typistNote({ ok: false, reason: "unknown", message: "m" }).title, "Claude isn't at its prompt");
  assert.deepEqual(typistNote({ ok: false, reason: "gone", message: "t9 isn't a live terminal any more." }).title, "That session is gone");
  for (const reason of ["attach", "core", "crash"]) {
    const n = typistNote({ ok: false, reason, message: "hc: no such terminal" });
    assert.deepEqual([n.level, n.title, n.body], ["error", "Couldn't type into the session", "hc: no such terminal"], reason);
  }
});
