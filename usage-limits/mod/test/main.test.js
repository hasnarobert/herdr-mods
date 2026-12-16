// The mod as Herdr runs it (main.js and ui.js), with Herdr's modules stood in for: what it asks
// each Claude profile, what the bar and its hover panel show, and that they look like the rest.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { harness, walk, text, THEME, HOME } from "./harness/index.js";
import { MOD, claudeReply } from "./_util.js";
import { COMPACT_KEEP_PROMPT } from "../lib/claude-session.js";

const USAGE = `${HOME}/.config/herdr-app/mods/usage-limits/helpers/claude-usage.sh`;
const SESSION = `${HOME}/.config/herdr-app/mods/usage-limits/helpers/session.sh`;
const PERSONAL = `${HOME}/.claude`, WORK = `${HOME}/.claude-<work>`;

// The two accounts as the claude CLI reports them (resets still ahead, so every number shows), and
// the focused terminal runs a work agent.
const ahead = (hours) => new Date(Date.now() + hours * 3600e3).toISOString();
const limits = (five, week, fable) => ({ limits: [
  { kind: "session", percent: five, resets_at: ahead(2), scope: null },
  { kind: "weekly_all", percent: week, resets_at: ahead(100), scope: null },
  { kind: "weekly_scoped", percent: fable, resets_at: ahead(100), scope: { model: { id: null, display_name: "Fable" }, surface: null } },
] });
const PERSONAL_REPLY = claudeReply(limits(22, 17, 18));
const WORK_REPLY = claudeReply(limits(0, 3, 0), { subscription_type: "team" });

function answers(extra = {}) {
  return (program, args) => {
    if (program === "sh" && args[0] === USAGE && args[1] === PERSONAL) return { code: 0, stdout: PERSONAL_REPLY };
    if (program === "sh" && args[0] === USAGE && args[1] === WORK) return { code: 0, stdout: WORK_REPLY };
    if (program === "hc" && args[0] === "get" && args[1] === "t9") {
      return { code: 0, stdout: JSON.stringify({ status: { app: "claude-code" }, foreground: { pid: 4242 }, cwd: "/work/shop-api" }) };
    }
    if (program === "sh" && args[0] === SESSION && args[2] === "4242") {
      return { code: 0, stdout: `tokens=51000 calls=7 compactions=1 lastTrigger=auto lastPre=180000 lastPost=21000 config=${WORK}\n` };
    }
    return extra[`${program} ${args.join(" ")}`] ?? null;
  };
}

test("each account is read with its own Claude config folder, personal first", async () => {
  const h = harness({ answer: answers() });
  await h.start();
  const asks = h.state.execs.filter((e) => e.args[0] === USAGE);
  assert.deepEqual(asks.map((e) => [e.program, e.args.slice(1)]), [["sh", [PERSONAL]], ["sh", [WORK]]]);
});

// Codex's token use, as helpers/codex-usage.py sums it from Codex's session logs.
const CODEX_USAGE = `${HOME}/.config/herdr-app/mods/usage-limits/helpers/codex-usage.py`;
const CODEX_HOME = `${HOME}/.codex`;
const codexUsage = (limits = {}) => JSON.stringify({
  today: { input: 1600000, cached: 1200000, output: 65000, responses: 30 },
  week: { input: 9000000, cached: 6500000, output: 300000, responses: 140 },
  since: { today: 0, week: 0 },
  limits: { limit_id: "codex", primary: null, secondary: null, spend_control_reached: null, plan_type: "self_serve_business_usage_based", rate_limit_reached_type: null, ...limits },
  limitsAt: Math.floor(Date.now() / 1000) - 60,
});
const withCodex = (reply = codexUsage()) => answers({ [`python3 -I ${CODEX_USAGE} ${CODEX_HOME}`]: { code: 0, stdout: reply } });

test("Codex is read from its own session logs, by its helper with Python isolated: no Codex program, no request", async () => {
  const h = harness({ answer: withCodex() });
  await h.start();
  assert.deepEqual(h.state.execs.filter((e) => e.args.includes(CODEX_USAGE)).map((e) => [e.program, e.args]), [["python3", ["-I", CODEX_USAGE, CODEX_HOME]]]);
  assert.equal(h.state.execs.some((e) => e.program === "codex"), false);
});

test("the bar shows Codex's tokens today and over 7 days after the two accounts, plain numbers with no bars", async () => {
  const h = harness({ answer: withCodex() });
  await h.start();
  assert.equal(text(h.byId("ul-codex")), "Codex today 465k wk 2.8M");
  const root = h.byId("root");
  const at = (id) => root.children.findIndex((c) => walk(c).some((n) => n.id === id));
  const groups = walk(h.byId("ul-content")).filter((n) => /^ul-(claude|claude-<work>|codex)$/.test(n.id ?? "")).map((n) => n.id);
  assert.deepEqual(groups, ["ul-claude", "ul-claude-<work>", "ul-codex"]);
  assert.ok(at("ul-codex") >= 0);
  assert.equal(walk(h.byId("ul-codex")).some((n) => n.calls.h?.[0] === 4 && n.calls.rounded?.[0] === 2), false, "no usage bar");
  const number = walk(h.byId("ul-codex")).find((n) => n.children.includes("465k"));
  assert.deepEqual(number.calls.text_color, [THEME.foreground], "a count isn't a limit: not green");
});

test("Codex's spending cap reached: its numbers turn red", async () => {
  const h = harness({ answer: withCodex(codexUsage({ spend_control_reached: true })) });
  await h.start();
  const number = walk(h.byId("ul-codex")).find((n) => n.children.includes("465k"));
  assert.deepEqual(number.calls.text_color, [THEME.ansi1]);
});

