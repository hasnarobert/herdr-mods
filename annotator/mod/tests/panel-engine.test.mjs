// The panel and the engine together, on a real repository: every request the panel makes is
// answered by the real engine, and deliveries go to a fake herdr-core. This is the check that
// the two halves agree on the shape of requests and results.
import test from "node:test";
import assert from "node:assert/strict";
import { createEngine } from "../engine.js";
import { harness } from "./panel-harness.mjs";
import { Fixture, fakeCore, nodeIo } from "./support.mjs";

async function review(t, options = {}) {
  const fixture = await Fixture.create(); t.after(() => fixture.cleanup());
  await fixture.change();
  const core = fakeCore({ cwd: fixture.repo, ...options });
  const h = harness({ engine: createEngine(nodeIo({ stateDir: fixture.state, hc: core.hc })) });
  h.state.scope = { repo: fixture.repo, machine: null };
  h.mod.init({}, h.cx); await h.drain();
  return { fixture, core, h };
}
const changedLine = h => h.mod.data.snapshot.files[0].rows.find(row => row.kind === "add");
async function comment(h, body, row = changedLine(h)) {
  if (row) h.mod.selectLine(row, {}, h.cx); else h.mod.fileNote(h.cx);
  h.mod.editor.set_value(body);
  h.mod.saveComment(h.cx); await h.drain();
}

test("panel + engine: a real diff is read, a line comment saved, and the review sent once", async t => {
  const { core, h } = await review(t);
  assert.equal(h.mod.error, null);
  assert.deepEqual(h.mod.data.snapshot.files.map(file => [file.path, file.loaded]), [["file.txt", true]]);
  assert.deepEqual(changedLine(h), { kind: "add", old: null, new: 2, text: "changed" });

  await comment(h, "Why did this change?");
  assert.equal(h.mod.error, null);
  assert.equal(h.mod.notice, null, "a saved comment shows in the diff; no message");
  assert.deepEqual(h.state.toasts ?? [], []);
  assert.deepEqual(h.mod.data.comments.map(c => [c.body, c.position, c.stale, c.delivery]),
    [["Why did this change?", { side: "new", start: 2, end: 2 }, false, null]]);

  h.mod.beginReviewSend(h.cx);
  h.mod.reviewNote.editor.set_value("Keep the diff small.");
  h.mod.confirmReviewSend(h.cx); await h.drain();
  assert.equal(h.mod.error, null);
  assert.deepEqual(core.sends().map(args => args.slice(0, 4)), [["send", "--if", "idle", "t7"]]);
  const sent = core.sends()[0][4];
  assert.ok(sent.includes("file.txt:2-2 (New)\nWhy did this change?\nSelected source (JSON lines):\n\"changed\"\n"));
  assert.ok(sent.endsWith("\n## General note\n\nKeep the diff small.\n"));
  assert.equal(h.mod.data.comments[0].delivery, "sent");

  h.mod.sendToSession(h.cx); await h.drain();
  assert.equal(core.sends().length, 1, "nothing left to send, nothing sent again");
});

test("panel + engine: edit, mark read, resolve, reopen and delete act on the saved comment", async t => {
  const { h } = await review(t);
  await comment(h, "First");
  await comment(h, "About the whole file", null);
  assert.deepEqual(h.mod.data.comments.map(c => [c.body, c.position]), [["First", { side: "new", start: 2, end: 2 }], ["About the whole file", null]]);

  h.mod.beginEdit(h.mod.data.comments[0], h.cx);
  h.mod.editDraft.editor.set_value("First, reworded");
  h.mod.saveEdit(h.cx); await h.drain();
  assert.equal(h.mod.error, null);
  assert.equal(h.mod.data.comments[0].body, "First, reworded");

  const id = h.mod.data.comments[0].id;
  for (const [op, details, field, expected] of [["read", { id, read: true }, "read", true], ["resolve", { id, resolved: true }, "resolved", true],
    ["resolve", { id, resolved: false }, "resolved", false]]) {
    h.mod.act(op, details, h.cx); await h.drain();
    assert.equal(h.mod.error, null, op);
    assert.equal(h.mod.data.comments[0][field], expected, op);
  }
  h.mod.act("delete", { id: h.mod.data.comments[1].id, expected_body: "About the whole file" }, h.cx); await h.drain();
  assert.equal(h.mod.error, null);
  assert.deepEqual(h.mod.data.comments.map(c => c.body), ["First, reworded"]);

  h.mod.act("export", {}, h.cx); await h.drain();
  assert.ok(h.mod.exportText.includes("First, reworded"));
});

