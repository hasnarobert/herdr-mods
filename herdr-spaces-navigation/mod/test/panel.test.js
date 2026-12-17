// The sidebar drawn as Herdr would (test/harness): agent tabs are cards, the other tabs don't show
// (the user's ask: only agents in the Spaces panel), and each card row's click does what the user
// asked for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { harness, textOf, THEME } from "./harness/index.js";
import { parseGitState } from "../cards/git.js";

const MIN = 60_000;
const now = Date.now();
const claude = { key: "claude", name: "Claude Code", agent: true, icon: "icons/claude.svg", tint: false };
const zsh = { key: "shell", name: "zsh", shell: true, agent: false, icon: "icons/terminal.svg", tint: true };
const tab = (id, o = {}) => ({ id, index: 1, name: id, named: true, active: false, status: null, panes: 1, zoomed: false, settled: false, settled_at: null, changed_at: now - 2 * MIN, working_since: null, ...o });

function setup({ more = [], morePanes = [], front = "tb1", on = "s1" } = {}) {
  const spacesList = [
    { id: "s1", index: 1, name: "Orchard", named: true, folder: "/r/orchard", machine: null, branch: "develop", active: on === "s1", status: "working", tabs: [
      tab("tb1", { name: "ORC-113 requirements", active: front === "tb1", status: "working", working_since: now - 4 * MIN }),
      tab("tb2", { name: "2", named: false, active: front === "tb2" }),
      tab("tb3", { name: "Release notes", status: "idle", settled: true, settled_at: now - 26 * 60 * MIN, active: front === "tb3" }),
    ] },
    { id: "s2", index: 2, name: "shop-api", named: true, folder: "/r/fc", machine: null, branch: "develop", active: on === "s2", status: "blocked", tabs: [
      tab("tb4", { name: "ci-test-db-image", status: "blocked", active: true }),
    ] },
    ...more,
  ];
  const panesList = [
    { pane: "p1", terminal: "t1", tab: "tb1", cwd: "/r/orchard", status: "working", app: "claude-code", program: claude, focused: true },
    { pane: "p2", terminal: "t2", tab: "tb2", cwd: "/r/orchard", status: null, app: null, program: zsh, focused: false },
    { pane: "p3", terminal: "t3", tab: "tb3", cwd: "/r/orchard", status: "idle", app: "claude-code", program: claude, focused: false },
    { pane: "p4", terminal: "t4", tab: "tb4", cwd: "/r/fc", status: "blocked", app: "claude-code", program: claude, focused: false },
    ...morePanes,
  ];
  return harness({ spacesList, panesList, terminalsList: [{ address: "t1", parent: null }, { address: "t9", parent: "t1", name: "test-runner", title: "running tests", status: "working" }] });
}

// The caches as the background fetches would leave them.
function fill(h) {
  const c = h.mod.cards;
  const git = (branch, extra = []) => parseGitState([
    "# branch.oid abc123", `# branch.head ${branch}`, `# branch.upstream origin/${branch}`, "# branch.ab +2 -0",
    "1 .M N... 100644 100644 100644 a b x.js", ...extra, "@top /r/orchard", "@common /r/orchard/.git", "@remote git@github.com:acme/orchard.git", "@default develop",
  ].join("\n"));
  c.git.set(JSON.stringify([null, "/r/orchard"]), { state: git("orc-113-requirements"), at: Date.now(), status: "working", dirty: false });
  c.git.set(JSON.stringify([null, "/r/fc"]), { state: { ...git("ci/test-db-image"), repo: "acme/shop-api" }, at: Date.now(), status: "blocked", dirty: false });
  c.gh.set("acme/orchard", { asked: "orc-113-requirements", at: Date.now(), running: true, branches: { "orc-113-requirements": {
    oid: "abc123", checks: [{ name: "build", phase: "passed" }, { name: "test", phase: "running" }],
    pr: { number: 482, title: "Requirements for the import flow", url: "https://github.com/acme/orchard/pull/482", state: "OPEN", isDraft: true, reviewDecision: null, mergeable: "MERGEABLE", headRefOid: "abc123" },
  } } });
  c.teams = { keys: ["ORC"], at: Date.now() };
  c.issues.set("ORC-113", { at: Date.now(), issue: { identifier: "ORC-113", title: "Import flow requirements", url: "https://linear.app/x/issue/ORC-113", state: { name: "In Progress", type: "started" } } });
  c.agent.set("t1", { at: Date.now(), status: "working", pid: 1, pidAt: Date.now(), state: { sessionId: "x", transcript: null,
    model: { model: "Opus 5.5", effort: "xhigh", context: 56 },
    tasks: [{ id: "1", subject: "Read the requirements", activeForm: "Reading", status: "completed" }, { id: "2", subject: "Write the import parser", activeForm: "Writing", status: "in_progress" }, { id: "3", subject: "Test it", activeForm: "Testing", status: "pending" }],
    subs: [{ id: "a1", name: "Explore", summary: "finding where imports start", status: "working", since: Date.now() - MIN, born: 1, terminal: null }] } });
}