test("the panel shows Codex's counts with what they're made of, and no bars", async () => {
  const h = harness({ answer: withCodex() });
  await h.start();
  const group = text(walk(h.card()).find((n) => n.id === "ul-group-codex"));
  assert.match(group, /^Codex Business /);
  assert.match(group, /Today 465k\s+400k new input · 1\.2M cached · 65k output · 30 responses/);
  assert.match(group, /7 days 2\.8M/);
  const row = walk(h.card()).find((n) => n.id === "ul-row-codex-today");
  assert.equal(walk(row).some((n) => n.calls.h?.[0] === 4 && n.calls.rounded?.[0] === 2), false, "no usage bar");
});

test("the settings offer Codex and its two counts; without Codex there, they say so", async () => {
  const h = harness({ answer: withCodex() });
  await h.start();
  await h.click("ul-settings");
  assert.match(text(h.card()), /Codex.*Today.*7 days/);
  const none = harness({ answer: answers() });
  await none.start();
  await none.click("ul-settings");
  assert.match(text(none.byId("p-codex")), /no Codex here/);
  assert.match(text(none.byId("p-claude")), /^Personal$/);
});

test("the bar names each account, personal then work", async () => {
  const h = harness({ answer: answers() });
  await h.start();
  assert.match(text(h.byId("ul-claude")), /^Personal /);
  assert.match(text(h.byId("ul-claude-<work>")), /^Work /);
  assert.match(text(h.byId("ul-claude")), /\b22%.*\b17%.*\b18%/, "the personal account's own numbers");
  assert.match(text(h.byId("ul-claude-<work>")), /\b0%.*\b3%.*\b0%/, "the work account's own numbers");
});

test("the bar is drawn like the status bar beside it", async () => {
  const h = harness({ answer: answers() });
  await h.start();
  const root = h.byId("root");
  assert.deepEqual([root.calls.bg, root.calls.border_t, root.calls.border_color], [[THEME.chrome], [1], [THEME.border]]);
  assert.deepEqual([root.calls.px, root.calls.text_size, root.calls.text_color], [[14], [11.8], [THEME.muted]]);
});

test("the hover panel looks like the other panels: a rounded, bordered card, a title row, 26 px icon buttons", async () => {
  const h = harness({ answer: answers() });
  await h.start();
  const card = h.card();
  assert.equal(card.id, "ul-panel-body");
  assert.deepEqual([card.calls.rounded, card.calls.bg, card.calls.border_color, card.calls.text_size], [[10], [THEME.popover], [THEME.border], [13]]);
  assert.ok(card.calls.border_1 && card.calls.overflow_hidden && card.calls.shadow_lg);
  const title = h.byId("ul-title");
  assert.deepEqual([title.calls.h, title.calls.border_b], [[42], [1]]);
  assert.match(text(title), /Usage limits/);
  for (const id of ["ul-refresh", "ul-settings"]) assert.deepEqual(h.byId(id).calls.size, [26], id);
});

test("the panel shows each account with its plan, personal then work", async () => {
  const h = harness({ answer: answers() });
  await h.start();
  const all = text(h.card());
  assert.ok(all.indexOf("Personal") < all.indexOf("Work"));
  assert.match(text(h.byId("ul-group-claude")), /Personal Max/);
  assert.match(text(h.byId("ul-group-claude-<work>")), /Work Team/);
});

test("the session is looked up in both profiles, and says which one it runs in", async () => {
  const h = harness({ answer: answers(), terminal: "t9" });
  await h.start();
  const ask = h.state.execs.find((e) => e.args[0] === SESSION);
  assert.deepEqual(ask.args.slice(1), ["claude", "4242", PERSONAL, WORK]);
  const block = text(h.byId("ul-session"));
  assert.match(block, /This session/);
  assert.match(block, /Work · shop-api/);
});

test("the settings rows are the Files panel's view options: a label and an accent check", async () => {
  const h = harness({ answer: answers() });
  await h.start();
  await h.click("ul-settings");
  const row = h.byId("p-claude");
  assert.deepEqual([row.calls.h, row.calls.rounded, row.calls.text_size], [[28], [6], [12.5]]);
  const check = walk(row).find((n) => n.src?.endsWith("/check.svg"));
  assert.deepEqual(check?.calls.text_color, [THEME.accent]);
  assert.match(text(h.byId("ul-title")), /What the bar shows/);
  await h.click("ul-back");
  assert.match(text(h.byId("ul-title")), /Usage limits/);
});

