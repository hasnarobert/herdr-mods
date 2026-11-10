// Tests for cards/card.js: one agent tab's card.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cardModel, prBranch, ciBranch, keyTexts, cardTargets } from "../cards/card.js";

const MIN = 60_000, NOW = 1_800_000_000_000;
const tab = (o = {}) => ({ id: "tb1", name: "ORC-113 requirements", named: true, status: "working", settled: false, settled_at: null, changed_at: NOW - 2 * MIN, working_since: NOW - 4 * MIN, active: true, ...o });
const pane = (o = {}) => ({ pane: "p1", terminal: "t1", tab: "tb1", cwd: "/r/orchard", status: "working", program: { agent: true, name: "Claude Code" }, ...o });
const git = (o = {}) => ({ branch: "orc-113-requirements", detached: false, oid: "abc", upstream: "origin/orc-113-requirements", gone: false, ahead: 2, behind: 0, files: 4, conflicts: 0, op: null, linked: false, repo: "acme/orchard", defaultBranch: "develop", merged: false, ...o });
const pr = { number: 482, title: "Requirements", url: "u", state: "OPEN", isDraft: true, reviewDecision: null, mergeable: "MERGEABLE", headRefOid: "abc" };
const issue = { identifier: "ORC-113", title: "Import flow", url: "l", state: { name: "In Progress", type: "started" } };
const tasks = [{ id: "1", subject: "A", activeForm: "A", status: "completed" }, { id: "2", subject: "B", activeForm: "B", status: "in_progress" }];

test("a working agent: state, age since it started working, every row in order", () => {
  const card = cardModel({
    tab: tab(), pane: pane(), shown: true, now: NOW,
    data: { git: git(), gh: { pr, checks: [{ name: "a", phase: "running" }] }, issue, agent: { tasks, subs: [{ id: "s", name: "Explore", summary: "x", status: "working", since: NOW, born: NOW }] }, children: [] },
  });
  assert.equal(card.state, "working");
  assert.equal(card.age, "4m");
  assert.equal(card.title, "ORC-113 requirements");
  assert.equal(card.selected, true);
  assert.equal(card.settled, false);
  assert.deepEqual(card.rows.map((r) => r.kind), ["git", "pr", "ci", "linear", "todo", "subs"]);
});

test("the model row always comes first, before git", () => {
  const card = cardModel({ tab: tab(), pane: pane(), now: NOW, data: { git: git(), model: { model: "Opus 5.5", effort: "xhigh", context: 56 } } });
  assert.deepEqual(card.rows.map((r) => r.kind), ["model", "git"]);
  assert.deepEqual(cardModel({ tab: tab(), pane: pane(), now: NOW, data: { git: null, model: { model: "Opus 5.5", effort: null, context: 3 } } }).rows.map((r) => r.kind), ["model"]);
});

test("other states: age since the last change; no status yet is unknown", () => {
  assert.equal(cardModel({ tab: tab({ status: "blocked", working_since: null }), pane: pane({ status: "blocked" }), now: NOW, data: {} }).state, "blocked");
  const done = cardModel({ tab: tab({ status: "done", working_since: null, changed_at: NOW - 12 * MIN }), pane: pane({ status: "done" }), now: NOW, data: {} });
  assert.equal(done.state, "done");
  assert.equal(done.age, "12m");
  assert.equal(cardModel({ tab: tab({ status: "idle", working_since: null }), pane: pane({ status: "idle" }), now: NOW, data: {} }).state, "idle");
  const fresh = cardModel({ tab: tab({ status: null, working_since: null, changed_at: null }), pane: pane({ status: null }), now: NOW, data: {} });
  assert.equal(fresh.state, "unknown");
  assert.equal(fresh.age, "starting…");
  assert.deepEqual(fresh.rows, []);
});

test("a settled tab folds to one line saying since when", () => {
  const card = cardModel({ tab: tab({ settled: true, settled_at: NOW - 26 * 60 * MIN, status: "idle", working_since: null }), pane: pane({ status: "idle" }), now: NOW, data: { git: git() } });
  assert.equal(card.settled, true);
  assert.equal(card.age, "settled · 1d");
  assert.deepEqual(card.rows, []);
});

test("rows only where there is something: no repo, no PR, no checks, no issue", () => {
  assert.deepEqual(cardModel({ tab: tab(), pane: pane(), now: NOW, data: { git: null } }).rows, []);
  assert.deepEqual(cardModel({ tab: tab(), pane: pane(), now: NOW, data: { git: git(), gh: { pr: null, checks: null } } }).rows.map((r) => r.kind), ["git"]);
});

test("the git row knows the PR, so a squash-merged branch says merged", () => {
  const card = cardModel({ tab: tab(), pane: pane(), now: NOW, data: { git: git({ ahead: 0, files: 0 }), gh: { pr: { ...pr, state: "MERGED", isDraft: false }, checks: [] } } });
  assert.equal(card.rows[0].tag.parts[0].text, "merged");
});

