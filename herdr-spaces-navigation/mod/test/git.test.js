// Tests for cards/git.js and cards/color.js. Run from the mod folder:
//   node --test --test-reporter=spec test/*.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseGitState, gitRow } from "../cards/git.js";
import { mix, solid } from "../cards/color.js";

// What helpers/git-state.sh prints: git status --porcelain=v2 --branch, then @ marker lines.
const out = (...lines) => lines.join("\n") + "\n";
const head = (branch, { oid = "3f9c2a1d0e4b5a6978877665544332211aabbccd", up = `origin/${branch}`, ab = "+0 -0" } = {}) => [
  `# branch.oid ${oid}`,
  `# branch.head ${branch}`,
  ...(up ? [`# branch.upstream ${up}`] : []),
  ...(ab ? [`# branch.ab ${ab}`] : []),
];
const main = ["@top /home/r/repos/orchard", "@common /home/r/repos/orchard/.git", "@remote git@github.com:acme/orchard.git", "@default develop"];
const file = (path) => `1 .M N... 100644 100644 100644 aaaa bbbb ${path}`;

test("branch, ahead/behind, uncommitted files, upstream, repo and default branch", () => {
  const g = parseGitState(out(...head("orc-113-requirements", { ab: "+2 -0" }), file("a.js"), file("b.js"), "? new.txt", "2 R. N... 100644 100644 100644 aaaa bbbb c.js\told.js", ...main));
  assert.equal(g.branch, "orc-113-requirements");
  assert.equal(g.detached, false);
  assert.equal(g.upstream, "origin/orc-113-requirements");
  assert.equal(g.gone, false);
  assert.equal(g.ahead, 2);
  assert.equal(g.behind, 0);
  assert.equal(g.files, 4);
  assert.equal(g.conflicts, 0);
  assert.equal(g.op, null);
  assert.equal(g.linked, false);
  assert.equal(g.repo, "acme/orchard");
  assert.equal(g.defaultBranch, "develop");
  assert.equal(g.merged, false);
});

test("a worktree: the common git folder is not the top's own .git", () => {
  const g = parseGitState(out(...head("orc-120-import-parser"), "@top /home/r/repos/orchard-wt/orc-120", "@common /home/r/repos/orchard/.git"));
  assert.equal(g.linked, true);
});

test("an upstream named without ahead/behind is gone; @merged marks it merged", () => {
  const g = parseGitState(out(...head("orc-104-export", { ab: null }), ...main, "@merged"));
  assert.equal(g.gone, true);
  assert.equal(g.merged, true);
});

test("detached, conflicts and a stopped rebase", () => {
  const g = parseGitState(out(...head("(detached)", { up: null, ab: null }), "u UU N... 100644 100644 100644 100644 a b c x.js", ...main, "@op rebase orc-97-search"));
  assert.equal(g.detached, true);
  assert.equal(g.branch, null);
  assert.equal(g.oid, "3f9c2a1d0e4b5a6978877665544332211aabbccd");
  assert.equal(g.conflicts, 1);
  assert.deepEqual(g.op, { kind: "rebase", branch: "orc-97-search" });
});

test("only github.com remotes give a repo (https or ssh, .git or not)", () => {
  assert.equal(parseGitState(out(...head("x"), "@remote https://github.com/acme/shop-api")).repo, "acme/shop-api");
  assert.equal(parseGitState(out(...head("x"), "@remote https://gitlab.com/a/b.git")).repo, null);
  assert.equal(parseGitState(out(...head("x"))).repo, null);
});

test("nothing parsable is no repo", () => {
  assert.equal(parseGitState(""), null);
  assert.equal(parseGitState("fatal: not a git repository\n"), null);
});

const tagText = (row) => row.tag.parts.map((p) => p.text).join("");

test("git row: commits to push and uncommitted files, arrows coloured", () => {
  const row = gitRow(parseGitState(out(...head("orc-113-requirements", { ab: "+2 -0" }), file("a"), file("b"), file("c"), file("d"), ...main)));
  assert.equal(row.kind, "git");
  assert.equal(row.icon, "branch");
  assert.equal(row.lead, "orc-113-requirements");
  assert.equal(row.suffix, null);
  assert.equal(tagText(row), "↑2 · 4 files");
  assert.equal(row.tag.tone, "muted");
  assert.deepEqual(row.tag.parts[0], { text: "↑2", tone: "green" });
});

