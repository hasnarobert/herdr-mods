// helpers/codex-type.py: changes the focused Codex session's model and reasoning effort through its
// own /model picker, or compacts it, as a person at its keyboard would (a viewer of the terminal,
// like type-into.py). Only this session changes: the picker's `s` (session) is pressed, never its
// Enter on an effort (that saves the default for new sessions). Run against a fake herdr-core
// (harness/fake-core.js) and a fake Codex (harness/fake-codex.js), which draws its pages as a real
// Codex 0.175 did (fixtures/screen-codex-*.txt).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MOD, HERE } from "./_util.js";
import { fakeCore } from "./harness/fake-core.js";
import { fakeCodex } from "./harness/fake-codex.js";

const HELPER = join(MOD, "helpers", "codex-type.py");
const FAKE_HC = join(HERE, "harness", "fake-hc");
const real = (name) => readFileSync(join(HERE, "fixtures", name), "utf8");

function py(calls) {
  const r = spawnSync("python3", ["-I", join(HERE, "harness", "py-call.py"), HELPER], { input: JSON.stringify(calls), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const one = (fn, ...args) => py([{ fn, args }])[0];

// The page part of a screen: from its title down, as Codex draws it.
const pageOf = (screen) => {
  const lines = screen.split("\n");
  const i = lines.findLastIndex((l) => /^\s*(Select Model and Effort|Select Reasoning Level for|Advanced Reasoning)/.test(l));
  return lines.slice(i).join("\n").trimEnd();
};

// A fake Codex behind a fake core, for one test.
async function codexSession(t, options = {}, core = {}) {
  const codex = fakeCodex(options);
  const c = await fakeCore({ app: "codex", screen: codex.screen, onTyped: codex.onTyped, ...core });
  t.after(() => c.close());
  return { codex, core: c, st: codex.state };
}

async function run(core, args, { env = {} } = {}) {
  const argv = ["-I", HELPER, "--terminal", "t9", ...args];
  const t0 = Date.now();
  const r = await new Promise((resolve) => {
    const p = spawn("python3", argv, { env: { ...process.env, PATH: `${FAKE_HC}:${process.env.PATH}`, HC_TERMINAL_SOCKET: core.path, ...env } });
    const limit = setTimeout(() => { p.kill("SIGKILL"); err += "\n(the helper ran for over 12 s and was stopped)"; }, 12000);
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => { clearTimeout(limit); resolve({ code, out, err }); });
  });
  assert.equal(r.code, 0, `exit ${r.code}: ${r.err}`);
  return { ...JSON.parse(r.out), took: Date.now() - t0 };
}
const switchTo = (model, effort) => ["--kind", "switch", "--model", model, "--effort", effort];

// Keys as Codex gets them, for reading a test's failure.
const keys = (core) => core.typed().replace(/\x1b\[A/g, "↑").replace(/\x1b\[B/g, "↓").replace(/\x1b/g, "⎋").replace(/\r/g, "⏎").replace(/\x7f/g, "⌫");

// ---- the fake is the real thing ----

test("the fake Codex draws /model's pages as a real Codex 0.175 did", (t) => {
  const codex = fakeCodex({ model: "GPT-6.2-Sol", effort: "high" });
  const press = (k) => codex.onTyped(null, k);
  press("/model\r");
  assert.equal(pageOf(codex.screen()), pageOf(real("screen-codex-models.txt")));
  press("\r");
  assert.equal(pageOf(codex.screen()), pageOf(real("screen-codex-efforts.txt")));
  press("\x1b[B\x1b[B");
  assert.equal(pageOf(codex.screen()), pageOf(real("screen-codex-efforts-on-more.txt")));
  press("5");
  assert.equal(pageOf(codex.screen()), pageOf(real("screen-codex-advanced.txt")));
});

// ---- what the helper reads off the screen ----

test("picker: the models page, its rows, the highlighted one, the current one, more below", () => {
  const p = one("picker", real("screen-codex-models.txt"));
  assert.equal(p.kind, "models");
  assert.equal(p.hint, "enter select · esc back");
  assert.equal(p.more, true);
  assert.deepEqual(p.rows.map((r) => r.name), ["GPT-6.3-Astra", "GPT-6.2-Astra", "GPT-6.2-Sol", "GPT-6.1 Terra", "GPT-6.1-Sol", "GPT-6-Astra", "GPT-6-Sol", "GPT-6-Luna"]);
  assert.deepEqual(p.rows.filter((r) => r.on).map((r) => [r.n, r.name, r.current]), [[3, "GPT-6.2-Sol", true]]);
});

test("picker: the effort page names its model; the hint says what Enter and s do on the highlighted row", () => {
  const p = one("picker", real("screen-codex-efforts.txt"));
  assert.deepEqual([p.kind, p.model, p.hint], ["efforts", "GPT-6.2-Sol", "enter default · s session · esc back"]);
  assert.deepEqual(p.rows.map((r) => r.name), ["Low", "Medium", "High", "Extra high", "More reasoning…"]);
  assert.deepEqual(p.rows.filter((r) => r.on).map((r) => r.name), ["High"]);
  const more = one("picker", real("screen-codex-efforts-on-more.txt"));
  assert.deepEqual([more.rows.find((r) => r.on).name, more.hint], ["More reasoning…", "enter select · esc back"]);
  const adv = one("picker", real("screen-codex-advanced.txt"));
  assert.deepEqual([adv.kind, adv.rows.map((r) => r.name), adv.rows.find((r) => r.on).name, adv.hint], ["advanced", ["Max", "Ultra"], "Max", "enter default · s session · esc back"]);
});

test("picker: none open on the prompt, with a draft, or with a command typed", () => {
  for (const name of ["screen-codex-idle.txt", "screen-codex-draft.txt", "screen-codex-typed-model.txt"]) assert.equal(one("picker", real(name)), null, name);
});

test("prompt: empty (Codex's placeholder), a draft, a command typed; none while a picker is open", () => {
  assert.deepEqual(py([
    { fn: "prompt", args: [real("screen-codex-idle.txt")] },
    { fn: "prompt", args: [real("screen-codex-draft.txt")] },
    { fn: "prompt", args: [real("screen-codex-typed-model.txt")] },
    { fn: "prompt", args: [real("screen-codex-idle.txt").replace("Ask Codex to do anything", "Ask a follow-up question")] },
    { fn: "prompt", args: [real("screen-codex-models.txt")] },
    { fn: "prompt", args: [""] },
    { fn: "prompt", args: [real("screen-codex-ultra.txt")] },
    { fn: "prompt", args: [real("screen-codex-ultra.txt").replace("» Ask Codex to do anything", "» half a thought")] },
  ]), ["", "hello draft", "/model", "", null, null, "", "half a thought"], "in Ultra the prompt is marked » instead of ›");
});

test("command_ready: the command typed, and Codex's popup offering that very command", () => {
  assert.deepEqual(py([
    { fn: "command_ready", args: [real("screen-codex-typed-model.txt"), "/model"] },
    { fn: "command_ready", args: [real("screen-codex-typed-model.txt"), "/compact"] },
    { fn: "command_ready", args: [real("screen-codex-idle.txt"), "/model"] },
    { fn: "command_ready", args: [real("screen-codex-typed-model.txt").replace("› /model  choose", "› /models  choose"), "/model"] },
  ]), [true, false, false, false]);
});

test("changes: Codex's 'Model changed to' lines, and whether each was for this conversation only", () => {
  assert.deepEqual(one("changes", real("screen-codex-efforts.txt")), [{ text: "gpt-6.2-sol high", session: false }]);
  assert.deepEqual(one("changes", real("screen-codex-changed.txt")), [{ text: "gpt-6.2-sol high", session: false }, { text: "gpt-6.3-astra xhigh", session: true }],
    "as Codex 0.175 says it after s: \"for this session only\"");
  assert.deepEqual(one("changes", "• Model changed to gpt-6.3-astra xhigh for this conversation\n"), [{ text: "gpt-6.3-astra xhigh", session: true }]);
  assert.deepEqual(one("changes", real("screen-codex-idle.txt")), []);
});

test("blocked_reason: Codex is only typed into at its prompt, not while it works or asks", () => {
  const r = py([
    ...["idle", "done"].flatMap((s) => ["switch", "compact"].map((k) => ({ fn: "blocked_reason", args: [s, k] }))),
    { fn: "blocked_reason", args: ["working", "switch"] }, { fn: "blocked_reason", args: ["working", "compact"] },
    { fn: "blocked_reason", args: ["blocked", "switch"] }, { fn: "blocked_reason", args: [null, "switch"] },
  ]);
  assert.deepEqual(r.slice(0, 4), [null, null, null, null]);
  for (const m of r.slice(4, 6)) assert.match(m, /Codex is working/);
  assert.match(r[6], /Codex is asking you something/);
  assert.match(r[7], /isn't reporting/);
});

// ---- changing the model and effort, against the fake Codex ----

test("another model and effort: picked on the pages, applied with s (this session), nothing saved", async (t) => {
  const { core, st } = await codexSession(t, { model: "GPT-6.2-Sol", effort: "high" });
  const r = await run(core, switchTo("GPT-6.3-Astra", "xhigh"));
  assert.deepEqual([r.ok, r.shown, r.saved], [true, true, false], JSON.stringify(r));
  assert.deepEqual(st.applied, { model: "GPT-6.3-Astra", effort: "xhigh" });
  assert.deepEqual(st.saved, [], "the default for new sessions stays");
  assert.equal(keys(core), "/model⏎↑↑⏎↓s", "up to the model, Enter, down to the effort, s");
  assert.equal(st.page, null, "the picker closed");
  assert.ok(r.took < 4000, `took ${r.took} ms`);
});

test("only the effort: the current model is picked as it is, then the effort with s", async (t) => {
  const { core, st } = await codexSession(t, { model: "GPT-6.2-Sol", effort: "high" });
  const r = await run(core, switchTo("GPT-6.2-Sol", "low"));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([st.applied, st.saved], [{ model: "GPT-6.2-Sol", effort: "low" }, []]);
  assert.equal(keys(core), "/model⏎⏎↑↑s");
});

test("Max and Ultra: through 'More reasoning…' (Enter only opens it there), then s", async (t) => {
  const { core, st } = await codexSession(t, { model: "GPT-6.2-Sol", effort: "high" });
  const r = await run(core, switchTo("GPT-6.2-Sol", "ultra"));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([st.applied, st.saved], [{ model: "GPT-6.2-Sol", effort: "ultra" }, []]);
  assert.equal(keys(core), "/model⏎⏎↓↓⏎↓s");
});

test("back from Ultra, where Codex marks its prompt », to a usual effort", async (t) => {
  const { core, st } = await codexSession(t, { model: "GPT-6.3-Astra", effort: "ultra" });
  const r = await run(core, switchTo("GPT-6.3-Astra", "medium"));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([st.applied, st.saved], [{ model: "GPT-6.3-Astra", effort: "medium" }, []]);
});

test("back from Max to a usual effort", async (t) => {
  const { core, st } = await codexSession(t, { model: "GPT-6.2-Sol", effort: "max" });
  const r = await run(core, switchTo("GPT-6.2-Sol", "medium"));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([st.applied, st.saved], [{ model: "GPT-6.2-Sol", effort: "medium" }, []]);
});

test("a model below the visible rows: the list scrolls to it", async (t) => {
  const { core, st } = await codexSession(t, { model: "GPT-6.2-Sol", effort: "high" });
  const r = await run(core, switchTo("GPT-5.6-Luna", "high"));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([st.applied, st.saved], [{ model: "GPT-5.6-Luna", effort: "high" }, []]);
});

// ---- when it types nothing, or backs out ----

test("a draft in Codex's prompt: nothing is pressed (Codex has no stash), and it never attaches", async (t) => {
  const { core, st } = await codexSession(t, { draft: "half a thought" });
  const r = await run(core, switchTo("GPT-6.3-Astra", "high"));
  assert.deepEqual([r.ok, r.reason], [false, "draft"], JSON.stringify(r));
  assert.match(r.message, /text in Codex's prompt/);
  assert.equal(core.typed(), "");
  assert.equal(core.state.attached, null);
  assert.equal(st.prompt, "half a thought");
});

test("a picker already open: nothing is pressed", async (t) => {
  const { core, codex } = await codexSession(t);
  codex.onTyped(null, "/model\r");
  const r = await run(core, switchTo("GPT-6.3-Astra", "high"));
  assert.deepEqual([r.ok, r.reason, core.typed()], [false, "unknown", ""], JSON.stringify(r));
});

test("while Codex works or asks something: nothing is typed, for a switch or a compaction", async (t) => {
  for (const status of ["working", "blocked"]) {
    const { core } = await codexSession(t, {}, { status });
    for (const kind of [switchTo("GPT-6.3-Astra", "high"), ["--kind", "compact"]]) {
      const r = await run(core, kind);
      assert.deepEqual([r.ok, r.reason], [false, "blocked"], `${status}: ${JSON.stringify(r)}`);
    }
    assert.equal(core.typed(), "");
  }
});

test("a terminal that isn't running Codex: nothing is typed", async (t) => {
  const { core } = await codexSession(t, {}, { app: "claude-code" });
  const r = await run(core, switchTo("GPT-6.3-Astra", "high"));
  assert.deepEqual([r.ok, r.reason, core.typed()], [false, "unknown", ""], JSON.stringify(r));
});

test("a model the picker doesn't list: back out with Esc, one per page open, never on the prompt", async (t) => {
  const { core, st } = await codexSession(t);
  const r = await run(core, switchTo("GPT-9-Nova", "high"));
  assert.deepEqual([r.ok, r.reason], [false, "unknown"], JSON.stringify(r));
  assert.match(r.message, /GPT-9-Nova/);
  assert.deepEqual([st.page, st.prompt, st.escOnPrompt, st.saved, st.applied], [null, "", 0, [], null], keys(core));
  assert.ok(keys(core).endsWith("⎋"), keys(core));
});

test("an effort the model doesn't offer: back out from the effort page, nothing applied or saved", async (t) => {
  const { core, st } = await codexSession(t);
  const r = await run(core, switchTo("GPT-6-Luna", "ultra"));
  assert.deepEqual([r.ok, r.reason], [false, "unknown"], JSON.stringify(r));
  assert.deepEqual([st.page, st.escOnPrompt, st.saved, st.applied], [null, 0, [], null], keys(core));
});

test("a Codex whose effort page offers no session choice: neither s nor Enter is pressed there", async (t) => {
  const { core, st } = await codexSession(t, { effortHint: "enter select · esc back" });
  const r = await run(core, switchTo("GPT-6.2-Sol", "low"));
  assert.deepEqual([r.ok, r.reason], [false, "unknown"], JSON.stringify(r));
  assert.deepEqual([st.saved, st.applied, st.page, st.escOnPrompt], [[], null, null, 0], keys(core));
  assert.doesNotMatch(keys(core).split("/model⏎⏎")[1] ?? "", /[s⏎]/, keys(core));
});

test("/model not opening the picker: the typed command is taken back out, nothing else pressed", async (t) => {
  const { core, st } = await codexSession(t, { opens: false });
  const r = await run(core, switchTo("GPT-6.3-Astra", "high"));
  assert.deepEqual([r.ok, r.reason], [false, "unknown"], JSON.stringify(r));
  assert.equal(st.prompt, "", keys(core));
  assert.equal(st.escOnPrompt, 0);
});

// ---- compaction ----

test("compact: /compact typed and submitted once the popup offers it", async (t) => {
  const { core, st } = await codexSession(t);
  const r = await run(core, ["--kind", "compact"]);
  assert.deepEqual([r.ok, r.shown], [true, true], JSON.stringify(r));
  assert.equal(keys(core), "/compact⏎");
  assert.equal(st.compacted, 1);
});

// ---- the core ----

test("a terminal that is gone, or no core at all: nothing typed, and why", async (t) => {
  const { core } = await codexSession(t, {}, { terminal: "t1" });
  const gone = await run(core, switchTo("GPT-6.3-Astra", "high"));
  assert.deepEqual([gone.ok, gone.reason], [false, "gone"], JSON.stringify(gone));
  const none = await run({ path: join(tmpdir(), "ul-no-such-core.sock") }, switchTo("GPT-6.3-Astra", "high"));
  assert.deepEqual([none.ok, none.reason], [false, "core"], JSON.stringify(none));
});
