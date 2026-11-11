// "Update branch" (the user's ask, 2026-11-11): when GitHub says the PR's branch is behind its
// base, the Behind base step gets a button that sends the PR's Claude session a prompt to bring
// the branch up to date, like Address comments and Fix CI.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register(new URL("./loader.mjs", import.meta.url));
const { default: PrFlow } = await import("../main.js");
const { isBehind, updatePrompt } = await import("../local.js");
const { translator } = await import("../i18n.js");

const t = new Proxy({}, { get: (_t, key) => `#${String(key)}` });
const text = (n) => (typeof n === "string" ? n : (n?.kids ?? []).map(text).join(" "));
const find = (root, id) => { if (root?.key === id) return root; for (const c of root?.kids ?? []) { const f = typeof c === "object" && find(c, id); if (f) return f; } return null; };

const agent = { app: "claude-code", name: "orchard", address: "t9", status: "idle" };
const card = (o = {}) => ({
  url: "https://github.com/acme/orchard/pull/12", repo: "acme/orchard", number: 12, agent,
  status: { name: "behind", ci: { kind: "passed", failed: [] }, review: "approved" },
  pr: { state: "OPEN", isDraft: false, mergeable: "MERGEABLE", mergeStateStatus: "BEHIND", title: "Sort the orders by date",
    headRefName: "orc-12-sort", baseRefName: "develop", headRefOid: "abc123", url: "https://github.com/acme/orchard/pull/12", latestReviews: [] },
  threads: [], ...o,
});
function panel() {
  const p = new PrFlow();
  Object.assign(p, { t: translator("en"), reviewBusy: null, reviewNote: null, copilotAsked: new Map(), opened: new Set(), mergeMethod: null, mergeBypass: null, bypass: new Map() });
  p.subRows = () => null;
  return p;
}
const endRow = { end: true, label: "Behind base", tone: "warn", note: "" };

test("isBehind: an open PR GitHub calls BEHIND its base", () => {
  assert.equal(isBehind(card()), true);
  for (const pr of [{ mergeStateStatus: "CLEAN" }, { mergeStateStatus: "BLOCKED" }, { state: "MERGED" }, { state: "CLOSED" }]) {
    assert.equal(isBehind(card({ pr: { ...card().pr, ...pr } })), false, JSON.stringify(pr));
  }
  assert.equal(isBehind({}), false, "no PR data yet");
});

test("the Behind base step has an Update branch button; other end steps don't", () => {
  const p = panel();
  const row = p.timelineRow(card(), endRow, true, t);
  const button = find(row, "update-branch");
  assert.ok(button, "under Behind base");
  assert.match(text(button), /Update branch/);
  assert.match(text(button), /image:icons\/claude\.svg/, "the Claude mark, like Address comments and Fix CI");
  assert.match(button.tip, /claude-code · orchard/);
  assert.match(button.tip, /develop/, "the tooltip names the base branch");
  const clean = card({ status: { name: "ready", ci: { kind: "passed", failed: [] }, review: "approved" }, pr: { ...card().pr, mergeStateStatus: "CLEAN" } });
  assert.equal(find(p.timelineRow(clean, { ...endRow, label: "Ready to merge" }, true, t), "update-branch"), null);
});

test("it shows on a branch GitHub can update while a check still runs (merge state UNSTABLE)", () => {
  const c = card({ status: { name: "ci_running", ci: { kind: "running", failed: [] }, review: "approved" }, pr: { ...card().pr, mergeStateStatus: "UNSTABLE", viewerCanUpdateBranch: true } });
  assert.ok(find(panel().timelineRow(c, endRow, true, t), "update-branch"));
});

test("pressing it sends the PR's Claude session the update prompt", async () => {
  const p = panel(), sent = [];
  p.sendPrompt = (c, kind, build) => sent.push({ c, kind, build });
  const c = card();
  const button = find(p.updateExtras(c, t), "update-branch");
  button.events.on_click({}, {});
  assert.equal(sent.length, 1);
  assert.equal(sent[0].c, c);
  assert.equal(sent[0].kind, "update");
  assert.equal(await sent[0].build(), updatePrompt(c));
});

test("no session on the branch, or one waiting for an answer: the button is off and says why", () => {
  const p = panel();
  const none = find(p.updateExtras(card({ agent: null }), t), "update-branch");
  assert.equal(none.events.on_click, undefined);
  assert.equal(none.tip, "No Claude session is on this PR's branch");
  const blocked = find(p.updateExtras(card({ agent: { ...agent, status: "blocked" } }), t), "update-branch");
  assert.equal(blocked.events.on_click, undefined);
  assert.match(blocked.tip, /waiting for your answer/);
});

test("while it sends, a spinner; afterwards its note shows under it, and not under the review step", () => {
  const p = panel(), c = card();
  p.reviewBusy = { url: c.url, kind: "update" };
  const busy = find(p.updateExtras(c, t), "update-branch");
  assert.match(text(busy), /svg:mods\/pr-flow\/spinner\.svg/);
  assert.equal(busy.events.on_click, undefined, "one prompt at a time");
  p.reviewBusy = null;
  p.reviewNote = { url: c.url, kind: "update", ok: true, text: "Sent to claude-code · orchard" };
  assert.match(text(p.updateExtras(c, t)), /Sent to claude-code · orchard/);
  assert.doesNotMatch(text(p.reviewExtras(c, t)), /Sent to/, "Address comments' note place stays its own");
  p.reviewNote = { url: c.url, kind: "address", ok: true, text: "Sent to someone else" };
  assert.doesNotMatch(text(p.updateExtras(c, t)), /Sent to/);
});
