// Unit tests for comment anchors and the diff parser: the pure parts of the engine.
import test from "node:test";
import assert from "node:assert/strict";
import { createAnchor, locateAnchor } from "../anchor.js";
import { parseDiff } from "../git.js";

const PATCH = [
  "diff --git a/file.txt b/file.txt",
  "index 1111111..2222222 100644",
  "--- a/file.txt",
  "+++ b/file.txt",
  "@@ -1,4 +1,5 @@ fn main() {",
  " one",
  "-two",
  "+TWO",
  "+two and a half",
  " three",
  " four",
  "@@ -20,2 +21,2 @@",
  " twenty",
  "-twenty-one",
  "\\ No newline at end of file",
  "+twenty-one!",
].join("\n") + "\n";

const file = (rows, extra = {}) => ({ path: "file.txt", status: " M", rows, note: null, truncated: false, loaded: true, ...extra });
const context = (texts, start = 1) => texts.map((text, index) => ({ kind: "context", old: start + index, new: start + index, text }));

test("parseDiff numbers both sides, skips the file header and keeps hunk headers", () => {
  assert.deepEqual(parseDiff(PATCH), [
    { kind: "hunk", old: null, new: null, text: "@@ -1,4 +1,5 @@ fn main() {" },
    { kind: "context", old: 1, new: 1, text: "one" },
    { kind: "delete", old: 2, new: null, text: "two" },
    { kind: "add", old: null, new: 2, text: "TWO" },
    { kind: "add", old: null, new: 3, text: "two and a half" },
    { kind: "context", old: 3, new: 4, text: "three" },
    { kind: "context", old: 4, new: 5, text: "four" },
    { kind: "hunk", old: null, new: null, text: "@@ -20,2 +21,2 @@" },
    { kind: "context", old: 20, new: 21, text: "twenty" },
    { kind: "delete", old: 21, new: null, text: "twenty-one" },
    { kind: "meta", old: null, new: null, text: "\\ No newline at end of file" },
    { kind: "add", old: null, new: 22, text: "twenty-one!" },
  ]);
});

test("parseDiff: new files, source lines that look like diff headers, CRLF and nothing at all", () => {
  assert.deepEqual(parseDiff("--- /dev/null\n+++ b/new\n@@ -0,0 +1,2 @@\n+--- not a header\n++++ nor this\n"), [
    { kind: "hunk", old: null, new: null, text: "@@ -0,0 +1,2 @@" },
    { kind: "add", old: null, new: 1, text: "--- not a header" },
    { kind: "add", old: null, new: 2, text: "+++ nor this" },
  ]);
  assert.deepEqual(parseDiff("@@ -3 +3 @@\r\n-old\r\n+new\r\n").slice(1), [
    { kind: "delete", old: 3, new: null, text: "old" },
    { kind: "add", old: null, new: 3, text: "new" },
  ], "a carriage return before the line break is not part of the text");
  assert.deepEqual(parseDiff(""), []);
  assert.deepEqual(parseDiff("Binary files a/x and b/x differ\n"), []);
});

test("parseDiff rejects a hunk header it cannot read", () => {
  assert.throws(() => parseDiff("@@ -x,1 +1 @@\n"), { message: "Invalid diff line number" });
  assert.throws(() => parseDiff("@@ \n"), { message: "Missing old hunk range" });
  assert.throws(() => parseDiff("@@ -1 \n"), { message: "Missing new hunk range" });
});

test("createAnchor: no selection is a file note", () => {
  assert.deepEqual(createAnchor(file(parseDiff(PATCH)), null), { lines: null });
});

test("createAnchor records the selected lines and up to two lines either side, per diff side", () => {
  const rows = parseDiff(PATCH);
  assert.deepEqual(createAnchor(file(rows), { side: "new", start: 3, end: 4 }), { lines: {
    selection: { side: "new", start: 3, end: 4 }, selected: ["two and a half", "three"], before: ["one", "TWO"], after: ["four", "twenty"] } });
  assert.deepEqual(createAnchor(file(rows), { side: "old", start: 1, end: 1 }), { lines: {
    selection: { side: "old", start: 1, end: 1 }, selected: ["one"], before: [], after: ["two", "three"] } });
  assert.deepEqual(createAnchor(file(rows), { side: "new", start: 22, end: 22 }).lines.after, []);
});