test("a merged or closed PR shows only while the branch is still where the PR left it", () => {
  const old = { ...pr, number: 1, state: "CLOSED", isDraft: false, headRefOid: "old" };
  const kinds = (p, g = git()) => cardModel({ tab: tab(), pane: pane(), now: NOW, data: { git: g, gh: { pr: p, checks: null } } }).rows.map((r) => r.kind);
  assert.deepEqual(kinds(old), ["git"]); // develop moved on since PR #1
  assert.deepEqual(kinds({ ...old, headRefOid: "abc" }), ["git", "pr"]); // the branch is the PR's head
  assert.deepEqual(kinds({ ...old, state: "MERGED", headRefOid: "abc" }), ["git", "pr"]);
  assert.deepEqual(kinds({ ...pr, headRefOid: "elsewhere" }), ["git", "pr"]); // an open PR always shows
});

test("Herdr child terminals count as subagents, beside Claude's own", () => {
  const card = cardModel({ tab: tab(), pane: pane(), now: NOW, data: { git: git(), agent: { tasks: null, subs: [] },
    children: [{ address: "t9", name: null, title: "test-runner · running tests", status: "working", program: { name: "Claude Code" } }] } });
  const subs = card.rows.find((r) => r.kind === "subs");
  assert.equal(subs.lead, "1 subagent");
  assert.equal(subs.subs[0].terminal, "t9");
  assert.equal(subs.subs[0].name, "test-runner · running tests");
  assert.equal(subs.subs[0].status, "working");
});

test("prBranch: no lookup on the default branch, main/master, detached, or without a GitHub repo", () => {
  assert.equal(prBranch(git()), "orc-113-requirements");
  assert.equal(prBranch(git({ branch: "develop" })), null);
  assert.equal(prBranch(git({ branch: "main", defaultBranch: null })), null);
  assert.equal(prBranch(git({ branch: "master", defaultBranch: null })), null);
  assert.equal(prBranch(git({ detached: true, branch: null })), null);
  assert.equal(prBranch(git({ repo: null })), null);
  assert.equal(prBranch(null), null);
});

test("cardTargets: one card per tab with an agent, for its root agent (the focused one first)", () => {
  const agentProg = { agent: true, name: "Claude Code", key: "claude" }, shell = { agent: false, shell: true, name: "zsh" };
  const sp = [
    { id: "s1", machine: null, tabs: [{ id: "a" }, { id: "b" }, { id: "c" }] },
    { id: "far/s2", machine: "far", tabs: [{ id: "far/d" }] },
  ];
  const ps = [
    { pane: "p1", tab: "a", terminal: "t1", cwd: "/r/orchard", app: "claude-code", program: agentProg, focused: false },
    { pane: "p2", tab: "a", terminal: "t2", cwd: "/r/orchard", app: "claude-code", program: agentProg, focused: true }, // a child of t1
    { pane: "p3", tab: "b", terminal: "t3", cwd: "/r/x", program: shell },
    { pane: "p4", tab: "c", terminal: "t4", cwd: "/r/y", app: "codex", program: { agent: true, name: "Codex", key: "codex" } },
    { pane: "p5", tab: "c", terminal: "t5", cwd: "/r/y", app: "claude-code", program: agentProg, focused: true },
    { pane: "far/p6", tab: "far/d", terminal: "far/t6", cwd: "/srv/app", app: "claude-code", program: agentProg },
    { pane: "m1", tab: "a", terminal: null, mod: "files", program: null },
  ];
  const ts = [{ address: "t1", parent: null }, { address: "t2", parent: "t1" }, { address: "t4", parent: null }, { address: "t5", parent: null }];
  const out = cardTargets(sp, ps, ts);
  assert.deepEqual(out.map((x) => [x.tab.id, x.pane.pane, x.on, x.cwd, x.claude]), [
    ["a", "p1", null, "/r/orchard", true],
    ["c", "p5", null, "/r/y", true],
    ["far/d", "far/p6", "far", "/srv/app", true],
  ]);
  assert.equal(out[0].space.id, "s1");
  assert.equal(cardTargets(sp, [ps[3]], ts)[0].claude, false);
});

test("ciBranch: CI on any branch of a GitHub repo, the default one too; never detached", () => {
  assert.equal(ciBranch(git({ branch: "develop" })), "develop");
  assert.equal(ciBranch(git({ branch: "main", defaultBranch: null })), "main");
  assert.equal(ciBranch(git({ detached: true, branch: null })), null);
  assert.equal(ciBranch(git({ repo: null })), null);
  assert.equal(ciBranch(null), null);
});

test("on the default branch: its CI shows, its PRs never do", () => {
  const card = cardModel({ tab: tab(), pane: pane(), now: NOW, data: { git: git({ branch: "develop" }), gh: { pr: { ...pr, isDraft: false }, checks: [{ name: "a", phase: "passed" }] } } });
  assert.deepEqual(card.rows.map((r) => r.kind), ["git", "ci"]);
});

test("keyTexts: where an issue key is looked for, in order", () => {
  assert.deepEqual(keyTexts({ git: git(), tab: tab(), pr }), ["orc-113-requirements", "ORC-113 requirements", "Requirements"]);
  assert.deepEqual(keyTexts({ git: null, tab: tab({ named: false, name: "2" }), pr: null }), []);
});
