// helpers/type-into.py: types a command into the focused Claude session as a person at its keyboard
// would (a viewer of the terminal, through `hc attach`), right away; nothing waits for a pause, and
// nothing is held. Run against a fake herdr-core socket (harness/fake-core.js) and a fake hc
// (harness/fake-hc/), with real screens from `hc read` (fixtures/screen-*.txt).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MOD, HERE } from "./_util.js";
import { fakeCore } from "./harness/fake-core.js";

const HELPER = join(MOD, "helpers", "type-into.py");
const FAKE_HC = join(HERE, "harness", "fake-hc");
const real = (name) => readFileSync(join(HERE, "fixtures", name), "utf8");

// The helper's own functions, called in a Python process: [{ fn, args }] → results.
function py(calls) {
  const r = spawnSync("python3", ["-I", join(HERE, "harness", "py-call.py"), HELPER], { input: JSON.stringify(calls), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const one = (fn, ...args) => py([{ fn, args }])[0];

// A fake core that goes with the test, however it ends.
async function live(t, options) {
  const core = await fakeCore(options);
  t.after(() => core.close());
  return core;
}

// The helper as the bar runs it, against a fake core and the fake hc: its JSON result, plus how
// long it took and what it wrote to stderr.
async function run(core, args, { env = {}, settings = null, wait = 1 } = {}) {
  const argv = ["-I", HELPER, "--terminal", "t9", "--wait", String(wait), ...args];
  if (settings) argv.push("--settings", settings);
  const t0 = Date.now();
  const r = await new Promise((resolve) => {
    const p = spawn("python3", argv, { env: { ...process.env, PATH: `${FAKE_HC}:${process.env.PATH}`, HC_TERMINAL_SOCKET: core.path, ...env } });
    const limit = setTimeout(() => { p.kill("SIGKILL"); err += "\n(the helper ran for over 8 s and was stopped)"; }, 8000);
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => { clearTimeout(limit); resolve({ code, out, err }); });
  });
  assert.equal(r.code, 0, `exit ${r.code}: ${r.err}`);
  return { ...JSON.parse(r.out), took: Date.now() - t0, stderr: r.err };
}

// Claude Code's screen as `hc read` prints it: the conversation, then the box between two rules.
const RULE = "─".repeat(70);
const screen = (box, { stash = false, echo = [] } = {}) => ["● Done: the bar shows both accounts.", "", ...echo.map((c) => `❯ ${c}`), "",
  stash ? "                         › stashed" : "", RULE, ...(Array.isArray(box) ? box : [box]), RULE,
  "  [Personal] /home/robert/repos [Sonnet 5.5 · high] [ctx 42%]", "  ⏵⏵ auto mode on (shift+tab to cycle)"].join("\n");
const EMPTY = screen("❯ ");
const PASTE = (text) => `\x1b[200~${text}\x1b[201~`;
// Plays Claude: once the command is submitted, its echo shows in the conversation.
const echoes = (command) => (state, chunk) => { if (chunk.includes("\r")) state.screen = screen("❯ ", { echo: [command] }); };

// ---- what the helper reads off the screen ----

test("prompt_box: what the box shows, and whether a prompt is stashed (› stashed above it)", () => {
  assert.deepEqual(py([
    { fn: "prompt_box", args: [real("screen-draft.txt")] },
    { fn: "prompt_box", args: [real("screen-draft-no-stash.txt")] },
    { fn: "prompt_box", args: [real("screen-stashed.txt")] },
    { fn: "prompt_box", args: [real("screen-suggestion.txt")] },
    { fn: "prompt_box", args: [real("screen-fresh-session.txt")] },
    { fn: "prompt_box", args: [real("screen-trust-dialog.txt")] },
  ]), [
    { text: "half a thought", stash: true },
    { text: "half a thought", stash: false },
    { text: "", stash: true },
    { text: "make the bar restore my defaults after each switch", stash: false },
    { text: "", stash: false },
    { text: null, stash: false },
  ]);
});

test("prompt_box: empty, a draft on one or more lines, a menu instead of the box", () => {
  const menu = ["  Select model", "", "❯ 1. Opus 5.5", "  2. Sonnet 5.5", "", "Enter to confirm · Esc to exit"].join("\n");
  assert.deepEqual(py([
    { fn: "prompt_box", args: [screen("❯ ")] }, { fn: "prompt_box", args: [screen("❯")] }, { fn: "prompt_box", args: [screen("❯ ")] },
    { fn: "prompt_box", args: [screen("❯ fix the login bug")] }, { fn: "prompt_box", args: [screen(["❯ first line", "  second line"])] },
    { fn: "prompt_box", args: [screen(["❯ ", "  only on the second line"])] },
    { fn: "prompt_box", args: [menu] }, { fn: "prompt_box", args: [""] },
    { fn: "prompt_box", args: [screen('❯ Try "refactor <filepath>"')] }, { fn: "prompt_box", args: [screen("❯ Try this instead")] },
  ]).map((b) => b.text), ["", "", "", "fix the login bug", "first line\n  second line", "only on the second line", null, null, "", "Try this instead"]);
});

test("confirm_switch: only Claude's 'Switch model?' question, for the model asked for, with Yes chosen", () => {
  const ask = real("screen-switch-model.txt");
  assert.deepEqual(py([
    { fn: "confirm_switch", args: [ask, "Sonnet 5.5"] },
    { fn: "confirm_switch", args: [ask, "Opus 5.5"] },
    { fn: "confirm_switch", args: [ask.replace("❯ 1. Yes", "  1. Yes").replace("  2. No", "❯ 2. No"), "Sonnet 5.5"] },
    { fn: "confirm_switch", args: [real("screen-fresh-session.txt"), "Sonnet 5.5"] },
  ]), [true, false, false, false]);
});

test("echo_count: how often the command shows as submitted, the box left out, a long one by its start", () => {
  const long = "/compact Focus the summary on the work, not the path to it. Keep everything that matters.";
  assert.deepEqual(py([
    { fn: "echo_count", args: [screen("❯ ", { echo: ["/effort high"] }), "/effort high"] },
    { fn: "echo_count", args: [screen("❯ /effort high"), "/effort high"] },
    { fn: "echo_count", args: [screen("❯ ", { echo: ["/effort high", "/effort high"] }), "/effort high"] },
    { fn: "echo_count", args: [screen("❯ ", { echo: [long.slice(0, 60) + "…"] }), long] },
    { fn: "echo_count", args: [screen("❯ ", { echo: ["/effort max"] }), "/effort high"] },
  ]), [1, 0, 2, 1, 0]);
});

test("blocked_reason: as Claude's own prompt box takes them", () => {
  const r = py([
    ...["idle", "done", "working"].map((s) => ({ fn: "blocked_reason", args: [s, "switch"] })),
    ...["idle", "done"].map((s) => ({ fn: "blocked_reason", args: [s, "compact"] })),
    { fn: "blocked_reason", args: ["working", "compact"] },
    { fn: "blocked_reason", args: ["blocked", "switch"] }, { fn: "blocked_reason", args: ["blocked", "compact"] },
    { fn: "blocked_reason", args: [null, "switch"] }, { fn: "blocked_reason", args: ["error", "switch"] },
  ]);
  assert.deepEqual(r.slice(0, 5), [null, null, null, null, null]);
  assert.match(r[5], /stops working/);
  for (const m of r.slice(6, 8)) assert.match(m, /asking you something/);
  for (const m of r.slice(8)) assert.match(m, /isn't reporting/);
});

// ---- the saved defaults, put back ----

const SETTINGS = { permissions: { defaultMode: "auto" }, model: "fable", hooks: { SessionStart: [{ hooks: [{ type: "command", command: "echo ✓ started" }] }] }, modelSettings: { "claude-opus-5-5": { effortLevel: "xhigh" }, "claude-fable-5-1": { effortLevel: "xhigh" } }, theme: "dark" };
const asClaude = (obj) => JSON.stringify(obj, null, 2) + "\n";
function settingsFile(t, obj = SETTINGS) {
  const dir = mkdtempSync(join(tmpdir(), "ul-settings-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "settings.json");
  writeFileSync(path, asClaude(obj));
  return { path, dir, read: () => readFileSync(path, "utf8"), close: () => rmSync(dir, { recursive: true, force: true }) };
}

test("put_back: the saved model and effort defaults go back, everything else stays as Claude wrote it, in its own format", (t) => {
  const f = settingsFile(t);
  writeFileSync(f.path, asClaude({ ...SETTINGS, model: "haiku", modelSettings: { ...SETTINGS.modelSettings, "claude-haiku-5-5": { effortLevel: "low" } }, theme: "light" }));
  assert.equal(one("put_back", f.path, SETTINGS), true);
  assert.equal(f.read(), asClaude({ ...SETTINGS, theme: "light" }), "2-space JSON, unicode as it is, a newline at the end, keys in place");
  assert.equal(one("put_back", f.path, SETTINGS), false, "nothing to do the second time");
  f.close();
});

test("put_back: a default that wasn't set before is removed again", (t) => {
  const { model, modelSettings, ...rest } = SETTINGS;
  const f = settingsFile(t, { ...rest, model: "sonnet", modelSettings });
  assert.equal(one("put_back", f.path, rest), true);
  assert.deepEqual(JSON.parse(f.read()), rest);
  f.close();
});

// ---- typing, against a fake core and a fake hc ----

test("an empty box: the command is pasted and submitted at once, as a viewer of the terminal's own size", async (t) => {
  const core = await live(t, { screen: EMPTY, cols: 111, rows: 65, onTyped: echoes("/effort high") });
  const r = await run(core, ["--text", "/effort high"]);
  assert.deepEqual([r.ok, r.shown, r.confirmed, r.defaults], [true, true, false, null], JSON.stringify(r));
  assert.equal(core.typed(), `${PASTE("/effort high")}\r`, "a paste (no command menu opens), then Enter; nothing else pressed");
  assert.deepEqual([core.state.attached.cols, core.state.attached.rows], [111, 65], "the program sees no resize");
  assert.deepEqual(core.state.attached.env, { HC_TERMINAL_ID: null, HC_SCOPE: null, HC_TERMINAL_SOCKET: core.path }, "hc isn't told it types from a terminal; it reaches the same core");
  assert.ok(r.took < 1500, `took ${r.took} ms`);
  assert.ok(r.ms.typed < 600, `typed after ${r.ms.typed} ms`);
  core.close();
});

test("Claude's suggested next prompt in the box: Ctrl+S first (it leaves a suggestion alone), then the command", async (t) => {
  const core = await live(t, { screen: real("screen-suggestion.txt"), onTyped: echoes("/effort high") });
  const r = await run(core, ["--text", "/effort high"]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(core.typed(), `\x13${PASTE("/effort high")}\r`);
  core.close();
});

test("a draft in the box: stashed with Ctrl+S, then the command (Claude brings the draft back after it)", async (t) => {
  const core = await live(t, { screen: real("screen-draft-no-stash.txt"), onTyped: (state, chunk) => {
    if (chunk.includes("\x13")) state.screen = real("screen-stashed.txt");
    if (chunk.includes("\r")) state.screen = screen("❯ ", { echo: ["/effort high"] });
  } });
  const r = await run(core, ["--text", "/effort high"]);
  assert.deepEqual([r.ok, r.shown], [true, true], JSON.stringify(r));
  assert.equal(core.typed(), `\x13${PASTE("/effort high")}\r`);
  core.close();
});

test("Ctrl+S bringing other text back (an older stash): it is stashed again and nothing is typed", async (t) => {
  const core = await live(t, { screen: screen("❯ half a thought"), onTyped: (state, chunk) => { if (chunk.includes("\x13")) state.screen = screen("❯ older words"); } });
  const r = await run(core, ["--text", "/effort high"]);
  assert.deepEqual([r.ok, r.reason], [false, "draft"], JSON.stringify(r));
  assert.equal(core.typed(), "\x13\x13");
  core.close();
});

test("text in the box and a prompt stashed already: nothing is pressed or typed, and it never attaches", async (t) => {
  const core = await live(t, { screen: real("screen-draft.txt") });
  const r = await run(core, ["--text", "/effort high"]);
  assert.deepEqual([r.ok, r.reason], [false, "draft"]);
  assert.equal(core.typed(), "");
  assert.equal(core.state.attached, null);
  core.close();
});

test("no prompt box on screen (a dialog, a menu): nothing is typed", async (t) => {
  const core = await live(t, { screen: real("screen-trust-dialog.txt") });
  const r = await run(core, ["--text", "/compact"]);
  assert.deepEqual([r.ok, r.reason, core.typed()], [false, "unknown", ""]);
  core.close();
});

test("while Claude asks you something, nothing is typed (it would answer the question)", async (t) => {
  const core = await live(t, { screen: EMPTY, status: "blocked" });
  const r = await run(core, ["--text", "/effort high"]);
  assert.deepEqual([r.ok, r.reason], [false, "blocked"]);
  assert.match(r.message, /asking you something/);
  assert.equal(core.typed(), "");
  core.close();
});

test("while Claude works, a compaction waits; the model and effort go in (they apply from its next request)", async (t) => {
  const core = await live(t, { screen: EMPTY, status: "working", onTyped: echoes("/effort max") });
  const c = await run(core, ["--text", "/compact", "--kind", "compact"]);
  assert.deepEqual([c.ok, c.reason], [false, "blocked"]);
  assert.match(c.message, /stops working/);
  const e = await run(core, ["--text", "/effort max", "--kind", "switch"]);
  assert.deepEqual([e.ok, core.typed()], [true, `${PASTE("/effort max")}\r`]);
  core.close();
});

test("a session that reports no status: nothing is typed", async (t) => {
  const core = await live(t, { screen: EMPTY, status: null });
  const r = await run(core, ["--text", "/effort high"]);
  assert.deepEqual([r.ok, r.reason], [false, "blocked"]);
  assert.match(r.message, /isn't reporting/);
  core.close();
});

test("a model switch: Claude's 'Switch model?' question for that model is answered Yes (Enter)", async (t) => {
  const core = await live(t, { screen: EMPTY, onTyped: (state, chunk) => {
    const enters = core.typed().split("\r").length - 1;
    if (chunk.includes("\r")) state.screen = enters === 1 ? real("screen-switch-model.txt") : screen("❯ ", { echo: ["/model sonnet"] });
  } });
  const r = await run(core, ["--text", "/model sonnet", "--confirm", "Sonnet 5.5"]);
  assert.deepEqual([r.ok, r.shown, r.confirmed], [true, true, true], JSON.stringify(r));
  assert.equal(core.typed(), `${PASTE("/model sonnet")}\r\r`);
  core.close();
});

test("a model switch: a question about another model is left alone", async (t) => {
  const core = await live(t, { screen: EMPTY, onTyped: (state, chunk) => { if (chunk.includes("\r")) state.screen = real("screen-switch-model.txt"); } });
  const r = await run(core, ["--text", "/model opus", "--confirm", "Opus 5.5"], { wait: 0.3 });
  assert.deepEqual([r.ok, r.confirmed], [true, false], JSON.stringify(r));
  assert.equal(core.typed(), `${PASTE("/model opus")}\r`);
  core.close();
});

test("a model switch with no question (a new conversation): nothing more is typed", async (t) => {
  const core = await live(t, { screen: EMPTY, onTyped: echoes("/model sonnet") });
  const r = await run(core, ["--text", "/model sonnet", "--confirm", "Sonnet 5.5"]);
  assert.deepEqual([r.ok, r.shown, r.confirmed], [true, true, false], JSON.stringify(r));
  assert.equal(core.typed(), `${PASTE("/model sonnet")}\r`);
  core.close();
});

test("Claude slow to show the command: typed all the same, and said not to be shown yet", async (t) => {
  const core = await live(t, { screen: EMPTY });
  const r = await run(core, ["--text", "/effort high"], { wait: 0.3 });
  assert.deepEqual([r.ok, r.shown], [true, false], JSON.stringify(r));
  assert.equal(core.typed(), `${PASTE("/effort high")}\r`);
  core.close();
});

test("the saved defaults: once Claude has written its new default, the old one goes back; the session keeps the change", async (t) => {
  const f = settingsFile(t);
  const core = await live(t, { screen: EMPTY, onTyped: (state, chunk) => {
    if (!chunk.includes("\r")) return;
    writeFileSync(f.path, asClaude({ ...SETTINGS, model: "haiku" })); // as Claude Code saves /model
    state.screen = screen("❯ ", { echo: ["/model haiku"] });
  } });
  const r = await run(core, ["--text", "/model haiku"], { settings: f.path });
  assert.deepEqual([r.ok, r.defaults], [true, { restored: true }], JSON.stringify(r));
  assert.equal(f.read(), asClaude(SETTINGS), "exactly as before");
  assert.ok(r.took < 2500, `took ${r.took} ms`);
  core.close();
  f.close();
});

test("the saved defaults: an effort change adds the model's default entry; it goes, the others stay", async (t) => {
  const f = settingsFile(t);
  const core = await live(t, { screen: EMPTY, onTyped: (state, chunk) => {
    if (!chunk.includes("\r")) return;
    writeFileSync(f.path, asClaude({ ...SETTINGS, modelSettings: { ...SETTINGS.modelSettings, "claude-sonnet-5-5": { effortLevel: "low" } } }));
    state.screen = screen("❯ ", { echo: ["/effort low"] });
  } });
  const r = await run(core, ["--text", "/effort low"], { settings: f.path });
  assert.deepEqual([r.ok, r.defaults], [true, { restored: true }], JSON.stringify(r));
  assert.deepEqual(JSON.parse(f.read()), SETTINGS);
  core.close();
  f.close();
});

test("the saved defaults: what Claude changes besides them (another setting) stays changed", async (t) => {
  const f = settingsFile(t);
  const core = await live(t, { screen: EMPTY, onTyped: (state, chunk) => {
    if (!chunk.includes("\r")) return;
    writeFileSync(f.path, asClaude({ ...SETTINGS, model: "haiku", theme: "light" }));
    state.screen = screen("❯ ", { echo: ["/model haiku"] });
  } });
  await run(core, ["--text", "/model haiku"], { settings: f.path });
  assert.deepEqual(JSON.parse(f.read()), { ...SETTINGS, theme: "light" });
  core.close();
  f.close();
});

test("the saved defaults: a second write by Claude a moment later is put back too", async (t) => {
  const f = settingsFile(t);
  const core = await live(t, { screen: EMPTY, onTyped: (state, chunk) => {
    if (!chunk.includes("\r")) return;
    writeFileSync(f.path, asClaude({ ...SETTINGS, model: "haiku" }));
    setTimeout(() => writeFileSync(f.path, asClaude({ ...SETTINGS, model: "haiku", modelSettings: { ...SETTINGS.modelSettings, "claude-haiku-5-5": { effortLevel: "medium" } } })), 250);
    state.screen = screen("❯ ", { echo: ["/model haiku"] });
  } });
  const r = await run(core, ["--text", "/model haiku"], { settings: f.path });
  assert.deepEqual(r.defaults, { restored: true });
  assert.equal(f.read(), asClaude(SETTINGS));
  core.close();
  f.close();
});

test("the saved defaults: nothing written by Claude (the default already, or effort max): nothing to put back", async (t) => {
  const f = settingsFile(t);
  const core = await live(t, { screen: EMPTY, onTyped: echoes("/effort max") });
  const r = await run(core, ["--text", "/effort max"], { settings: f.path });
  assert.deepEqual([r.ok, r.defaults], [true, { restored: false, reason: "unchanged" }], JSON.stringify(r));
  assert.equal(f.read(), asClaude(SETTINGS));
  core.close();
  f.close();
});

test("a terminal that is gone, or no core at all: nothing typed, and why", async (t) => {
  const core = await live(t, { terminal: "t1", screen: EMPTY });
  const gone = await run(core, ["--text", "/effort high"]);
  assert.deepEqual([gone.ok, gone.reason], [false, "gone"], JSON.stringify(gone));
  const none = await run({ path: join(tmpdir(), "ul-no-such-core.sock") }, ["--text", "/effort high"]);
  assert.deepEqual([none.ok, none.reason], [false, "core"], JSON.stringify(none));
  assert.match(none.message, /herdr-core/);
  core.close();
});

test("hc attach failing: nothing typed, and hc's own words", async (t) => {
  const core = await live(t, { screen: EMPTY });
  const r = await run(core, ["--text", "/effort high"], { env: { FAKE_HC_FAIL: "t9: unavailable right now" } });
  assert.deepEqual([r.ok, r.reason], [false, "attach"], JSON.stringify(r));
  assert.match(r.message, /unavailable right now/);
  assert.equal(core.typed(), "");
  core.close();
});