test("createAnchor refuses selections it could not find again", () => {
  const rows = parseDiff(PATCH), anchor = selection => () => createAnchor(file(rows), selection);
  const range = { message: "Select 1–200 consecutive source lines on one diff side" };
  assert.throws(anchor({ side: "new", start: 0, end: 1 }), range);
  assert.throws(anchor({ side: "new", start: 3, end: 2 }), range);
  assert.throws(() => createAnchor(file(context(Array.from({ length: 300 }, (_, i) => `l${i}`))), { side: "new", start: 1, end: 201 }), range);
  assert.equal(createAnchor(file(context(Array.from({ length: 300 }, (_, i) => `l${i}`))), { side: "new", start: 1, end: 200 }).lines.selected.length, 200);
  assert.throws(anchor({ side: "new", start: 9, end: 9 }), { message: "Start line is not in the diff" });
  assert.throws(anchor({ side: "old", start: 21, end: 22 }), { message: "Selection extends past the diff" });
  assert.throws(anchor({ side: "new", start: 5, end: 6 }), { message: "Selection crosses hidden context; select one contiguous hunk" });
  assert.throws(() => createAnchor(file(rows, { truncated: true }), { side: "new", start: 1, end: 1 }),
    { message: "Line comments are disabled for truncated diffs; use a file note" });
});

test("locateAnchor: a file note is always current; a line note is found where its text is now", () => {
  const before = file(context(["a", "b", "c", "d", "e"]));
  assert.deepEqual(locateAnchor({ lines: null }, before), { found: true, selection: null });
  const anchor = createAnchor(before, { side: "new", start: 3, end: 3 });
  assert.deepEqual(locateAnchor(anchor, before), { found: true, selection: { side: "new", start: 3, end: 3 } });
  const moved = file(context(["new first line", "a", "b", "c", "d", "e"]));
  assert.deepEqual(locateAnchor(anchor, moved), { found: true, selection: { side: "new", start: 4, end: 4 } }, "moved down by one");
});

test("locateAnchor: changed text is outdated; repeated text needs its context to be unique", () => {
  const original = file(context(["x", "same", "y", "p", "same", "q"]));
  const anchor = createAnchor(original, { side: "new", start: 5, end: 5 });
  assert.deepEqual(locateAnchor(anchor, original).selection, { side: "new", start: 5, end: 5 }, "context picks the second 'same'");
  assert.deepEqual(locateAnchor(anchor, file(context(["x", "same", "y", "p", "changed", "q"]))).selection, { side: "new", start: 2, end: 2 },
    "one exact match left: it moves there even without its context");
  assert.deepEqual(locateAnchor(anchor, file(context(["x", "same", "y", "P", "same", "Q"]))), { found: false, selection: null },
    "two matches and no surviving context: never guess");
  assert.deepEqual(locateAnchor(anchor, file(context(["x", "y", "p", "q"]))), { found: false, selection: null });
});

test("locateAnchor: never across a gap in line numbers, never in a truncated preview", () => {
  const original = file(context(["a", "b", "c"]));
  const anchor = createAnchor(original, { side: "new", start: 1, end: 2 });
  const gap = file([...context(["a"], 1), ...context(["b", "c"], 10)]);
  assert.deepEqual(locateAnchor(anchor, gap), { found: false, selection: null }, "'a' and 'b' are no longer adjacent lines");
  assert.deepEqual(locateAnchor(anchor, file(original.rows, { truncated: true })), { found: false, selection: null });
  assert.deepEqual(locateAnchor({ lines: { selection: { side: "new", start: 1, end: 1 }, selected: [], before: [], after: [] } }, original), { found: false, selection: null });
});

test("locateAnchor keeps old-side notes on the old side", () => {
  const rows = parseDiff(PATCH);
  const anchor = createAnchor(file(rows), { side: "old", start: 2, end: 2 });
  assert.deepEqual(anchor.lines.selected, ["two"]);
  assert.deepEqual(locateAnchor(anchor, file(rows)), { found: true, selection: { side: "old", start: 2, end: 2 } });
  assert.deepEqual(locateAnchor(anchor, file(rows.filter(row => row.kind !== "delete"))), { found: false, selection: null }, "the deletion is gone from the diff");
});
