// Tests for cards/linear.js: the Linear row.
import { test } from "node:test";
import assert from "node:assert/strict";
import { issueKey, issuesQuery, parseIssues, linearRow, failedKeys, TEAMS_QUERY } from "../cards/linear.js";

test("the key: first text that holds a workspace team's key, upper-cased", () => {
  const teams = ["BLO", "NH", "FLI"];
  assert.equal(issueKey(["robert/blo-113-requirements", "BLO-9 tab"], teams), "BLO-113");
  assert.equal(issueKey(["develop", "NH-88 token refresh"], teams), "NH-88");
  assert.equal(issueKey(["feature/utf-8-fix", "sha-256", "CVE-2024"], teams), null);
  assert.equal(issueKey([null, undefined, "", "fli-1684"], teams), "FLI-1684");
  assert.equal(issueKey(["blo-113"], []), null);
  assert.equal(issueKey(["xblo-113"], teams), null);
});

test("the teams query asks for keys", () => {
  assert.match(TEAMS_QUERY, /teams\(first: 250\) \{ nodes \{ key \} \}/);
});

test("one query for several issues, as aliases", () => {
  const q = issuesQuery(["BLO-113", "NH-88"]);
  assert.match(q, /i0: issue\(id: "BLO-113"\) \{ identifier title url state \{ name type \} \}/);
  assert.match(q, /i1: issue\(id: "NH-88"\)/);
});

test("parseIssues: each key's issue, null when Linear has none", () => {
  const out = parseIssues({ data: { i0: { identifier: "BLO-113", title: "Import flow requirements", url: "u", state: { name: "In Progress", type: "started" } }, i1: null } }, ["BLO-113", "BLO-999"]);
  assert.equal(out["BLO-113"].title, "Import flow requirements");
  assert.equal(out["BLO-999"], null);
  assert.deepEqual(parseIssues(null, ["A-1"]), {});
});

test("failedKeys: a missing issue fails the whole answer, its alias named in the error's path", () => {
  const json = { errors: [{ message: "Entity not found: Issue", path: ["i1"] }], data: null };
  assert.deepEqual(failedKeys(json, ["FLI-1691", "FLI-999999"]), ["FLI-999999"]);
  assert.deepEqual(failedKeys({ data: { i0: null } }, ["A-1"]), []);
  assert.deepEqual(failedKeys({ errors: [{ message: "boom" }] }, ["A-1"]), []);
});

const issue = (name, type, o = {}) => ({ identifier: "BLO-113", title: "Import flow requirements", url: "https://linear.app/x/issue/BLO-113", state: { name, type }, ...o });
const view = (row) => ({ icon: row.icon, iconTone: row.iconTone, prefix: row.prefix, lead: row.lead, tag: row.tag.parts[0].text, tone: row.tag.tone, strike: row.strike });

test("Linear row by state type: backlog, todo, in progress, in review, done, canceled", () => {
  assert.deepEqual(view(linearRow(issue("Backlog", "backlog"))), { icon: "lin-backlog", iconTone: "muted", prefix: "BLO-113", lead: "Import flow requirements", tag: "Backlog", tone: "muted", strike: false });
  assert.deepEqual(view(linearRow(issue("Todo", "unstarted"))), { icon: "lin-todo", iconTone: "soft", prefix: "BLO-113", lead: "Import flow requirements", tag: "Todo", tone: "muted", strike: false });
  assert.equal(linearRow(issue("Triage", "triage")).icon, "lin-todo");
  assert.deepEqual(view(linearRow(issue("In Progress", "started"))), { icon: "lin-prog", iconTone: "yellow", prefix: "BLO-113", lead: "Import flow requirements", tag: "In Progress", tone: "yellow", strike: false });
  assert.deepEqual(view(linearRow(issue("In Review", "started"))), { icon: "lin-review", iconTone: "green", prefix: "BLO-113", lead: "Import flow requirements", tag: "In Review", tone: "green", strike: false });
  assert.deepEqual(view(linearRow(issue("Done", "completed"))), { icon: "lin-done", iconTone: "purple", prefix: "BLO-113", lead: "Import flow requirements", tag: "Done", tone: "purple", strike: false });
  assert.deepEqual(view(linearRow(issue("Canceled", "canceled"))), { icon: "lin-cancel", iconTone: "muted", prefix: "BLO-113", lead: "Import flow requirements", tag: "Canceled", tone: "muted", strike: true });
  assert.equal(linearRow(issue("Code Review", "started")).tag.tone, "green");
  assert.equal(linearRow(issue("x", "started")).id, "BLO-113");
  assert.equal(linearRow(null), null);
});