test("an agent tab is a card with every row, in order; other tabs don't show", async () => {
  const h = setup();
  await h.start();
  fill(h);
  h.render();
  const ids = h.ids();
  for (const id of ["card-tb1", "card-tb1-model", "card-tb1-git", "card-tb1-pr", "card-tb1-ci", "card-tb1-linear", "card-tb1-todo", "card-tb1-subs", "card-tb4", "card-tb3"]) assert.ok(ids.includes(id), `${id} drawn`);
  assert.ok(!ids.some((id) => id.startsWith("tab-")), "no plain tab rows: the terminal tab (tb2) is hidden");
  const order = ["model", "git", "pr", "ci", "linear", "todo", "subs"].map((k) => ids.indexOf(`card-tb1-${k}`));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  const text = textOf(h.byId("card-tb1"));
  for (const s of ["ORC-113 requirements", "4m", "Opus 5.5", "· xhigh", "ctx", "56%", "orc-113-requirements", "↑2", "1 file", "#482", "Draft",
    "CI 1 of 2", "ORC-113", "In Progress", "Write the import parser", "1/3", "2 subagents", "2 working"]) {
    assert.ok(text.includes(s), `card shows "${s}"`);
  }
  // Design C2: git, PR, CI and Linear are chips; a PR's or an issue's title shows on hover.
  assert.deepEqual(h.byId("card-tb1-pr").calls.tooltip, ["#482 Requirements for the import flow"]);
  assert.deepEqual(h.byId("card-tb1-linear").calls.tooltip, ["ORC-113 Import flow requirements"]);
  for (const k of ["git", "pr", "ci", "linear"]) assert.deepEqual(h.byId(`card-tb1-${k}`).calls.h, [20], `${k}: a 20 px chip`);
});

// The model row in its model's colour (the user's mockup A): the sparkle and the name, not the effort.
const modelParts = (h, id) => {
  const row = h.byId(`${id}-model`);
  const icon = row.children[0].__data;
  const [lead, suffix] = row.children[1].__data.children.map((c) => c.__data);
  return { icon, lead, suffix };
};

test("the model row's sparkle and name take the model's colour; the effort stays quiet", async () => {
  const h = setup();
  await h.start();
  fill(h);
  h.mod.cards.agent.get("t1").state.model = { model: "Fable 5.2", effort: "high", context: 3 };
  h.render();
  const { icon, lead, suffix } = modelParts(h, "card-tb1");
  assert.match(icon.src, /model\.svg$/);
  assert.deepEqual(icon.calls.text_color, ["#ff5cf0"], "the sparkle is fuchsia");
  assert.deepEqual(lead.calls.text_color, ["#ff5cf0"], "so is the name");
  assert.equal(textOf(lead), "Fable 5.2");
  assert.deepEqual(suffix.calls.text_color, [THEME.dim], "the effort stays dim");
});

test("a model of no known family keeps the grey model row", async () => {
  const h = setup();
  await h.start();
  fill(h);
  h.mod.cards.agent.get("t1").state.model = { model: "Mythos 1", effort: "high", context: 3 };
  h.render();
  const { icon, lead } = modelParts(h, "card-tb1");
  assert.notDeepEqual(icon.calls.text_color, ["#ff5cf0"]);
  assert.deepEqual(icon.calls.text_color, [THEME.dim], "the usual quiet sparkle");
  assert.equal(lead.calls.text_color.length, 1);
  assert.ok(!["#ff5cf0", "#7aa2f7", "#2ac3de", "#c0caf5"].includes(lead.calls.text_color[0]), "the usual grey name");
});

// Design C2 (2026-12-16): the card is one rounded block; its state is a bar set inside its left edge.
const layers = (h, id) => {
  const card = h.byId(id);
  return { card, bar: card.children.map((c) => c.__data).find((c) => c.calls.absolute), body: card };
};