test("git row: clean, behind, diverged, one file", () => {
  assert.equal(tagText(gitRow(parseGitState(out(...head("ci/test-db-image"), ...main)))), "clean");
  const behind = gitRow(parseGitState(out(...head("develop", { ab: "+0 -3" }), ...main)));
  assert.equal(tagText(behind), "↓3");
  assert.equal(behind.tag.parts[0].tone, "red");
  assert.equal(tagText(gitRow(parseGitState(out(...head("orc-97-search", { ab: "+2 -5" }), ...main)))), "↑2 ↓5");
  assert.equal(tagText(gitRow(parseGitState(out(...head("main"), file("x"), ...main)))), "1 file");
});

test("git row: never pushed", () => {
  assert.equal(tagText(gitRow(parseGitState(out(...head("qa-88-token-refresh", { up: null, ab: null }), ...main)))), "not pushed");
  assert.equal(tagText(gitRow(parseGitState(out(...head("qa-88", { up: null, ab: null }), file("a"), ...main)))), "not pushed · 1 file");
});

test("git row: a stopped operation says what stopped, with conflicts or paused", () => {
  const conflicted = gitRow(parseGitState(out(...head("(detached)", { up: null, ab: null }), "u UU N... 1 1 1 1 a b c x.js", ...main, "@op rebase orc-97-search")));
  assert.equal(conflicted.icon, "warn");
  assert.equal(conflicted.iconTone, "red");
  assert.equal(conflicted.lead, "Rebasing orc-97-search");
  assert.deepEqual(conflicted.tag, { tone: "red", parts: [{ text: "Conflicts" }] });
  const paused = gitRow(parseGitState(out(...head("orc-1"), ...main, "@op merge")));
  assert.equal(paused.lead, "Merging orc-1");
  assert.deepEqual(paused.tag, { tone: "yellow", parts: [{ text: "Paused" }] });
  assert.equal(gitRow(parseGitState(out(...head("b"), ...main, "@op cherry-pick"))).lead, "Cherry-picking b");
  assert.equal(gitRow(parseGitState(out(...head("b"), ...main, "@op revert"))).lead, "Reverting b");
});

test("git row: detached at a short commit", () => {
  const row = gitRow(parseGitState(out(...head("(detached)", { up: null, ab: null }), ...main)));
  assert.equal(row.icon, "commit");
  assert.equal(row.lead, "detached at 3f9c2a1");
  assert.equal(tagText(row), "clean");
});

test("git row: a worktree says so after the branch", () => {
  const row = gitRow(parseGitState(out(...head("orc-120-import-parser", { ab: "+3 -0" }), file("a"), file("b"), "@top /w/orc-120", "@common /r/orchard/.git")));
  assert.equal(row.suffix, "· worktree");
  assert.equal(tagText(row), "↑3 · 2 files");
});

test("git row: merged when git says so, or when its PR merged and nothing changed since", () => {
  const gone = parseGitState(out(...head("orc-104-export", { ab: null }), ...main, "@merged"));
  assert.deepEqual(gitRow(gone).tag, { tone: "purple", parts: [{ text: "merged" }] });
  const same = parseGitState(out(...head("orc-104-export", { oid: "abc123" }), ...main));
  assert.equal(tagText(gitRow(same, { pr: { state: "MERGED", headRefOid: "abc123" } })), "merged");
  assert.equal(tagText(gitRow(same, { pr: { state: "MERGED", headRefOid: "other" } })), "clean");
  const dirty = parseGitState(out(...head("orc-104-export", { oid: "abc123" }), file("a"), ...main));
  assert.equal(tagText(gitRow(dirty, { pr: { state: "MERGED", headRefOid: "abc123" } })), "1 file");
});

test("git row: an upstream gone but not merged", () => {
  assert.equal(tagText(gitRow(parseGitState(out(...head("old", { ab: null }), ...main)))), "remote gone");
});

test("solid lays a see-through theme colour over the one behind it", () => {
  assert.equal(solid("#ffffff80", "#000000"), "#808080");
  assert.equal(solid("#12121a", "#ffffff"), "#12121a");
  assert.equal(solid("#ffffff00", "#123456"), "#123456");
  assert.equal(solid("rgba(255, 255, 255, 0.5)", "#000000"), "#808080");
});

test("mix blends two hex colours", () => {
  assert.equal(mix("#000000", "#ffffff", 0.5), "#808080");
  assert.equal(mix("#12121a", "#12121a", 0.3), "#12121a");
  assert.equal(mix("#ff0000", "#0000ff", 0), "#ff0000");
  assert.equal(mix("#fff", "#000", 1), "#000000");
  assert.equal(mix("#11223344", "#11223344", 0.5), "#112233");
  assert.equal(mix("nonsense", "#123456", 0.5), "#123456");
});
