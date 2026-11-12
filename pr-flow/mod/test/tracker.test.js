import test from "node:test";
import assert from "node:assert/strict";
import { createTracker } from "../tracker.js";

test("the current repository is searched for your open PRs even with no agent in it", async () => {
  const asked = [];
  const gh = {
    mineIn: async (repo) => { asked.push(repo); return [{ url: "https://github.com/acme/orchard/pull/7", headRefName: "orc-7" }]; },
    discover: async () => null, mine: async () => [],
    fetchPr: async () => ({ state: "OPEN", headRefOid: "x", headRefName: "orc-7", updatedAt: "2026-11-10T00:00:00Z" }),
    fetchThreads: async () => ({ threads: [], issues: [] }),
  };
  let saved = {};
  const tracker = createTracker({ gh, remoteOf: async () => null, settings: { pollMs: 30_000, mine: false },
    store: { load: () => ({}), save: (data) => { saved = JSON.parse(JSON.stringify(data)); } } });
  await tracker.tick([], ["acme/orchard"]);
  assert.deepEqual(asked, ["acme/orchard"]);
  assert.ok(saved["https://github.com/acme/orchard/pull/7"], "the PR is tracked");
  await tracker.tick([]);
  assert.deepEqual(asked, ["acme/orchard"], "no current repository: nothing extra asked");
});

test("a card carries the branch its PR was found on, before its data has loaded too", () => {
  const url = "https://github.com/acme/orchard/pull/7";
  const tracker = createTracker({ gh: {}, remoteOf: async () => null, settings: { pollMs: 30_000, mine: false },
    store: { load: () => ({ [url]: { url, repo: "acme/orchard", number: 7, branch: "orc-7", headSha: "", headSeenAt: 0 } }), save: () => {} } });
  const [card] = tracker.cards();
  assert.equal(card.loading, true);
  assert.equal(card.branch, "orc-7");
});