test("the state bar: 4 px, set inside the card's left edge and rounded; the working card's breathes", async () => {
  const h = setup();
  await h.start();
  fill(h);
  h.render();
  for (const id of ["card-tb1", "card-tb4"]) {
    const { card, bar } = layers(h, id);
    assert.ok(card.calls.bg, `${id}: the card has its own background`);
    assert.deepEqual(card.calls.rounded, [8], `${id}: rounded`);
    assert.deepEqual([bar.calls.w, bar.calls.left, bar.calls.top, bar.calls.bottom, bar.calls.rounded], [[4], [5], [10], [10], [2]], `${id}: the bar`);
    assert.ok(textOf(card).length > 0, `${id}: the card holds its content`);
  }
  assert.deepEqual(layers(h, "card-tb1").bar.calls.bg, ["#e0af68"]);
  assert.deepEqual(layers(h, "card-tb1").bar.calls.loop, ["opacity", { from: 1, to: 0.25, period: 2200 }]);
  assert.deepEqual(layers(h, "card-tb4").bar.calls.bg, ["#f7768e"]);
  assert.equal(layers(h, "card-tb4").bar.calls.loop, undefined);
});

const lum = (hex) => { const n = parseInt(String(hex).slice(1, 7), 16); return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114; };

test("the card of the tab you're on stands out at a glance: lighter, outlined, its title bright; the others' titles muted", async () => {
  const h = setup();
  await h.start();
  fill(h);
  h.render();
  const on = layers(h, "card-tb1").body, off = layers(h, "card-tb4").body;
  assert.ok(lum(on.calls.bg[0]) - lum(off.calls.bg[0]) >= 10, `clearly lighter: ${on.calls.bg[0]} vs ${off.calls.bg[0]}`);
  // A hairline all round, on every card so nothing shifts when the selection moves, seen only on
  // the one you're on.
  for (const b of [on, off]) assert.ok(b.calls.border_1, "a hairline");
  assert.ok(lum(on.calls.border_color[0]) - lum(on.calls.bg[0]) >= 8, "the outline shows");
  assert.deepEqual(off.calls.border_color, off.calls.bg, "no outline on the others");
  assert.deepEqual(off.hover.border_color, off.hover.bg, "nor while pointed at");
  assert.ok(lum(off.hover.bg[0]) < lum(on.calls.bg[0]), "pointing at another card doesn't make it look selected");
  assert.equal(on.hover, undefined, "the one you're on doesn't change under the pointer");
  const title = (text) => h.nodes.find((n) => n.children.includes(text));
  assert.deepEqual(title("ORC-113 requirements").calls.text_color, [THEME.foreground]);
  assert.notDeepEqual(title("ci-test-db-image").calls.text_color, [THEME.foreground]);
  // A chip's hover still shows on the lighter card.
  assert.ok(lum(h.byId("card-tb1-git").hover.bg[0]) > lum(on.calls.bg[0]), "chip hover visible on the selected card");
});

test("an agent that hasn't reported yet gets a dashed left bar", async () => {
  const h = setup();
  await h.start();
  fill(h);
  // shop-api's agent, just started: no status from it or its tab yet.
  globalThis.__herdr.spaces()[1].tabs[0].status = null;
  globalThis.__herdr.panes().find((p) => p.pane === "p4").status = null;
  h.render();
  const { bar } = layers(h, "card-tb4");
  assert.equal(bar.calls.bg, undefined);
  assert.ok(bar.children.length > 3, "dashes");
  assert.ok(bar.children.every((d) => d.__data.calls.bg?.[0] === "#4a4d5e"));
  assert.equal(bar.calls.loop, undefined);
});

test("a settled agent tab folds to one faded line", async () => {
  const h = setup();
  await h.start();
  fill(h);
  h.render();
  const card = h.byId("card-tb3");
  assert.deepEqual(card.calls.opacity, [0.5]);
  assert.ok(textOf(card).includes("settled · 1d"));
  assert.ok(!h.ids().includes("card-tb3-git"));
});

test("Git row: the agent's tab and terminal, then the Git panel", async () => {
  const h = setup();
  await h.start();
  fill(h);
  h.render();
  h.click("card-tb1-git");
  assert.deepEqual(h.state.runs, [
    { command: "tab.select", args: { id: "tb1" } },
    { command: "pane.focus", args: { pane: "p1" } },
    { command: "layout.select", args: { stack: "panel-body", child: "git" } },
    { command: "layout.show", args: { id: "panel" } },
  ]);
});