test("every icon it draws is in its folder", async () => {
  const h = harness({ answer: answers(), terminal: "t9" });
  await h.start();
  const before = walk(h.state.tree);
  await h.click("ul-settings");
  const srcs = new Set([...before, ...walk(h.state.tree)].filter((n) => n.src && !n.image).map((n) => n.src));
  assert.ok(srcs.size > 0);
  for (const src of srcs) {
    assert.match(src, /^mods\/usage-limits\//, src);
    assert.ok(existsSync(join(MOD, src.replace(/^mods\/usage-limits\//, ""))), `${src} is missing`);
  }
});

test("ui.js is the Review panel's, apart from the folder its icons come from", () => {
  const ours = readFileSync(join(MOD, "ui.js"), "utf8");
  const theirs = readFileSync(join(MOD, "..", "annotator", "ui.js"), "utf8");
  assert.equal(ours, theirs.replace("mods/annotator/", "mods/usage-limits/"));
});

// ---- the focused Claude session, left of the meters ----

const REQUEST = `${HOME}/.config/herdr-app/mods/usage-limits/helpers/claude-request.sh`;
const TYPIST = `${HOME}/.config/herdr-app/mods/usage-limits/helpers/type-into.py`;
const STATUS_FILE = (id) => `${HOME}/.local/state/claude-statusline/${id}.json`;
const MODELS_REPLY = JSON.stringify({ type: "control_response", response: { subtype: "success", response: { models: [
  { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)", supportedEffortLevels: ["low", "high"] },
  { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", description: "For complex work", supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet 5.5", description: "Most efficient", supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
  { value: "claude-opus-4-6", resolvedModel: "claude-opus-4-6", displayName: "Opus 4.6", description: "Older", supportedEffortLevels: ["low", "high", "max"] },
] } } });
const status = (model, id, effort, pct) => JSON.stringify({ session_id: "sess-w", model: { id, display_name: model }, effort: { level: effort }, context_window: { used_percentage: pct } });

// The focused terminal (t9) runs a work session (pid 4242 → session sess-w) on Sonnet 5.5, high, 42%.
function session({ agent = "idle", watch = false, model = ["Sonnet 5.5", "claude-sonnet-5-5"] } = {}) {
  const base = answers();
  let h = null;
  const answer = (program, args) => {
    const extra = h?.state.hcGet?.[args[1]];
    if (program === "hc" && args[0] === "get" && extra) {
      const reply = { code: 0, stdout: JSON.stringify(extra) }; // what the terminal ran when asked
      return h.state.hold ? h.state.hold.then(() => reply) : reply;
    }
    if (program === "sh" && args[0] === REQUEST && args[2] === "initialize") return { code: 0, stdout: h?.state.modelsReply ?? MODELS_REPLY };
    // The typist (helpers/type-into.py) answers as state.typist says: a change that went in, unless a test says otherwise.
    if (program === "python3" && args[1] === TYPIST) return h?.state.typistRan ?? { code: 0, stdout: `${JSON.stringify(h?.state.typist ?? { ok: true, shown: true, confirmed: false, defaults: null })}\n` };
    return base(program, args);
  };
  const files = {
    [`${WORK}/sessions/4242.json`]: JSON.stringify({ pid: 4242, sessionId: "sess-w" }),
    [STATUS_FILE("sess-w")]: status(model[0], model[1], "high", 42),
  };
  h = harness({ answer, terminal: "t9", files, agents: [{ address: "t9", status: agent, app: "claude-code" }], watch });
  return h;
}
// What was typed: the typist's arguments for each click, and the terminal and text among them.
const typed = (h) => h.state.execs.filter((e) => e.program === "python3" && e.args[1] === TYPIST).map((e) => e.args);
const arg = (a, name) => (a.includes(name) ? a[a.indexOf(name) + 1] : null);
const sends = (h) => typed(h).map((a) => [arg(a, "--terminal"), arg(a, "--text")]);

test("the focused session's model, effort and context sit on the bar, left of the usage meters", async () => {
  const h = session();
  await h.start();
  assert.equal(text(h.byId("ul-control")), "Sonnet 5.5 high ctx 42%");
  const root = h.byId("root");
  const at = (pred) => root.children.findIndex((c) => walk(c).some(pred));
  assert.ok(at((n) => n.id === "ul-control") < at((n) => n.hoverCard), "left of the meters");
  const hover = h.nodes.find((n) => n.hoverCard);
  assert.equal(walk({ ...hover, card: null }).some((n) => n.id === "ul-control"), false, "hovering it doesn't open the limits panel");
});

test("no Claude session in the focused terminal, nothing on the bar for it", async () => {
  const h = harness({ answer: answers(), terminal: "t5" });
  await h.start();
  assert.equal(h.byId("ul-control"), undefined);
});

test("each account is asked once which models it offers", async () => {
  const h = session();
  await h.start();
  const asks = h.state.execs.filter((e) => e.args[0] === REQUEST && e.args[2] === "initialize");
  assert.deepEqual(asks.map((e) => e.args[1]), [PERSONAL, WORK]);
});

test("the model menu lists the account's models, the one in use checked; picking one types /model into that session", async () => {
  const h = session();
  await h.start();
  await h.open("ul-model");
  const menu = text(h.byId("ul-model-menu"));
  assert.match(menu, /Opus 5\.5.*Sonnet 5\.5.*Older.*Opus 4\.6/);
  assert.ok(walk(h.byId("m-sonnet")).some((n) => n.src?.endsWith("/check.svg")), "Sonnet is in use");
  assert.equal(walk(h.byId("m-opus")).some((n) => n.src?.endsWith("/check.svg")), false);
  await h.click("m-opus");
  assert.deepEqual(sends(h), [["t9", "/model opus"]]);
  assert.deepEqual(typed(h).map((a) => [a[0], arg(a, "--kind"), arg(a, "--confirm"), arg(a, "--settings")]), [["-I", "switch", "Opus 5.5", `${WORK}/settings.json`]],
    "Python isolated; a switch, its question answered for that model, the work profile's saved default put back");
});

// A model came out since the list was asked for (Fable 5.2 on 2.1.322).
const MODELS_LATER = JSON.stringify({ type: "control_response", response: { subtype: "success", response: { models: [
  ...JSON.parse(MODELS_REPLY).response.response.models,
  { value: "fable", resolvedModel: "claude-fable-5-2", displayName: "Fable 5.2", description: "For your toughest challenges", supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
] } } });
const asked = (h, profile) => h.state.execs.filter((e) => e.args[0] === REQUEST && e.args[2] === "initialize" && e.args[1] === profile).length;
const age = (h, providerId, seconds) => { h.state.shared["usage-limits.models"][providerId].at -= seconds; };

test("opening the model menu asks the account again when its list is over 30 s old; the open menu follows", async () => {
  const h = session();
  await h.start();
  h.state.modelsReply = MODELS_LATER;
  age(h, "claude-<work>", 31);
  await h.open("ul-model");
  assert.equal(asked(h, WORK), 2);
  assert.equal(asked(h, PERSONAL), 1, "only the session's account");
  assert.match(text(h.byId("ul-model-menu")), /Fable 5\.2/);
});

test("opening it again within 30 s doesn't ask again", async () => {
  const h = session();
  await h.start();
  await h.open("ul-model");
  h.byId("ul-model").events.on_open_change(false, h.cx);
  await h.open("ul-model");
  assert.equal(asked(h, WORK), 1, "the list from the start is fresh");
});

test("the effort menu asks again too: each model's levels come with the list", async () => {
  const h = session();
  await h.start();
  age(h, "claude-<work>", 31);
  await h.open("ul-effort");
  assert.equal(asked(h, WORK), 2);
});

test("each account's list is asked for again after an hour, menu or not", async () => {
  const h = session();
  await h.start();
  age(h, "claude-<work>", 3600);
  await h.elapse(60 * 1000);
  assert.equal(asked(h, WORK), 2);
  assert.equal(asked(h, PERSONAL), 1, "the personal list isn't due");
});

test("the effort menu has the levels of the model in use; picking one types /effort", async () => {
  const h = session();
  await h.start();
  await h.open("ul-effort");
  const menu = text(h.byId("ul-effort-menu")).replace(/\s+/g, " ");
  assert.match(menu, /^Effort Sonnet 5\.5 low medium high xhigh max /);
  assert.match(menu, /default for new sessions/, "it says what Claude Code keeps");
  assert.ok(walk(h.byId("e-high")).some((n) => n.src?.endsWith("/check.svg")));
  await h.click("e-max");
  assert.deepEqual(sends(h), [["t9", "/effort max"]]);
  assert.deepEqual([arg(typed(h)[0], "--kind"), arg(typed(h)[0], "--confirm"), arg(typed(h)[0], "--settings")], ["switch", null, `${WORK}/settings.json`]);
});

test("the context menu compacts, plainly or keeping the work", async () => {
  const h = session();
  await h.start();
  await h.open("ul-context");
  assert.match(text(h.byId("ul-context-menu")), /42%.*Compact.*Compact, keep the work/);
  await h.click("c-compact");
  await h.open("ul-context");
  await h.click("c-keep");
  assert.deepEqual(sends(h), [["t9", "/compact"], ["t9", `/compact ${COMPACT_KEEP_PROMPT}`]]);
  assert.deepEqual(typed(h).map((a) => [arg(a, "--kind"), arg(a, "--settings")]), [["compact", null], ["compact", null]], "a compaction saves no default");
});

test("a change that went in, its default put back, says nothing", async () => {
  const h = session();
  h.state.typist = { ok: true, shown: true, confirmed: true, defaults: { restored: true } };
  await h.start();
  await h.open("ul-effort");
  await h.click("e-max");
  assert.deepEqual(sends(h), [["t9", "/effort max"]]);
  assert.deepEqual(h.state.toasts, []);
});

test("text in the box and a prompt stashed already: the typist types nothing, and a note says why", async () => {
  const h = session();
  h.state.typist = { ok: false, reason: "draft", message: "There's text in Claude's box and a prompt stashed already, so nothing was typed." };
  await h.start();
  await h.open("ul-model");
  await h.click("m-opus");
  assert.equal(h.state.toasts.length, 1);
  assert.equal(h.state.toasts[0].level, "warning");
  assert.match(h.state.toasts[0].title, /prompt/i);
  assert.match(h.state.toasts[0].body, /prompt stashed already/);
});

test("while Claude works, the model and effort still change (from its next request), compaction waits", async () => {
  const h = session({ agent: "working" });
  await h.start();
  await h.open("ul-context");
  assert.equal(h.byId("c-keep").events.on_click, undefined);
  assert.match(text(h.byId("ul-context-menu")), /stops working/);
  await h.open("ul-effort");
  await h.click("e-max");
  await h.open("ul-model");
  await h.click("m-opus");
  assert.deepEqual(sends(h), [["t9", "/effort max"], ["t9", "/model opus"]], "typed without waiting for idle");
});

test("while Claude asks you something, nothing can be picked, and the menus say why", async () => {
  const h = session({ agent: "blocked" });
  await h.start();
  for (const [menu, row] of [["ul-model", "m-opus"], ["ul-effort", "e-max"], ["ul-context", "c-compact"]]) {
    await h.open(menu);
    assert.equal(h.byId(row).events.on_click, undefined, row);
    assert.match(text(h.byId(`${menu}-menu`)), /asking you something/);
  }
});

// The model menu in the Spaces cards' colours too (the user's ask): each entry's name, older ones too.
const menuName = (h, row) => h.byId(row).children[0].__data;

test("the model menu: each model's name in its family's colour, older ones too; descriptions stay dim", async () => {
  const h = session();
  await h.start();
  await h.open("ul-model");
  assert.equal(text(menuName(h, "m-opus")), "Opus 5.5");
  assert.deepEqual(menuName(h, "m-opus").calls.text_color, ["#7aa2f7"], "Opus: blue");
  assert.deepEqual(menuName(h, "m-sonnet").calls.text_color, ["#2ac3de"], "Sonnet: cyan");
  assert.deepEqual(menuName(h, "m-claude-opus-4-6").calls.text_color, ["#7aa2f7"], "an older Opus: blue as well");
  const desc = h.byId("m-opus").children.map((c) => c.__data).find((n) => n.children.includes("For complex work"));
  assert.deepEqual(desc.calls.text_color, [THEME.dim], "the description as before");
});

test("while the model menu can't type, its names stay dim with the rest", async () => {
  const h = session({ agent: "blocked" });
  await h.start();
  await h.open("ul-model");
  assert.deepEqual(h.byId("m-opus").calls.text_color, [THEME.dim], "the row is dim");
  assert.equal(menuName(h, "m-opus").calls.text_color, undefined, "and its name doesn't light up");
});

test("the bar follows the session's status line as it changes", async () => {
  const h = session();
  await h.start();
  h.state.files[STATUS_FILE("sess-w")] = status("Opus 5.5", "claude-opus-5-5", "max", 43);
  await h.elapse(15000);
  assert.equal(text(h.byId("ul-control")), "Opus 5.5 max ctx 43%");
});

test("focusing another Claude session shows that session's model, effort and context", async () => {
  const h = session();
  h.state.files[`${PERSONAL}/sessions/5151.json`] = JSON.stringify({ pid: 5151, sessionId: "sess-p" });
  h.state.files[STATUS_FILE("sess-p")] = JSON.stringify({ session_id: "sess-p", model: { id: "claude-opus-5-5", display_name: "Opus 5.5" }, effort: { level: "xhigh" }, context_window: { used_percentage: 7 } });
  await h.start();
  assert.equal(text(h.byId("ul-control")), "Sonnet 5.5 high ctx 42%");
  h.state.agents.push({ address: "t3", status: "idle", app: "claude-code" });
  h.state.hcGet = { t3: { status: { app: "claude-code" }, foreground: { pid: 5151 }, cwd: "/home/someone/repos" } };
  await h.focus("t3");
  assert.equal(text(h.byId("ul-control")), "Opus 5.5 xhigh ctx 7%");
});

test("a session whose status line hasn't written yet shows up the moment it does", async () => {
  const h = session({ watch: true });
  delete h.state.files[STATUS_FILE("sess-w")];
  await h.start();
  assert.equal(h.byId("ul-control"), undefined, "nothing known yet");
  h.state.files[STATUS_FILE("sess-w")] = status("Sonnet 5.5", "claude-sonnet-5-5", "high", 42);
  await h.changed();
  assert.equal(text(h.byId("ul-control")), "Sonnet 5.5 high ctx 42%", "without waiting for the 15 s re-check");
});

// Claude starting in the focused terminal (the person typed `claude` there, or opened a tab and
// focus came first): when the terminal was looked at, it ran a shell. `up()` is Claude being up:
// its session file (0.3 s in, measured on 2.1.322), then its status line's first write (0.6 s).
function starting(h, { reported = true } = {}) {
  delete h.state.files[`${WORK}/sessions/4242.json`];
  delete h.state.files[STATUS_FILE("sess-w")];
  h.state.hcGet = { t9: { status: null, foreground: { pid: 100 }, cwd: "/work/shop-api" } };
  return () => {
    h.state.hcGet = { t9: { status: reported ? { app: "claude-code" } : null, foreground: { pid: 4242 }, cwd: "/work/shop-api" } };
    h.state.files[`${WORK}/sessions/4242.json`] = JSON.stringify({ pid: 4242, sessionId: "sess-w" });
    h.state.files[STATUS_FILE("sess-w")] = status("Sonnet 5.5", "claude-sonnet-5-5", "high", 42);
  };
}
const looks = (h) => h.state.execs.filter((e) => e.program === "hc" && e.args[0] === "get").length;

test("a Claude started in the focused terminal shows at its status line's first write, not at the 15 s re-check", async () => {
  const h = session({ watch: true });
  const up = starting(h);
  await h.start();
  assert.equal(h.byId("ul-control"), undefined, "a shell: nothing yet");
  up();
  await h.changed([STATUS_FILE("sess-w")]);
  assert.equal(text(h.byId("ul-control")), "Sonnet 5.5 high ctx 42%");
});

test("it shows before Herdr reports the agent: its session file in a profile is enough", async () => {
  const h = session({ watch: true });
  const up = starting(h, { reported: false });
  await h.start();
  up();
  await h.changed([STATUS_FILE("sess-w")]);
  assert.equal(text(h.byId("ul-control")), "Sonnet 5.5 high ctx 42%");
});

test("the first write landing while the terminal is being looked at gets it looked at again", async () => {
  const h = session({ watch: true });
  const up = starting(h);
  await h.start();
  let release;
  h.state.hold = new Promise((r) => (release = r));
  await h.elapse(15000); // the re-check asks hc, and the terminal still runs a shell
  h.state.hold = null;
  up();
  await h.changed([STATUS_FILE("sess-w")]);
  release();
  await h.drain(); h.render(); await h.drain(); h.render();
  assert.equal(text(h.byId("ul-control")), "Sonnet 5.5 high ctx 42%");
});

test("a /clear (a new session in the same Claude) shows the new session at once", async () => {
  const h = session({ watch: true });
  await h.start();
  assert.equal(text(h.byId("ul-control")), "Sonnet 5.5 high ctx 42%");
  h.state.files[`${WORK}/sessions/4242.json`] = JSON.stringify({ pid: 4242, sessionId: "sess-w2" });
  h.state.files[STATUS_FILE("sess-w2")] = JSON.stringify({ session_id: "sess-w2", model: { id: "claude-sonnet-5-5", display_name: "Sonnet 5.5" }, effort: { level: "high" }, context_window: { used_percentage: 0 } });
  await h.changed([STATUS_FILE("sess-w2")]);
  assert.equal(text(h.byId("ul-control")), "Sonnet 5.5 high ctx 0%");
});

test("status lines of sessions already seen don't make it look at the terminal again", async () => {
  const h = session({ watch: true });
  await h.start();
  await h.changed([STATUS_FILE("sess-o")]); // another session, its first write since the mod started
  const before = looks(h);
  for (let i = 0; i < 3; i++) await h.changed([STATUS_FILE("sess-o"), STATUS_FILE("sess-w")]);
  assert.equal(looks(h), before, "each session rewrites every 10 s: nothing new to look up");
});

test("the session sits at the far left of the bar, then the usage meters", async () => {
  const h = session();
  await h.start();
  const root = h.byId("root");
  assert.deepEqual(root.calls.justify_start, [], "the bar's content starts at the left");
  assert.equal(walk(root.children[0]).some((n) => n.id === "ul-control"), true, "first thing on the bar");
  assert.deepEqual(h.nodes.find((n) => n.hoverCard).calls.anchor, ["bottom_left"], "the limits panel opens above them, from their left");
});

test("an icon says it's the focused terminal's Claude session, and which account", async () => {
  const h = session();
  await h.start();
  const mark = h.byId("ul-session-icon");
  assert.ok(walk(mark).some((n) => n.src === "mods/usage-limits/square-terminal.svg"));
  assert.match(mark.calls.tooltip[0], /Claude session in the focused terminal.*Work/);
  assert.equal(walk(h.byId("ul-control"))[1].id, "ul-session-icon", "before the model");
});

test("the ctx word is quiet like the limits' 5h; only the percent wears the level's colour", async () => {
  const h = session();
  await h.start();
  const nodes = walk(h.byId("ul-context"));
  const word = nodes.find((n) => n.children.includes("ctx"));
  assert.ok(word, "ctx is its own element");
  assert.deepEqual([word.calls.text_size, word.calls.text_color], [[10.5], [THEME.dim]], "as the limits' 5h label");
  const value = nodes.find((n) => n.children.includes("42%"));
  assert.ok(value && !value.children.includes("ctx"), "the percent is apart from the word");
  assert.deepEqual(h.byId("ul-context-face").calls.text_color, [THEME.ansi2], "42%: green, as the status line");
});

test("the model wears its family's colour, as on the Spaces cards; the effort stays quiet", async () => {
  const h = session();
  await h.start();
  assert.equal(text(h.byId("ul-model-face")), "Sonnet 5.5");
  assert.deepEqual(h.byId("ul-model-face").calls.text_color, ["#2ac3de"], "Sonnet: cyan");
  assert.deepEqual(h.byId("ul-effort-face").calls.text_color, [THEME.muted], "the effort as before");
  const f = session({ model: ["Fable 5.2", "claude-fable-5-2"] });
  await f.start();
  assert.deepEqual(f.byId("ul-model-face").calls.text_color, ["#ff5cf0"], "Fable: fuchsia");
});

test("a model of no known family keeps the quiet colour on the bar", async () => {
  const h = session({ model: ["Mythos 1", "claude-mythos-1"] });
  await h.start();
  assert.equal(text(h.byId("ul-model-face")), "Mythos 1");
  assert.deepEqual(h.byId("ul-model-face").calls.text_color, [THEME.muted]);
});

test("small centred dots separate model, effort and context", async () => {
  const h = session();
  await h.start();
  const parts = h.byId("ul-control").children.map((c) => (c.__data ?? c).id);
  assert.deepEqual(parts, ["ul-session-icon", "ul-model", "ul-sep-1", "ul-effort", "ul-sep-2", "ul-context"]);
  for (const id of ["ul-sep-1", "ul-sep-2"]) {
    const dot = h.byId(id);
    assert.deepEqual([dot.calls.size, dot.calls.rounded, dot.calls.bg], [[3], [2], [THEME.dim]], id);
  }
  assert.deepEqual(h.byId("ul-control").calls.items_center, [], "vertically centred");
});

test("the menus are cards like the limits panel: a title row, sections between lines", async () => {
  const h = session();
  await h.start();
  for (const id of ["ul-model", "ul-effort", "ul-context"]) {
    await h.open(id);
    const menu = h.byId(`${id}-menu`);
    assert.deepEqual([menu.calls.rounded, menu.calls.bg, menu.calls.border_color], [[10], [THEME.popover], [THEME.border]], id);
    assert.ok(menu.calls.border_1 && menu.calls.shadow_lg && menu.calls.overflow_hidden, id);
    const title = h.byId(`${id}-title`);
    assert.deepEqual([title.calls.h, title.calls.border_b], [[42], [1]], id);
  }
  await h.open("ul-model");
  assert.match(text(h.byId("ul-model-title")), /^Model Work /);
  assert.deepEqual(h.byId("ul-model-older").calls.border_t, [1], "older models below a line");
  assert.deepEqual(h.byId("ul-model-note").calls.border_t, [1], "the note below a line");
  await h.open("ul-effort");
  assert.match(text(h.byId("ul-effort-title")), /^Effort Sonnet 5\.5/);
  await h.open("ul-context");
  assert.match(text(h.byId("ul-context-title")), /^Context .*42%/);
  assert.ok(walk(h.byId("ul-context-title")).some((n) => n.calls.h?.[0] === 4 && n.calls.rounded?.[0] === 2), "a context bar in the title");
  assert.match(text(h.byId("c-keep")), /Compact, keep the work .+/, "with what it keeps, on its own line");
});

test("the typist's refusals become notes, in its words", async () => {
  const cases = [
    [{ ok: false, reason: "blocked", message: "Claude is asking you something in that session. Answer it first." }, "warning", /^Not typed$/, /asking you something/],
    [{ ok: false, reason: "unknown", message: "Claude isn't showing its prompt box (a dialog or a menu is open), so nothing was typed." }, "warning", /isn't at its prompt/, /dialog or a menu/],
    [{ ok: false, reason: "gone", message: "t9 isn't a live terminal any more (not_found)." }, "warning", /gone/, /not_found/],
    [{ ok: false, reason: "attach", message: "t9: unavailable" }, "error", /Couldn't type/, /unavailable/],
  ];
  for (const [typist, level, title, body] of cases) {
    const h = session();
    h.state.typist = typist;
    await h.start();
    await h.open("ul-effort");
    await h.click("e-max");
    assert.equal(h.state.toasts.length, 1, typist.reason);
    assert.equal(h.state.toasts[0].level, level, typist.reason);
    assert.match(h.state.toasts[0].title, title, typist.reason);
    assert.match(h.state.toasts[0].body, body, typist.reason);
  }
});

test("the typist crashing (not its JSON) is an error note with its last words", async () => {
  const h = session();
  h.state.typistRan = { code: 1, stdout: "", stderr: "Traceback (most recent call last):\n  File x\nModuleNotFoundError: No module named pty\n" };
  await h.start();
  await h.open("ul-effort");
  await h.click("e-max");
  assert.equal(h.state.toasts.length, 1);
  assert.equal(h.state.toasts[0].level, "error");
  assert.match(h.state.toasts[0].body, /ModuleNotFoundError/);
});

test("a change Claude hasn't shown yet says so, so it isn't clicked twice blindly", async () => {
  const h = session();
  h.state.typist = { ok: true, shown: false, confirmed: false, defaults: null };
  await h.start();
  await h.open("ul-context");
  await h.click("c-compact");
  assert.equal(h.state.toasts.length, 1);
  assert.equal(h.state.toasts[0].level, "info");
  assert.match(h.state.toasts[0].title, /hasn't shown it yet/);
});

test("a saved default that couldn't be put back says so", async () => {
  const h = session();
  h.state.typist = { ok: true, shown: true, confirmed: false, defaults: { restored: false, error: "EACCES: settings.json" } };
  await h.start();
  await h.open("ul-model");
  await h.click("m-opus");
  assert.equal(h.state.toasts.length, 1);
  assert.equal(h.state.toasts[0].level, "warning");
  assert.match(h.state.toasts[0].title, /wasn't put back/);
  assert.match(h.state.toasts[0].body, /EACCES/);
});

test("the model and effort menus say only this session changes: the saved default comes back", async () => {
  const h = session();
  await h.start();
  await h.open("ul-model");
  assert.match(text(h.byId("ul-model-note")), /default Claude saves for new sessions is put back/);
  await h.open("ul-effort");
  assert.match(text(h.byId("ul-effort-note")), /default for new sessions stays as it was/);
});

// ---- the focused Codex session: the same control, Codex's own data and typist ----

const CODEX_TYPIST = `${HOME}/.config/herdr-app/mods/usage-limits/helpers/codex-type.py`;
const CODEX_STATUS = (pid) => `${HOME}/.local/state/codex-statusline/${pid}.json`;
const CODEX_MODELS = `${HOME}/.codex/models_cache.json`;
const codexFixture = (name) => readFileSync(join(MOD, "test", "fixtures", name), "utf8");
// What Codex's status-line provider saved for a Codex process (fixtures/codex-status.json, changed).
function codexStatus({ model = "GPT-6.2-Sol", id = "gpt-6.2-sol", effort = "high", pct = 4.8 } = {}) {
  const s = JSON.parse(codexFixture("codex-status.json"));
  Object.assign(s.state.thread.model, { display_name: model, id, reasoning_level: effort });
  s.state.thread.usage.context.used_percentage = pct;
  return JSON.stringify(s);
}

// The focused terminal (t9) runs Codex (pid 5151) on GPT-6.2-Sol, high, 4%.
function codex({ agent = "idle", watch = false, effort = "high" } = {}) {
  const base = answers();
  let h = null;
  const answer = (program, args) => {
    if (program === "hc" && args[0] === "get" && args[1] === "t9") {
      return { code: 0, stdout: JSON.stringify(h?.state.hcGet?.t9 ?? { status: { app: "codex" }, foreground: { pid: 5151 }, cwd: "/home/me/acme/orchard" }) };
    }
    if (program === "sh" && args[0] === REQUEST && args[2] === "initialize") return { code: 0, stdout: MODELS_REPLY };
    if (program === "python3" && args[1] === CODEX_TYPIST) return h?.state.typistRan ?? { code: 0, stdout: `${JSON.stringify(h?.state.typist ?? { ok: true, shown: true, saved: false })}\n` };
    return base(program, args);
  };
  const files = { [CODEX_STATUS(5151)]: codexStatus({ effort }), [CODEX_MODELS]: codexFixture("codex-models-cache.json") };
  h = harness({ answer, terminal: "t9", files, agents: [{ address: "t9", status: agent, app: "codex" }], watch });
  return h;
}
const codexRuns = (h) => h.state.execs.filter((e) => e.program === "python3" && e.args[1] === CODEX_TYPIST).map((e) => e.args);

test("a Codex session's model, effort and context sit on the bar like a Claude session's, the model in its tier's colour", async () => {
  const h = codex();
  await h.start();
  assert.equal(text(h.byId("ul-control")), "Sol 6.2 high ctx 4%");
  assert.deepEqual(h.byId("ul-model-face").calls.text_color, ["#7aa2f7"], "Sol: blue, the second tier");
  assert.match(h.byId("ul-session-icon").calls.tooltip[0], /^The Codex session in the focused terminal$/);
});

test("Codex's models come from its own list (models_cache.json): no program is started for them", async () => {
  const h = codex();
  await h.start();
  await h.open("ul-model");
  await h.open("ul-effort");
  const asked = h.state.execs.filter((e) => e.program === "codex" || e.args.some((a) => /codex/i.test(a)));
  assert.deepEqual(asked.map((e) => e.program).sort(), ["mkdir", "python3"],
    "only the folder Codex's state is watched in, and the usage helper (no program for the models)");
  assert.ok(asked.find((e) => e.program === "python3").args.includes(CODEX_USAGE));
});

test("the Codex model menu: its models, older ones apart, the one in use checked; picking one runs the Codex typist", async () => {
  const h = codex();
  await h.start();
  await h.open("ul-model");
  const menu = text(h.byId("ul-model-menu"));
  assert.match(menu, /^Model Codex /);
  assert.match(menu, /Astra 6\.3.*Sol 6\.2.*Terra 6\.1.*Luna 6\b.*Older.*Astra 6\.2.*Luna 5\.6/);
  assert.doesNotMatch(menu, /GPT/, "the short names; the typist gets the real one");
  assert.ok(walk(h.byId("m-gpt-6.2-sol")).some((n) => n.src?.endsWith("/check.svg")), "Sol is in use");
  assert.deepEqual(menuName(h, "m-gpt-6.3-astra").calls.text_color, ["#ff5cf0"], "Astra: fuchsia, the smartest");
  await h.click("m-gpt-6.3-astra");
  assert.deepEqual(codexRuns(h), [["-I", CODEX_TYPIST, "--terminal", "t9", "--kind", "switch", "--model", "GPT-6.3-Astra", "--effort", "high"]]);
  assert.equal(typed(h).length, 0, "not Claude's typist");
});

test("a Codex model without the effort in use is asked for with its own default", async () => {
  const h = codex({ effort: "ultra" });
  await h.start();
  await h.open("ul-model");
  await h.click("m-gpt-6-luna");
  assert.deepEqual(codexRuns(h).map((a) => [arg(a, "--model"), arg(a, "--effort")]), [["GPT-6-Luna", "medium"]]);
});

test("the Codex effort menu: the model's levels, Max and Ultra too; picking one keeps the model", async () => {
  const h = codex();
  await h.start();
  await h.open("ul-effort");
  assert.match(text(h.byId("ul-effort-menu")).replace(/\s+/g, " "), /^Effort Sol 6\.2 low medium high xhigh max ultra /);
  assert.ok(walk(h.byId("e-high")).some((n) => n.src?.endsWith("/check.svg")));
  await h.click("e-ultra");
  assert.deepEqual(codexRuns(h).map((a) => [arg(a, "--kind"), arg(a, "--model"), arg(a, "--effort")]), [["switch", "GPT-6.2-Sol", "ultra"]]);
});

test("the Codex menus say only this session changes, through Codex's own session choice", async () => {
  const h = codex();
  await h.start();
  await h.open("ul-model");
  assert.match(text(h.byId("ul-model-note")), /this session only/);
  assert.match(text(h.byId("ul-model-note")), /Codex's default for new sessions stays/);
  await h.open("ul-effort");
  assert.match(text(h.byId("ul-effort-note")), /this session only/);
});

test("the Codex context menu compacts plainly: Codex's /compact takes no instructions", async () => {
  const h = codex();
  await h.start();
  await h.open("ul-context");
  assert.match(text(h.byId("ul-context-menu")), /4%.*Compact/);
  assert.equal(h.byId("c-keep"), undefined);
  await h.click("c-compact");
  assert.deepEqual(codexRuns(h), [["-I", CODEX_TYPIST, "--terminal", "t9", "--kind", "compact"]]);
});

test("while Codex works, nothing can be picked (it refuses commands mid-task), and the menus say why", async () => {
  const h = codex({ agent: "working" });
  await h.start();
  for (const [menu, row] of [["ul-model", "m-gpt-6.3-astra"], ["ul-effort", "e-low"], ["ul-context", "c-compact"]]) {
    await h.open(menu);
    assert.equal(h.byId(row).events.on_click, undefined, row);
    assert.match(text(h.byId(`${menu}-menu`)), /Codex is working/);
  }
  assert.deepEqual(codexRuns(h), []);
});

test("the Codex typist's refusals become notes in Codex's words", async () => {
  const h = codex();
  h.state.typist = { ok: false, reason: "draft", message: "There's text in Codex's prompt, and Codex can't put it aside, so nothing was typed." };
  await h.start();
  await h.open("ul-effort");
  await h.click("e-low");
  assert.equal(h.state.toasts.length, 1);
  assert.match(h.state.toasts[0].title, /Clear Codex's prompt first/);
  assert.match(h.state.toasts[0].body, /can't put it aside/);
});

test("the bar follows the Codex status file as Codex rewrites it", async () => {
  const h = codex({ watch: true });
  await h.start();
  h.state.files[CODEX_STATUS(5151)] = codexStatus({ model: "GPT-6.3-Astra", id: "gpt-6.3-astra", effort: "xhigh", pct: 12 });
  await h.changed([CODEX_STATUS(5151)]);
  assert.equal(text(h.byId("ul-control")), "Astra 6.3 xhigh ctx 12%");
  const looked = looks(h);
  h.state.files[CODEX_STATUS(5151)] = codexStatus({ effort: "low", pct: 13 });
  await h.changed([CODEX_STATUS(5151)]);
  assert.equal(text(h.byId("ul-control")), "Sol 6.2 low ctx 13%");
  assert.equal(looks(h), looked, "a known Codex's write costs no look at the terminal");
});

test("a Codex started in the focused terminal shows at its first status write", async () => {
  const h = codex({ watch: true });
  delete h.state.files[CODEX_STATUS(5151)];
  h.state.hcGet = { t9: { status: null, foreground: { pid: 100 }, cwd: "/home/me" } };
  await h.start();
  assert.equal(h.byId("ul-control"), undefined, "a shell: nothing yet");
  h.state.hcGet = { t9: { status: { app: "codex" }, foreground: { pid: 5151 }, cwd: "/home/me/acme/orchard" } };
  h.state.files[CODEX_STATUS(5151)] = codexStatus();
  await h.changed([CODEX_STATUS(5151)]);
  assert.equal(text(h.byId("ul-control")), "Sol 6.2 high ctx 4%");
});

test("another Codex's status writes don't touch the bar", async () => {
  const h = codex({ watch: true });
  await h.start();
  h.state.files[CODEX_STATUS(7777)] = codexStatus({ effort: "low" });
  const looked = looks(h);
  await h.changed([CODEX_STATUS(7777)]);
  assert.equal(text(h.byId("ul-control")), "Sol 6.2 high ctx 4%");
  assert.ok(looks(h) <= looked + 1, "at most one look, for a Codex it hasn't seen");
});
