// The prompt "Update branch" sends (local.js updatePrompt, 2026-11-11): merge the base in as
// GitHub's own Update branch button does (no rebase, so no force push), resolve conflicts,
// verify, commit; pushing stays with you, like the other prompts.
import test from "node:test";
import assert from "node:assert/strict";
import { updatePrompt } from "../local.js";

const card = { url: "https://github.com/acme/orchard/pull/12", repo: "acme/orchard", number: 12,
  pr: { title: "Sort the orders by date", headRefName: "orc-12-sort", baseRefName: "develop", url: "https://github.com/acme/orchard/pull/12" } };

test("updatePrompt: which PR, its branch and base, and that the base moved on", () => {
  const p = updatePrompt(card);
  assert.match(p, /^Pull request #12 in acme\/orchard is behind its base branch, develop: https:\/\/github\.com\/acme\/orchard\/pull\/12/);
  assert.match(p, /"Sort the orders by date", on orc-12-sort/);
});

test("updatePrompt: fetch, then merge the base in (no rebase, no force push)", () => {
  const p = updatePrompt(card);
  assert.match(p, /`git fetch origin develop`/);
  assert.match(p, /`git merge origin\/develop`/);
  assert.match(p, /don't rebase/i);
  assert.doesNotMatch(p, /git rebase|--force/);
});

test("updatePrompt: conflicts resolved for both sides' intent, or asked about; verified; committed; not pushed", () => {
  const p = updatePrompt(card);
  assert.match(p, /conflict/i);
  assert.match(p, /ask me/i);
  assert.match(p, /tests/);
  assert.match(p, /Don't push until I say so/);
  assert.match(p, /End with/);
});

test("updatePrompt: a title's markup and entities come out plain", () => {
  const p = updatePrompt({ ...card, pr: { ...card.pr, title: "Fix &quot;sort&quot;\n  order" } });
  assert.match(p, /"Fix "sort" order"/);
});