test("PR, CI and Linear rows tell their panel what to show, then open it", async () => {
  const h = setup();
  await h.start();
  fill(h);
  h.render();
  h.click("card-tb1-pr");
  assert.equal(h.state.shared["pr-flow.open"].url, "https://github.com/acme/orchard/pull/482");
  assert.deepEqual(h.state.runs.at(-2), { command: "layout.select", args: { stack: "panel-body", child: "prs" } });
  h.click("card-tb1-ci");
  assert.deepEqual({ ...h.state.shared["ci-dash.open"], at: 0 }, { cwd: "/r/orchard", on: null, branch: "orc-113-requirements", at: 0 });
  assert.deepEqual(h.state.runs.at(-2), { command: "layout.select", args: { stack: "panel-body", child: "ci" } });
  h.click("card-tb1-linear");
  assert.equal(h.state.shared["linear.open"].id, "ORC-113");
  assert.deepEqual(h.state.runs.at(-2), { command: "layout.select", args: { stack: "panel-body", child: "linear" } });
});

test("subagents unfold on a click, one line each (Claude's own and Herdr's children); a child's line goes to it", async () => {
  const h = setup();
  await h.start();
  fill(h);
  h.render();
  assert.ok(!h.ids().includes("card-tb1-sub-a1"));
  h.click("card-tb1-subs");
  h.render();
  assert.ok(h.ids().includes("card-tb1-sub-a1"));
  assert.ok(h.ids().includes("card-tb1-sub-t9"));
  assert.ok(textOf(h.byId("card-tb1-sub-a1")).includes("finding where imports start"));
  h.click("card-tb1-sub-t9");
  assert.deepEqual(h.state.runs.at(-1), { command: "agent.focus", args: { terminal: "t9" } });
  h.click("card-tb1-subs");
  h.render();
  assert.ok(!h.ids().includes("card-tb1-sub-a1"));
});

test("the todo row holds the whole list for its hover card", async () => {
  const h = setup();
  await h.start();
  fill(h);
  h.render();
  const hover = textOf(h.byId("card-tb1-todo"));
  for (const s of ["Todos · 1 of 3 done", "Read the requirements", "Write the import parser", "Test it"]) assert.ok(hover.includes(s), `hover shows "${s}"`);
});

test("the card keeps the tab row's ways: click shows the tab, right-click its menu, double-click renames", async () => {
  const h = setup();
  await h.start();
  fill(h);
  h.render();
  h.click("card-tb4");
  assert.deepEqual(h.state.runs.at(-1), { command: "tab.select", args: { id: "tb4" } });
  h.click("card-tb4", "on_mouse_down:left", { click_count: 2 });
  assert.deepEqual(h.state.runs.at(-1), { command: "tab.rename", args: { id: "tb4" } });
  assert.equal(h.state.overlays.length, 0);
  h.click("card-tb4", "on_mouse_down:right");
  assert.equal(h.state.overlays.at(-1).props.target.id, "tb4");
});

test("a row in another space opens its panel after the switch (tabs-run restores that space's own first)", async () => {
  const h = setup();
  await h.start();
  fill(h);
  h.mod.cards.gh.set("acme/shop-api", { asked: "ci/test-db-image", at: Date.now(), running: false, branches: { "ci/test-db-image": { oid: "abc123", checks: [{ name: "migrate-db", phase: "failed" }], pr: null } } });
  let waited = false;
  h.cx.timer.after = (ms, fn) => { waited = ms >= 300; fn(h.cx); };
  h.render();
  h.click("card-tb4-ci");
  assert.equal(waited, true);
  assert.equal(h.state.shared["ci-dash.open"].branch, "ci/test-db-image");
});

// The user's ask: the Spaces panel shows only the agents. A space with none is still listed (its
// row is how you switch to it), but without tabs or the chevron that folds them.
const contract = { id: "s3", index: 3, name: "Contract", named: true, folder: "/r/contract", machine: null, branch: null, active: false, status: null,
  tabs: [tab("tb5", { name: "Terminal" }), tab("tb6", { name: "Vim" })] };
const contractPanes = [
  { pane: "p5", terminal: "t5", tab: "tb5", cwd: "/r/contract", status: null, app: null, program: zsh, focused: false },
  { pane: "p6", terminal: "t6", tab: "tb6", cwd: "/r/contract", status: null, app: null, program: { key: "nvim", name: "Neovim", agent: false, icon: "mods/tabs-run/vim.svg", tint: true }, focused: false },
];

test("a space without agents shows only its own row: no tabs, no chevron to fold them", async () => {
  const h = setup({ more: [contract], morePanes: contractPanes });
  await h.start();
  h.render();
  const ids = h.ids();
  assert.ok(ids.includes("space-s3"), "the space is listed");
  assert.ok(!ids.includes("space-tabs-s3"), "no chevron: it has no tabs to fold");
  assert.ok(ids.includes("space-tabs-s1"), "a space with agents keeps its chevron");
  assert.ok(!ids.some((id) => id.startsWith("tab-") || id === "card-tb5" || id === "card-tb6"), "its Terminal and Vim tabs don't show");
});

