// providers/codex.js: Codex's token use as the bar's windows. This account reports no 5-hour or
// weekly limits (usage-based), so the bar shows tokens: today and the last 7 days, as counts with
// no bar; red once Codex says the spending cap is reached. Should Codex report limit windows, those
// show as percentages like Claude's instead. The bar's views of count windows are here too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { codexProvider, parse, planName } from "../providers/codex.js";
import { PROVIDERS } from "../providers/index.js";
import { barModel, cardModel, chooseDensity, segmentView } from "../lib/view.js";
import { effectivePrefs } from "../lib/prefs.js";

const NOW = 1797419000;
const usage = (extra = {}) => JSON.stringify({
  today: { input: 1600000, cached: 1200000, output: 65000, responses: 30 },
  week: { input: 9000000, cached: 6500000, output: 300000, responses: 140 },
  since: { today: NOW - 40000, week: NOW - 7 * 86400 },
  limits: { limit_id: "codex", primary: null, secondary: null, credits: { has_credits: true }, spend_control_reached: null, plan_type: "self_serve_business_usage_based", rate_limit_reached_type: null },
  limitsAt: NOW - 600,
  ...extra,
});

test("the provider: Codex, after the two Claude accounts, read by its own helper from ~/.codex", () => {
  assert.deepEqual(PROVIDERS.map((p) => p.id), ["claude", "claude-<work>", "codex"]);
  const p = codexProvider();
  assert.deepEqual([p.id, p.name, p.configDir, p.icon, p.helper, p.program], ["codex", "Codex", ".codex", "icons/codex.svg", "helpers/codex-usage.py", "python3"]);
});

test("tokens today and over 7 days: what was sent fresh plus what came back, cached input apart", () => {
  const r = parse(usage(), NOW);
  assert.equal(r.status, "ok");
  assert.equal(r.plan, "business");
  assert.deepEqual(r.windows.map((w) => [w.id, w.short, w.long, w.percent, w.count, w.text, w.level]), [
    ["today", "today", "Today", null, 465000, "465k", "ok"],
    ["week", "wk", "7 days", null, 2800000, "2.8M", "ok"],
  ]);
  assert.equal(r.windows[0].detail, "400k new input · 1.2M cached · 65k output · 30 responses");
});

test("the spending cap reached: both counts red, and the detail says so", () => {
  const r = parse(usage({ limits: { ...JSON.parse(usage()).limits, spend_control_reached: true } }), NOW);
  assert.deepEqual(r.windows.map((w) => w.level), ["hot", "hot"]);
  assert.match(r.windows[0].detail, /^Spending cap reached · /);
});

test("limit windows reported by Codex: 5-hour and weekly percentages, as Claude's", () => {
  const limits = { ...JSON.parse(usage()).limits, primary: { used_percent: 22.4, window_minutes: 300, resets_at: NOW + 3600 }, secondary: { used_percent: 61, window_minutes: 10080, resets_at: NOW + 86400 }, plan_type: "plus" };
  const r = parse(usage({ limits }), NOW);
  assert.deepEqual(r.windows.map((w) => [w.id, w.short, w.percent, w.resetsAt, w.durationSec]), [
    ["primary", "5h", 22, NOW + 3600, 5 * 3600], ["secondary", "wk", 61, NOW + 86400, 7 * 86400],
  ]);
  assert.equal(r.plan, "plus");
});

test("no output or not the helper's JSON: an error report", () => {
  assert.equal(parse("", NOW).status, "error");
  assert.equal(parse("Traceback (most recent call last):", NOW).status, "error");
});

test("planName: Codex's plan types as a plan badge; unknown ones none", () => {
  assert.deepEqual(["self_serve_business_usage_based", "plus", "pro", "team", "enterprise", "free", "weird", null].map(planName),
    ["business", "plus", "pro", "team", "enterprise", "free", null, null]);
});

test("a count on the bar: its label and number, no bar and no tick; a plain number, the cap red", () => {
  const [today] = parse(usage(), NOW).windows;
  assert.deepEqual(segmentView(today, NOW), { id: "today", short: "today", text: "465k", brief: "465k", level: "ok", fill: null, tick: null, expired: false });
  const capped = parse(usage({ limits: { ...JSON.parse(usage()).limits, spend_control_reached: true } }), NOW).windows[0];
  assert.equal(segmentView(capped, NOW).level, "hot");
});

test("a count in the panel: the number, no bar, its detail on the line below", () => {
  const report = parse(usage(), NOW);
  const card = cardModel({ codex: { report, lastGood: report, installed: true } }, NOW, [codexProvider()]);
  const [g] = card.groups;
  assert.deepEqual([g.name, g.plan], ["Codex", "Business"]);
  assert.deepEqual(g.rows.map((r) => [r.long, r.percent, r.fill, r.left, r.detail]), [
    ["Today", "465k", null, "", "400k new input · 1.2M cached · 65k output · 30 responses"],
    ["7 days", "2.8M", null, "", "2.5M new input · 6.5M cached · 300k output · 140 responses"],
  ]);
});

test("a count takes no bar's room when the bar picks its density", () => {
  const report = parse(usage(), NOW);
  const model = barModel({ codex: { report, lastGood: report, installed: true } }, effectivePrefs(null, {}), NOW, [codexProvider()]);
  // Codex (20 + 7·5+8) + today (8 + 6.5·5 + 7·4+12) + wk (8 + 6.5·2 + 7·4+12) = 63 + 80.5 + 61
  assert.equal(chooseDensity(model, 205), 0, "labels and numbers fit, with no bars to add");
  assert.equal(chooseDensity(model, 200), 2, "a count is as wide with or without room for bars: next, the labels go");
});