test("panel + engine: a quick question goes to the idle agent once and leaves saved comments alone", async t => {
  const { core, h } = await review(t);
  await comment(h, "Saved, not sent");
  h.mod.beginQuestion({ kind: "selection", selection: { side: "new", start: 2, end: 2 } }, h.cx);
  h.mod.questionDraft.editor.set_value("What does this line do?");
  h.mod.sendQuestion(h.cx); await h.drain();
  assert.deepEqual(h.state.toasts ?? [], [], "a sent question needs no message");
  assert.equal(core.sends().length, 1);
  assert.ok(core.sends()[0][4].startsWith("Human question about code\n"));
  assert.ok(core.sends()[0][4].includes("Question: What does this line do?"));
  assert.equal(h.mod.questionDraft, undefined, "the composer closes after a confirmed send");
  assert.equal(h.mod.data.comments[0].delivery, null);
});

test("panel + engine: a working agent gets reviews but not questions; a blocked one gets nothing", async t => {
  const { core, h } = await review(t, { status: "working" });
  h.state.agents[0].status = "working";
  await comment(h, "For a busy agent");
  h.mod.beginQuestion({ kind: "file" }, h.cx);
  h.mod.questionDraft.editor.set_value("Now?");
  h.mod.sendQuestion(h.cx); await h.drain();
  assert.equal(core.sends().length, 0, "questions wait for an idle agent");
  h.mod.questions.clear();
  h.mod.beginReviewSend(h.cx); h.mod.confirmReviewSend(h.cx); await h.drain();
  assert.deepEqual(core.sends().map(args => args.slice(0, 4)), [["send", "--if", "working", "t7"]]);

  const blocked = await review(t, { status: "blocked" });
  blocked.h.state.agents[0].status = "blocked";
  await comment(blocked.h, "Not while it waits for you");
  blocked.h.mod.beginReviewSend(blocked.h.cx); blocked.h.mod.confirmReviewSend(blocked.h.cx); await blocked.h.drain();
  assert.equal(blocked.core.sends().length, 0);
  assert.equal(blocked.h.mod.data.comments[0].delivery, null);
});

test("panel + engine: each scope reads its own diff and keeps its own comments", async t => {
  const { fixture, h } = await review(t);
  await fixture.git("checkout", "-q", "-b", "feature");
  await fixture.write("second.txt", "committed on the branch\n");
  await fixture.git("add", "second.txt"); await fixture.git("commit", "-q", "-m", "second");
  h.mod.refresh(h.cx, true); await h.drain();
  await comment(h, "On the uncommitted diff");
  assert.deepEqual(h.mod.data.snapshot.files.map(file => file.path), ["file.txt"]);

  h.mod.changeComparison("last_commit", null, h.cx); await h.drain();
  assert.equal(h.mod.error, null);
  assert.deepEqual(h.mod.data.snapshot.scope.comparison, { mode: "last_commit", base: null });
  assert.deepEqual(h.mod.data.snapshot.files.map(file => file.path), ["file.txt", "second.txt"]);
  assert.deepEqual(h.mod.data.comments, []);

  h.mod.changeComparison("branch", null, h.cx); await h.drain();
  assert.equal(h.mod.error, null);
  assert.deepEqual(h.mod.data.snapshot.scope.comparison, { mode: "branch", base: "main" });
  assert.equal(h.mod.base, "main", "the picker shows the base Auto chose");
  assert.deepEqual(h.mod.data.snapshot.files.map(file => file.path), ["file.txt", "second.txt"]);

  h.mod.changeComparison("uncommitted", null, h.cx); await h.drain();
  assert.deepEqual(h.mod.data.comments.map(c => c.body), ["On the uncommitted diff"]);
});

test("panel + engine: outside a repository the panel shows its empty state, not an error", async t => {
  const fixture = await Fixture.create(); t.after(() => fixture.cleanup());
  const h = harness({ engine: createEngine(nodeIo({ stateDir: fixture.state })) });
  h.state.scope = { repo: fixture.dir, machine: null };
  h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  assert.equal(h.mod.error, null);
  assert.equal(h.mod.snapshotError.kind, "not-repository");
  assert.ok(h.nodes.some(node => node.id === "review-empty-checkout"));
});

test("panel + engine: a comment that cannot be saved is reported in an error toast, never as a line in the panel", async t => {
  const { fixture, h } = await review(t);
  h.mod.selectLine(changedLine(h), {}, h.cx);
  h.mod.editor.set_value("About this line");
  await fixture.write("file.txt", "one\nrewritten\nthree\n"); // the line changes before the save
  h.mod.saveComment(h.cx); await h.drain(); h.mod.render(h.cx);
  assert.deepEqual(h.state.toasts.map(toast => [toast.title, toast.level]), [["Comment not saved", "error"]]);
  assert.match(h.state.toasts[0].body, /selected code changed/i);
  assert.equal(h.mod.error, null);
  assert.equal(h.nodes.some(node => node.id === "review-error"), false, "no error card pushes the panel down");
  assert.equal(h.mod.editor.value(), "About this line", "the text is kept");
});