// The user's keys: Alt+Up/Down go from space to space down the list as it shows (never to an
// agent card); Alt+Left/Right go from tab to tab inside the space in front, as the tab bar orders
// them (the tabs the list hides too). Both stop at either end.
const NEXT = "herdr-spaces-navigation.next", PREV = "herdr-spaces-navigation.prev";
const RIGHT = "herdr-spaces-navigation.next-tab", LEFT = "herdr-spaces-navigation.prev-tab";

test("Alt+Down/Up go to the next or previous space in the list, never to a tab in it", async () => {
  const h = setup({ more: [contract], morePanes: contractPanes });
  await h.start();
  h.render();
  await h.press(NEXT); // Orchard has two cards below its row: Down still goes to the next space
  assert.deepEqual(h.state.runs.at(-1), { command: "space.select", args: { id: "s2" } });
  const mid = setup({ more: [contract], morePanes: contractPanes, on: "s2" });
  await mid.start();
  mid.render();
  await mid.press(NEXT);
  assert.deepEqual(mid.state.runs.at(-1), { command: "space.select", args: { id: "s3" } });
  await mid.press(PREV);
  assert.deepEqual(mid.state.runs.at(-1), { command: "space.select", args: { id: "s1" } });
});

test("Alt+Up on the first space and Alt+Down on the last do nothing (no going round)", async () => {
  const top = setup({ more: [contract], morePanes: contractPanes });
  await top.start();
  top.render();
  let before = top.state.runs.length;
  await top.press(PREV);
  assert.deepEqual(top.state.runs.slice(before), [], "Orchard is first: Up does nothing");
  const end = setup({ more: [{ ...contract, active: true }], morePanes: contractPanes, on: "s3" });
  await end.start();
  end.render();
  before = end.state.runs.length;
  await end.press(NEXT);
  assert.deepEqual(end.state.runs.slice(before), [], "Contract is last: Down does nothing");
  await end.press(PREV);
  assert.deepEqual(end.state.runs.at(-1), { command: "space.select", args: { id: "s2" } }, "Up from the last still goes up");
});

test("Alt+Right/Left go to the next or previous tab in the space, as the tab bar orders them, hidden ones too", async () => {
  const at = async (front, key) => {
    const h = setup({ front });
    await h.start();
    h.render();
    const before = h.state.runs.length;
    await h.press(key);
    return h.state.runs.slice(before);
  };
  assert.deepEqual(await at("tb1", RIGHT), [{ command: "tab.select", args: { id: "tb2" } }], "to the terminal tab the list hides");
  assert.deepEqual(await at("tb2", RIGHT), [{ command: "tab.select", args: { id: "tb3" } }]);
  assert.deepEqual(await at("tb2", LEFT), [{ command: "tab.select", args: { id: "tb1" } }]);
  assert.deepEqual(await at("tb3", RIGHT), [], "the last tab: Right does nothing (no going round)");
  assert.deepEqual(await at("tb1", LEFT), [], "the first tab: Left does nothing");
});

test("Alt+Left/Right in a space with one tab do nothing, and never change space", async () => {
  const h = setup({ on: "s2" }); // shop-api: one tab
  await h.start();
  h.render();
  const before = h.state.runs.length;
  await h.press(RIGHT);
  await h.press(LEFT);
  assert.deepEqual(h.state.runs.slice(before), []);
});

test("the sidebar watches Claude's status-line folder, so the cards' model rows follow it", async () => {
  const h = harness();
  await h.start();
  await h.drain();
  assert.ok((h.state.watched ?? []).includes("/home/someone/.local/state/claude-statusline"));
});

// Herdr stops a redraw after about 50 ms (GOTCHAS: "This view could not be re-rendered ...
// interrupted"), and each of these hands over the whole list: one redraw reads each once, where it
// read the terminals once per card and the spaces and panes four times each.
test("one redraw asks Herdr for its spaces, panes and terminals once each", async () => {
  const h = setup();
  await h.start();
  fill(h);
  const asked = { spaces: 0, panes: 0, terminals: 0 };
  for (const k of Object.keys(asked)) {
    const real = globalThis.__herdr[k];
    globalThis.__herdr[k] = (...a) => { asked[k]++; return real(...a); };
  }
  h.render();
  assert.ok(["card-tb1", "card-tb3", "card-tb4"].every((id) => h.ids().includes(id)), "three agent cards drawn");
  assert.deepEqual(asked, { spaces: 1, panes: 1, terminals: 1 });
});
