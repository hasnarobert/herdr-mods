import test from "node:test";
import assert from "node:assert/strict";
import * as review from "../review.js";
import { harness } from "./panel-harness.mjs";

// Menus are Popovers: Herdr opens them on a press of their face and reports it to the panel.
function openMenu(h, id) {
  h.nodes.filter(node => node.id === id).at(-1).events.on_open_change(true, h.cx);
  h.nodes.length = 0; h.mod.render(h.cx);
}

function openFullOptions(h) { openMenu(h, "full-review-options"); }

test("sidebar watcher ignores unrelated writes and batches relevant bursts", async () => {
  const h = harness();
  h.state.watchEvents = [
    ["/app-home/data/cache.json"], ["/app-home/shared.json.tmp.42.1"],
    ...Array.from({ length: 100 }, () => ["/app-home/view.json"]),
    ["/app-home/shared.json"], ["/app-home/layouts/.state/task-groups.json"],
  ];
  let syncs = 0;
  h.mod.syncSidebar = () => { syncs++; };
  h.mod.init({}, h.cx); await h.drain();
  assert.equal(syncs, 0);
  assert.equal(h.state.timers?.length ?? 0, 1);
  h.state.timers[0].fire();
  assert.equal(syncs, 1);
  h.mod.queueSidebarSync(["/app-home/view.json"], h.cx);
  assert.equal(h.state.timers.length, 2);
  h.state.timers[1].fire();
  assert.equal(syncs, 2);
});

test("unrelated watcher events never schedule sidebar work", async () => {
  const h = harness();
  h.state.watchEvents = [["/app-home/mods/annotator/main.js"], ["/app-home/window.json"]];
  h.mod.init({}, h.cx); await h.drain();
  assert.equal(h.state.timers?.length ?? 0, 0);
});

test("closing cancels pending sidebar work", async () => {
  const h = harness();
  h.state.watchEvents = [["/app-home"]];
  let syncs = 0;
  h.mod.syncSidebar = () => { syncs++; };
  h.mod.init({}, h.cx); await h.drain();
  assert.equal(h.state.timers?.length ?? 0, 1);
  h.mod.close(); h.state.timers[0].fire();
  assert.equal(syncs, 0);
});

test("saving sends the reviewed source anchor and keeps text on stale-code refusal", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.selection = { side: "new", start: 2, end: 2 };
  h.mod.editor.set_value("Keep my draft");
  h.state.reply = () => ({ code: 0, stdout: JSON.stringify({ ok: false, error: "The selected code changed" }) });
  h.mod.saveComment(h.cx); await h.drain();
  const request = h.requests.find(request => request.op === "add");
  assert.deepEqual(request.reviewed, { branch: "main", head: "head1", baseline: null,
    anchor: { lines: { selection: { side: "new", start: 2, end: 2 }, selected: ["changed"], before: [], after: [] } } });
  assert.equal(h.mod.editor.value(), "Keep my draft");
});

test("copy confirmation animates on the clicked button, resets, and cancels old timers", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  const button = id => h.mod.button(id, "Copy error", cx => h.mod.copyText("error detail", cx));
  button("copy-error"); h.nodes.at(-1).events.on_click({}, h.cx);
  assert.equal(h.state.clipboard, "error detail");
  button("copy-error");
  assert.ok(h.nodes.at(-1).children.includes("✓ Copied"));
  assert.equal(h.nodes.at(-1).opacity, 0.72);
  assert.deepEqual(Array.from(h.nodes.at(-1).transition), ["opacity", 140]);
  const first = h.state.timers.at(-1);
  button("copy-path"); h.nodes.at(-1).events.on_click({}, h.cx);
  assert.equal(first.cancelled, true); first.fire();
  assert.equal(h.mod.copiedId, "copy-path");
  h.state.timers.at(-1).fire();
  assert.equal(h.mod.copiedId, null);
  button("copy-error");
  assert.ok(h.nodes.at(-1).children.includes("Copy error"));
  h.nodes.at(-1).events.on_click({}, h.cx); h.mod.close();
  assert.equal(h.state.timers.at(-1).cancelled, true);
});

for (const full of [false, true]) test(`${full ? "full" : "sidebar"} opens a send composer only on request and preserves cancelled notes`, async () => {
  const h = harness(); h.state.props = full ? { presentation: "full" } : {};
  h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  assert.equal(h.nodes.some(node => node.id === "review-general-note"), false);
  h.nodes.find(node => node.id === (full ? "full-send" : "send-review")).events.on_click({}, h.cx);
  await h.drain();
  assert.equal(h.requests.some(request => request.op === "send"), false);
  h.nodes.length = 0; h.mod.render(h.cx);
  assert.equal(h.nodes.some(node => node.id === "review-general-note"), true);
  assert.equal(h.state.focusedInput, h.mod.reviewNote.editor);
  h.mod.reviewNote.editor.set_value("Overall direction");
  h.nodes.find(node => node.id === "review-send-cancel").events.on_click({}, h.cx);
  assert.equal(h.mod.reviewSendOpen, false);
  assert.equal(h.mod.reviewNote.editor.value(), "Overall direction");
  h.mod.beginReviewSend(h.cx); h.nodes.length = 0; h.mod.render(h.cx);
  h.nodes.find(node => node.id === "review-send-confirm").events.on_click({}, h.cx); await h.drain();
  assert.equal(h.requests.filter(request => request.op === "send").length, 1);
  assert.equal(h.requests.at(-1).note, "Overall direction");
  assert.equal(h.mod.reviewSendOpen, false);
});

test("send confirmation refuses a replacement recipient and allows a note-only review", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.beginReviewSend(h.cx);
  h.state.agents.push({ address: "t8", pane: "p8", space: "space1", tab: "tab1", status: "idle" });
  h.state.focus = { terminal: "t8", pane: "p8" };
  h.mod.confirmReviewSend(h.cx); await h.drain();
  assert.equal(h.requests.some(request => request.op === "send"), false);
  assert.match(h.mod.notice, /source chat changed/i);
  h.mod.cancelReviewSend(h.cx); h.mod.data.comments = [];
  h.mod.beginReviewSend(h.cx);
  assert.equal(h.mod.reviewSendOpen, true);
  h.mod.reviewNote.editor.set_value("Note only");
  h.mod.confirmReviewSend(h.cx); await h.drain();
  assert.equal(h.requests.at(-1).op, "send");
  assert.equal(h.requests.at(-1).target, "t8");
});

test("Escape and review navigation close confirmation without dropping its note", async () => {
  for (const action of ["escape", "file", "selection", "comparison", "checkout", "branch"]) {
    const h = harness(); h.mod.init({}, h.cx); await h.drain();
    h.mod.beginReviewSend(h.cx); h.mod.reviewNote.editor.set_value("Keep this direction");
    const note = h.mod.reviewNote;
    if (action === "escape") h.mod.handleKey({ key: "escape" }, h.cx);
    if (action === "file") h.mod.selectFile("a.rs", h.cx);
    if (action === "selection") h.mod.selectLine(h.mod.data.snapshot.files[0].rows[0], {}, h.cx);
    if (action === "comparison") h.mod.changeComparison("last_commit", null, h.cx);
    if (action === "checkout") { h.state.scope = { repo: "/another", machine: null }; h.mod.refresh(h.cx); }
    if (action === "branch") {
      h.state.reply = async () => {
        const data = h.snapshot(); data.snapshot.branch = "another";
        return { code: 0, stdout: JSON.stringify({ ok: true, data }) };
      };
      h.mod.refresh(h.cx, true);
    }
    await h.drain();
    assert.equal(h.mod.reviewSendOpen, false, action);
    assert.equal(h.mod.reviewSend, null, action);
    assert.equal(note.editor.value(), "Keep this direction", action);
    h.mod.confirmReviewSend(h.cx); await h.drain();
    assert.equal(h.requests.some(request => request.op === "send"), false, action);
  }
});

test("full reader keeps compact chrome and reveals secondary controls only on demand", async () => {
  const h = harness(); h.state.props = { presentation: "full" };
  h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  for (const [id, height] of [["full-review-header", 42], ["full-view-toolbar", 34], ["full-file-toolbar", 34], ["full-review-footer", 40]]) {
    assert.equal(h.nodes.find(node => node.id === id).height, height);
  }
  for (const id of ["full-unread", "full-syntax", "full-context-all", "full-ask-file", "full-new-file-comment", "review-general-note"]) {
    assert.equal(h.nodes.some(node => node.id === id), false, id);
  }
  openFullOptions(h);
  assert.equal(h.nodes.some(node => node.id === "full-unread"), true);
  assert.equal(h.nodes.some(node => node.id === "full-syntax"), true);
  openMenu(h, "full-file-actions");
  assert.equal(h.nodes.some(node => node.id === "full-context-all"), true);
  assert.equal(h.nodes.some(node => node.id === "full-ask-file"), true);
});

for (const full of [false, true]) test(`${full ? "full" : "sidebar"} omits repeated composer and footer instructions`, async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.full = full; h.mod.editor.set_value("Draft"); h.mod.render(h.cx);
  const text = h.nodes.flatMap(node => node.children).filter(child => typeof child === "string").join("\n");
  assert.doesNotMatch(text, /General note · sent after|saves this comment|saves · not sent|Saved comments join|Save your draft|Read markers are local|One click submits/);
});

test("switching worktrees supersedes a pending snapshot without waiting for the old remote", async () => {
  const h = harness(), pending = [];
  h.state.reply = request => {
    if (request.op !== "snapshot") return { code: 0, stdout: JSON.stringify({ ok: true, data: {} }) };
    const data = h.snapshot();
    return new Promise(resolve => pending.push(() => resolve({ code: 0, stdout: JSON.stringify({ ok: true, data }) })));
  };
  h.mod.init({}, h.cx);
  await new Promise(setImmediate);
  assert.equal(pending.length, 1);
  h.state.scope = { repo: "/new-checkout", machine: null };
  h.mod.render(h.cx);
  assert.equal(JSON.parse(h.mod.context).scope.repo, "/new-checkout", "new checkout must load while old snapshot is pending");
  await new Promise(setImmediate);
  assert.equal(pending.length, 2);
  pending[0]();
  await new Promise(setImmediate);
  assert.equal(h.mod.busy, true, "old completion must not unlock the new request");
  assert.equal(h.mod.data, null, "old checkout must not reappear");
  pending[1](); await h.drain();
  assert.equal(h.mod.data.snapshot.scope.repo, "/new-checkout");
  assert.equal(h.mod.busy, false);
});

for (const full of [false, true]) test(`${full ? "full" : "sidebar"} review includes a general note and supports note-only sends`, async () => {
  const h = harness(); h.state.props = full ? { presentation: "full" } : {};
  h.mod.init({}, h.cx); await h.drain();
  h.mod.data.comments = [];
  h.mod.reviewNote.editor.set_value("Please keep this change small.");
  h.mod.render(h.cx);
  assert.equal(h.nodes.some(n => n.id === "review-general-note"), false);
  h.nodes.filter(n => n.id === (full ? "full-send" : "send-review")).at(-1).events.on_click(null, h.cx);
  h.nodes.length = 0; h.mod.render(h.cx);
  assert.ok(h.nodes.some(n => n.id === "review-general-note"));
  h.nodes.find(n => n.id === "review-send-confirm").events.on_click(null, h.cx);
  await h.drain();
  assert.equal(h.requests.at(-1).note, "Please keep this change small.");
  assert.equal(h.mod.reviewNote.editor.value(), "");
});

test("general notes stay with their checkout and are included in exports", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.reviewNote.editor.set_value("General direction");
  h.mod.act("export", {}, h.cx); await h.drain();
  assert.equal(h.requests.at(-1).note, "General direction");
  assert.equal(h.mod.reviewNote.editor.value(), "General direction");
  h.state.scope = { repo: "/other", machine: null }; h.mod.refresh(h.cx); await h.drain();
  assert.equal(h.mod.reviewNote.editor.value(), "");
  h.state.scope = { repo: "/checkout", machine: null }; h.mod.refresh(h.cx); await h.drain();
  assert.equal(h.mod.reviewNote.editor.value(), "General direction");
});

test("failed general note sends keep text and require checking chat before retry", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.reviewNote.editor.set_value("Keep this note");
  h.state.reply = request => { if (request.op === "send") throw new Error("Delivery not confirmed"); };
  h.mod.beginReviewSend(h.cx); h.mod.confirmReviewSend(h.cx); await h.drain();
  assert.equal(h.mod.reviewNote.editor.value(), "Keep this note");
  assert.equal(h.mod.reviewSendOpen, true);
  h.mod.confirmReviewSend(h.cx); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "send").length, 1);
  h.mod.render(h.cx);
  h.nodes.filter(n => n.id === "review-note-checked").at(-1).events.on_click(null, h.cx);
  h.state.reply = null; h.mod.confirmReviewSend(h.cx); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "send").length, 2);
  assert.equal(h.mod.reviewNote.editor.value(), "");
});

test("review and confirm sends once; rendering and opening the composer never send", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  assert.ok(h.nodes.some(n => n.id === "diff-0"));
  assert.ok(h.nodes.some(n => n.id === "note-note1"));
  assert.ok(h.nodes.some(n => n.id === "save-note"));
  assert.equal(h.requests.length, 1); // One snapshot; rendering never sends.
  assert.equal(h.mod.currentSession().address, "t7");
  h.nodes.filter(n => n.id === "send-review").at(-1).events.on_click(null, h.cx);
  assert.equal(h.mod.busy, false);
  assert.equal(h.requests.some(request => request.op === "send"), false);
  h.mod.confirmReviewSend(h.cx);
  assert.equal(h.mod.busy, true);
  h.mod.confirmReviewSend(h.cx); // A second click during delivery cannot enqueue another send.
  await h.drain();
  assert.equal(h.requests.at(-1).op, "send"); assert.equal(h.requests.at(-1).target, "t7");
  assert.equal(h.requests.filter(r => r.op === "send").length, 1);
  h.mod.render(h.cx);
  assert.ok(!h.nodes.some(n => n.id === "cancel-send"));
});

test("read-only comments are selectable literal text and Copy preserves their exact body", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  const body = '<img src="https://example.invalid/a.png">\nKeep & copy this';
  h.mod.data.comments[0].body = body; h.mod.render(h.cx);
  const view = h.state.textViews.find(v => v.id === "comment-body-note1");
  assert.ok(view.html.includes("&lt;img")); assert.ok(!view.html.includes("<img"));
  assert.ok(view.html.includes("<br>"));
  assert.equal(h.nodes.find(n => n.id === "comment-body-note1").selectable, true);
  const before = h.requests.length;
  h.nodes.find(n => n.id === "copy-comment-note1").events.on_click(null, h.cx);
  assert.equal(h.state.clipboard, body); assert.equal(h.requests.length, before);
});

test("Copy diff/selection works during refresh without losing source text or draft intent", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  const file = h.mod.data.snapshot.files[0];
  file.rows = [{ kind: "delete", old: 2, new: null, text: "\told <value>" }, { kind: "add", old: null, new: 2, text: "\tnew λ & value" }];
  h.mod.selection = { side: "old", start: 2, end: 2 }; h.mod.busy = true;
  const before = h.requests.length; h.mod.copyItems(file);
  h.nodes.find(n => n.id === "copy-selection").events.on_click(null, h.cx);
  assert.equal(h.state.clipboard, "\told <value>");
  h.nodes.find(n => n.id === "copy-diff").events.on_click(null, h.cx);
  assert.equal(h.state.clipboard, "-\told <value>\n+\tnew λ & value");
  assert.equal(h.mod.selection.side, "old"); assert.equal(h.requests.length, before);
});

test("dragging inline comment text does not activate editing or comment actions", async () => {
  const h = harness(); h.state.props = { presentation: "full" };
  h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  h.state.diffList.render(2);
  assert.equal(h.nodes.find(n => n.id === "inline-body-note1").selectable, true);
  const frame = h.nodes.find(n => n.id === "full-diff-frame");
  frame.events.on_mouse_down({ local_position: { x: 10, y: 50 } });
  frame.events.on_mouse_up({ local_position: { x: 180, y: 50 } });
  h.nodes.find(n => n.id === h.state.diffList.id).events.on_item_click("notes-row-0", h.cx);
  assert.equal(h.mod.editDraft, undefined); assert.equal(h.mod.activeComment, null);
});

test("inline edit saves only that note, preserves later edits, and blocks accidental batch send", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.beginEdit(h.mod.data.comments[0], h.cx);
  h.mod.editDraft.editor.set_value("First edit");
  h.mod.sendToSession(h.cx); assert.equal(h.requests.filter(r => r.op === "send").length, 0);
  h.state.reply = async request => {
    if (request.op === "edit") h.mod.editDraft.editor.set_value("Later edit");
    const data = h.snapshot(); data.comments[0].body = request.body;
    return { code: 0, stdout: JSON.stringify({ ok: true, data }) };
  };
  h.mod.saveEdit(h.cx); await h.drain();
  assert.equal(h.requests.at(-1).op, "edit");
  assert.equal(h.requests.at(-1).expected_body, "Inline note");
  assert.equal(h.mod.editDraft.editor.value(), "Later edit");
  assert.equal(h.mod.editDraft.expected_body, "First edit");
  h.state.reply = async request => { const data = h.snapshot(); data.comments[0].body = request.body; return { code: 0, stdout: JSON.stringify({ ok: true, data }) }; };
  h.mod.saveEdit(h.cx); await h.drain(); assert.equal(h.mod.editDraft, undefined);
});

test("delete needs explicit confirmation and never exposes editing for delivery history", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.view = "comments"; h.mod.render(h.cx);
  const before = h.requests.length;
  h.nodes.find(n => n.id === "delete-note1").events.on_click(null, h.cx);
  assert.equal(h.requests.length, before); h.mod.render(h.cx);
  h.nodes.find(n => n.id === "confirm-delete-note1").events.on_click(null, h.cx); await h.drain();
  assert.equal(h.requests.at(-1).op, "delete"); assert.equal(h.requests.at(-1).expected_body, "Inline note");
  h.mod.data.comments[0].delivery = "uncertain";
  const start = h.nodes.length; h.mod.render(h.cx);
  assert.ok(!h.nodes.slice(start).some(n => n.id === "edit-note1" || n.id === "delete-note1"));
});

for (const full of [false, true]) test(`${full ? "full" : "sidebar"} quick ask sends a question only after explicit Send`, async () => {
  const h = harness(); h.state.props = full ? { presentation: "full" } : {};
  h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  openMenu(h, full ? "full-file-actions" : "file-actions");
  h.nodes.find(n => n.id === (full ? "full-ask-file" : "ask-file")).events.on_click(null, h.cx);
  assert.equal(h.requests.filter(r => r.op === "ask").length, 0);
  h.mod.questionDraft.editor.set_value("Why this change?");
  h.state.reply = async () => ({ code: 0, stdout: JSON.stringify({ ok: true, data: { question: { status: "confirmed", error: null } } }) });
  h.mod.sendQuestion(h.cx); h.mod.sendQuestion(h.cx); await h.drain();
  const request = h.requests.at(-1);
  assert.equal(request.op, "ask"); assert.equal(request.target, "t7"); assert.equal(request.context.kind, "file");
  assert.equal(h.requests.filter(r => r.op === "ask").length, 1);
  assert.equal(h.mod.questionDraft, undefined); assert.equal(h.mod.data.comments[0].delivery, null);
});

test("uncertain quick ask keeps draft, refuses automatic resend, and never redirects retries", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.beginQuestion({ kind: "selection", selection: { side: "new", start: 2, end: 2 } }, h.cx);
  h.mod.questionDraft.editor.set_value("Explain");
  h.state.agents[0].status = "working"; h.mod.sendQuestion(h.cx); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "ask").length, 0);
  h.state.agents[0].status = "idle";
  h.state.reply = async () => ({ code: 0, stdout: JSON.stringify({ ok: true, data: { question: { status: "uncertain", error: "offline" } } }) });
  h.mod.sendQuestion(h.cx); await h.drain(); h.mod.sendQuestion(h.cx); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "ask").length, 1);
  h.state.agents[0].address = "t8"; h.state.focus = { terminal: "t8", pane: "p7" };
  h.mod.sendQuestion(h.cx, true); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "ask").length, 1);
  assert.match(h.mod.questionDraft.error, /original question and recipient/);
});

test("full split-diff right-click preserves the old side and original hunk index", async () => {
  const h = harness(); h.state.props = { presentation: "full" };
  h.mod.init({}, h.cx); await h.drain(); h.mod.data.comments = [];
  h.mod.data.snapshot.files[0].rows = [
    { kind: "hunk", old: null, new: null, text: "@@ -1 +1 @@" },
    { kind: "delete", old: 1, new: null, text: "old" },
    { kind: "add", old: null, new: 1, text: "new" },
    { kind: "hunk", old: null, new: null, text: "@@ -9 +9 @@" },
    { kind: "context", old: 9, new: 9, text: "same" },
  ];
  h.mod.render(h.cx);
  const list = h.nodes.filter(n => n.id === h.state.diffList.id).at(-1);
  const press = { button: "right", bounds: { width: 1000 }, local_position: { x: 10 } };
  list.events.on_item_secondary_click("row-1", press, h.cx);
  assert.equal(h.mod.questionDraft.context.selection.side, "old");
  h.mod.questions.clear(); list.events.on_item_secondary_click("row-2", press, h.cx);
  assert.equal(h.mod.questionDraft.context.kind, "hunk");
  assert.equal(h.mod.questionDraft.context.row, 3);
  assert.equal(h.requests.filter(r => r.op === "ask").length, 0);
});

test("open-file API refreshes first, preserves drafts, and never consumes a newer request", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  const request = id => ({ id, at: Date.now(), path: "/checkout/a.rs", on: null });
  // A newer request arrives while the refresh for the first one is in flight.
  h.state.reply = async () => {
    await null;
    h.state.shared["annotator.open"] = request("second");
    return { code: 0, stdout: JSON.stringify({ ok: true, data: h.snapshot() }) };
  };
  h.state.shared["annotator.open"] = request("first"); h.mod.editor.set_value("Unsaved");
  h.mod.consumeOpenRequest(h.cx); assert.equal(h.state.shared["annotator.open"].id, "first");
  h.mod.cancelDraft(h.cx); h.mod.view = "comments";
  h.mod.consumeOpenRequest(h.cx); await h.drain();
  assert.equal(h.state.shared["annotator.open"].id, "second");
  h.state.reply = null; h.mod.consumeOpenRequest(h.cx); await h.drain(); h.mod.consumeOpenRequest(h.cx);
  assert.equal(h.state.shared["annotator.open"], null); assert.equal(h.mod.view, "diff");
  h.state.shared["annotator.open"] = { ...request("remote"), on: "remote" };
  h.mod.consumeOpenRequest(h.cx); assert.equal(h.state.shared["annotator.open"].id, "remote");
  h.state.shared["annotator.open"] = { ...request("expired"), at: Date.now() - 31000 };
  h.mod.consumeOpenRequest(h.cx); assert.equal(h.state.shared["annotator.open"], null);
});

test("bindable commands cycle Last commit without sending and preserve unfinished scope drafts", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.handleCommand("scope", h.cx); await h.drain();
  assert.equal(h.mod.mode, "last_commit"); assert.equal(h.requests.at(-1).scope.comparison.mode, "last_commit");
  h.mod.editor.set_value("Draft"); h.mod.handleCommand("scope", h.cx); await h.drain();
  assert.equal(h.mod.mode, "branch");
  assert.ok([...h.mod.navigationDrafts.values()].some(draft => draft.body === "Draft"));
  assert.equal(h.requests.filter(r => r.op === "send").length, 0);
});

test("Last commit remains selectable when the initial Branch comparison fails", async () => {
  const h = harness(); h.state.props = { presentation: "full" };
  h.state.reply = async request => request.op === "snapshot" && request.scope.comparison.mode === "branch"
    ? { code: 1, stdout: JSON.stringify({ ok: false, error: "Base 'develop' is not available locally" }) }
    : { code: 0, stdout: JSON.stringify({ ok: true, data: h.snapshot() }) };
  h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  assert.equal(h.mod.data, null);
  const button = h.nodes.find(n => n.id === "full-scope-last-commit");
  assert.equal(typeof button.events.on_click, "function", "a failed branch load cannot trap the comparison picker");
  button.events.on_click(null, h.cx); await h.drain();
  assert.equal(h.mod.mode, "last_commit"); assert.ok(h.mod.data); assert.equal(h.mod.snapshotError, null);
});

test("typed branch refs, including develop, submit an explicit comparison", async () => {
  const h = harness(); h.state.props = { presentation: "full" };
  h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  openMenu(h, "full-base");
  assert.ok(h.nodes.some(n => n.id === "base-ref-input"));
  h.mod.baseEditor.set_value("develop"); h.mod.baseEditor.emit("submit", {}); await h.drain();
  assert.equal(h.requests.at(-1).scope.comparison.mode, "branch");
  assert.equal(h.requests.at(-1).scope.comparison.base, "develop");
  assert.equal(h.mod.baseExplicit, true);
});

test("typing does not block file or comparison navigation; each draft returns with its own anchor", async () => {
  const h = harness();
  h.state.reply = async request => {
    const data = h.snapshot(), file = request.view?.file ?? "a.rs", mode = request.scope.comparison?.mode ?? "uncommitted";
    data.snapshot.files.push({ ...data.snapshot.files[0], path: "b.rs" });
    data.snapshot.revision = `${mode}-${file}`; data.snapshot.view = { file, context: 3 };
    return { code: 0, stdout: JSON.stringify({ ok: true, data }) };
  };
  h.mod.init({}, h.cx); await h.drain();
  h.mod.selectLine(h.mod.data.snapshot.files[0].rows[0], {}, h.cx); h.mod.editor.set_value("Draft A");
  h.mod.selectFile("b.rs", h.cx); await h.drain();
  assert.equal(h.mod.open, "b.rs"); assert.equal(h.mod.editor.value(), "");
  h.mod.editor.set_value("Draft B"); h.mod.selectFile("a.rs", h.cx); await h.drain();
  assert.equal(h.mod.editor.value(), "Draft A"); assert.equal(h.mod.selection.start, 2);
  h.mod.changeComparison("last_commit", null, h.cx); await h.drain();
  assert.equal(h.mod.mode, "last_commit"); assert.equal(h.mod.editor.value(), "");
  h.mod.editor.set_value("Last commit draft"); h.mod.changeComparison("uncommitted", null, h.cx); await h.drain();
  assert.equal(h.mod.editor.value(), "Draft A");
  h.mod.changeComparison("last_commit", null, h.cx); await h.drain();
  assert.equal(h.mod.editor.value(), "Last commit draft");
  assert.equal(h.requests.filter(r => r.op === "add" || r.op === "send").length, 0);
});

test("a draft restored after code changes keeps its text and requires reselection before saving", async () => {
  const h = harness();
  h.state.reply = async request => {
    const data = h.snapshot(); data.snapshot.files.push({ ...data.snapshot.files[0], path: "b.rs" });
    data.snapshot.view = { file: request.view?.file ?? "a.rs", context: 3 };
    return { code: 0, stdout: JSON.stringify({ ok: true, data }) };
  };
  h.mod.init({}, h.cx); await h.drain();
  h.mod.selectLine(h.mod.data.snapshot.files[0].rows[0], {}, h.cx); h.mod.editor.set_value("Keep my original note");
  h.mod.selectFile("b.rs", h.cx); await h.drain(); h.state.revision = "changed-code";
  h.mod.selectFile("a.rs", h.cx); await h.drain();
  assert.equal(h.mod.editor.value(), "Keep my original note"); assert.equal(h.mod.needsSelection, true);
  h.mod.saveComment(h.cx); await h.drain(); assert.equal(h.requests.filter(r => r.op === "add").length, 0);
});

test("opening full review does not block or discard an unfinished source comment", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.editor.set_value("Finish this later");
  h.mod.openFull(h.cx); await h.drain();
  const made = h.state.commands.find(command => command.name === "tab.new");
  assert.equal(made.args.props.source_draft, true);
  assert.equal(h.mod.editor.value(), "Finish this later");
});

test("a draft remains reachable when its file leaves the comparison", async () => {
  const h = harness();
  h.state.reply = async () => {
    const data = h.snapshot(); data.snapshot.files.push({ ...data.snapshot.files[0], path: "b.rs" });
    return { code: 0, stdout: JSON.stringify({ ok: true, data }) };
  };
  h.mod.init({}, h.cx); await h.drain(); h.mod.editor.set_value("Keep this draft");
  h.mod.selectFile("b.rs", h.cx); await h.drain();
  h.state.reply = async () => {
    const data = h.snapshot(); data.snapshot.files[0].path = "b.rs"; data.snapshot.revision = "without-a";
    return { code: 0, stdout: JSON.stringify({ ok: true, data }) };
  };
  h.mod.refresh(h.cx); await h.drain();
  assert.equal(h.mod.reviewFiles().find(file => file.path === "a.rs").draftOnly, true);
  h.mod.selectFile("a.rs", h.cx); await h.drain();
  assert.equal(h.mod.editor.value(), "Keep this draft"); assert.equal(h.mod.canSaveComment(), false);
  h.mod.cancelDraft(h.cx); assert.ok(!h.mod.reviewFiles().some(file => file.path === "a.rs"));
});

test("new-checkout rendering never creates retained note/editor state", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.state.scope = { repo: "/another-checkout", machine: null };
  h.state.forbidNewInputs = true;
  assert.doesNotThrow(() => h.mod.render(h.cx));
  h.state.forbidNewInputs = false; await h.drain();
  assert.ok(h.mod.reviewNotes.has(h.mod.context));
});

for (const full of [false, true]) test(`${full ? "full review" : "sidebar"} hides resolved local notes; toggle keeps history recoverable`, async () => {
  const h = harness(); h.state.props = full ? { presentation: "full" } : {};
  h.mod.init({}, h.cx); await h.drain();
  h.mod.data.comments.push({ ...h.mod.data.comments[0], id: "closed", resolved: true });
  h.mod.data.comments.push({ ...h.mod.data.comments[0], id: "missing", path: "gone.rs", resolved: true, stale: true, position: null });
  const before = h.requests.length;
  const render = () => { const start = h.nodes.length; h.mod.render(h.cx); return h.nodes.slice(start); };
  let nodes = render();
  assert.ok(!nodes.some(n => n.id === "note-closed" || n.id === "note-missing"));
   if (full) assert.equal(h.state.diffList.count, 3, "stable source/note slots omit resolved content");
  const toggle = full ? "full-resolved" : "filter-resolved";
  if (full) { openFullOptions(h); nodes = render(); }
  nodes.find(n => n.id === toggle).events.on_click(null, h.cx);
  assert.equal(h.state.shared["annotator.showResolved"], true);
  h.mod.view = "comments"; nodes = render();
  assert.ok(nodes.some(n => n.id === "note-closed"));
  assert.ok(nodes.some(n => n.id === "note-missing"));
  assert.ok(nodes.some(n => n.id === "resolve-closed"), "hidden history can still be reopened");
  nodes.find(n => n.id === toggle).events.on_click(null, h.cx);
  nodes = render();
  assert.ok(!nodes.some(n => n.id === "note-closed" || n.id === "note-missing"));
  assert.equal(h.requests.length, before, "visibility never sends or mutates saved notes");
  assert.equal(h.mod.data.comments.length, 3);
  assert.equal(review.pendingComments(h.mod.data.comments).length, 1);
});

for (const full of [false, true]) test(`${full ? "full review" : "sidebar"} hides confirmed sends immediately and retains history`, async () => {
  const h = harness(); h.state.props = full ? { presentation: "full" } : {};
  h.mod.init({}, h.cx); await h.drain();
  const sent = h.snapshot(); sent.comments[0].delivery = "sent";
  h.state.reply = async () => ({ code: 0, stdout: JSON.stringify({ ok: true, data: sent }) });
  h.mod.sendToSession(h.cx); await h.drain();
  const render = () => { const start = h.nodes.length; h.mod.render(h.cx); return h.nodes.slice(start); };
  let nodes = render();
  assert.ok(!nodes.some(n => n.id === "note-note1"));
  assert.equal(h.mod.resolvedCount(), 1);
  if (full) { openFullOptions(h); nodes = render(); }
  nodes.find(n => n.id === (full ? "full-resolved" : "filter-resolved")).events.on_click(null, h.cx);
  h.mod.view = "comments"; nodes = render(); assert.ok(nodes.some(n => n.id === "note-note1"));
  assert.equal(h.mod.data.comments[0].resolved, false);
  assert.equal(h.requests.filter(r => r.op === "send").length, 1);
});

test("resolved visibility is restored from shared settings and composes with Unread only", async () => {
  const h = harness(); h.state.shared["annotator.showResolved"] = true;
  h.mod.init({}, h.cx); await h.drain();
  h.mod.data.comments[0].resolved = true; h.mod.data.comments[0].read = true;
  h.mod.view = "comments"; h.mod.onlyUnread = true;
  h.mod.render(h.cx);
  assert.equal(h.mod.showResolved, true);
  assert.ok(!h.nodes.some(n => n.id === "note-note1"));
  assert.ok(h.nodes.some(n => n.children.includes("No comments match these filters")));
  h.mod.onlyUnread = false; h.mod.render(h.cx);
  assert.ok(h.nodes.some(n => n.id === "note-note1"));
});

test("resolve emits the documented request without an invalid revision field", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.act("resolve", { id: "note1", resolved: true }, h.cx); await h.drain();
  assert.equal(h.requests.at(-1).op, "resolve");
  assert.equal("revision" in h.requests.at(-1), false);
});

test("refresh preserves drafts; changed previews clear bare line selections", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.editor.set_value("unsaved draft"); h.mod.refresh(h.cx); await h.drain();
  assert.equal(h.requests.length, 1); assert.equal(h.mod.editor.value(), "unsaved draft");
  h.mod.editor.set_value(""); h.mod.selection = { side: "new", start: 2, end: 2, origin: 2 };
  h.state.revision = "r2"; h.mod.refresh(h.cx); await h.drain();
  assert.equal(h.mod.selection, null);
});

test("save finishing during a space switch does not resurrect a duplicate draft", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.editor.set_value("to save");
  h.state.reply = async () => {
    h.state.scope = { repo: "/other", machine: null };
    return { code: 0, stdout: JSON.stringify({ ok: true, data: h.snapshot() }) };
  };
  h.mod.act("add", { path: "a.rs", selection: null, body: "to save" }, h.cx); await h.drain();
  assert.equal(h.mod.editor.value(), ""); assert.equal(h.mod.drafts.size, 0);
});

test("comments on a file that leaves the diff render once, as outdated notes", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.data.snapshot.files = [];
  h.mod.data.comments[0].stale = true; h.mod.data.comments[0].position = null;
  h.mod.render(h.cx);
  assert.equal(h.nodes.filter(n => n.id === "note-note1").length, 1);
});

test("opening send resolves the current chat rather than a stale recipient", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.state.agents.push({ address: "t8", pane: "p8", space: "space1", tab: "tab1", status: "idle" });
  h.mod.render(h.cx); // Initially displays t7.
  h.state.focus = { terminal: "t8", pane: "p8" };
  h.nodes.filter(n => n.id === "send-review").at(-1).events.on_click(null, h.cx); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "send").length, 0);
  h.mod.confirmReviewSend(h.cx); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "send").length, 1);
  assert.equal(h.requests.at(-1).target, "t8");
});

test("one-click send still refuses unsaved drafts and empty batches", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.editor.set_value("unsaved"); h.mod.sendToSession(h.cx); await h.drain();
  h.mod.editor.set_value(""); h.mod.data.comments = []; h.mod.sendToSession(h.cx); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "send").length, 0);
});

test("composer focus retains the exact chat when sending to a working session", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  h.state.focus = { terminal: null, pane: null };
  assert.equal(h.mod.currentSession().address, "t7");
  h.state.agents[0].status = "working";
  h.mod.sendToSession(h.cx); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "send").length, 1);
  assert.equal(h.requests.at(-1).target, "t7");
});

test("Comments tab exposes every saved note without sending or mutating", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  const stale = { ...h.mod.data.comments[0], id: "outdated", path: "gone.rs", stale: true, position: null };
  h.mod.data.comments.push(stale);
  h.nodes.find(n => n.id === "view-comments").events.on_click(null, h.cx);
  const start = h.nodes.length; h.mod.render(h.cx);
  const current = h.nodes.slice(start);
  assert.ok(current.some(n => n.id === "review-comments"));
  assert.equal(current.filter(n => n.id === "note-note1").length, 1);
  assert.equal(current.filter(n => n.id === "note-outdated").length, 1);
  assert.equal(h.requests.length, 1);
});

test("file-list collapse is local UI state and draft reselection can choose a file comment", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  h.nodes.find(n => n.id === "toggle-files").events.on_click(null, h.cx);
  const start = h.nodes.length; h.mod.render(h.cx);
  assert.ok(!h.nodes.slice(start).some(n => n.id === "review-files"));
  h.mod.editor.set_value("kept draft"); h.mod.draft.observe("changed", "r1");
  h.mod.render(h.cx);
  h.nodes.filter(n => n.id === "file-note").at(-1).events.on_click(null, h.cx);
  assert.equal(h.mod.needsSelection, false); assert.equal(h.mod.editor.value(), "kept draft");
  assert.equal(h.requests.length, 1);
});

test("stale line draft cannot become a file note after a checkout round trip", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.draft.anchor({ side: "new", start: 2, end: 2 }, "r1");
  h.mod.editor.set_value("line intent"); h.mod.snapshotFailed("Connection timed out", h.state.scope);
  h.state.revision = "r2"; h.mod.refresh(h.cx, true); await h.drain();
  assert.equal(h.mod.needsSelection, true);
  h.state.scope = { repo: "/other", machine: null }; h.mod.refresh(h.cx); await h.drain();
  h.state.scope = { repo: "/checkout", machine: null }; h.mod.refresh(h.cx); await h.drain();
  assert.equal(h.mod.needsSelection, true);
  h.mod.saveComment(h.cx); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "add").length, 0);
  h.mod.fileNote(h.cx); h.mod.saveComment(h.cx); await h.drain();
  assert.equal(h.requests.at(-1).selection, null);
});

test("late files and context changes request fresh lazy previews", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.selectFile("file-249.rs", h.cx); await h.drain();
  assert.equal(h.requests.at(-1).view.file, "file-249.rs");
  h.mod.expandContext(23, h.cx); await h.drain();
  assert.equal(h.requests.at(-1).view.context, 23);
  h.mod.editor.set_value("draft");
  h.mod.expandContext(1000000, h.cx); await h.drain();
  assert.equal(h.mod.contextLines, 1000000);
  assert.equal(h.mod.editor.value(), "draft");
});

for (const full of [false, true]) test(`${full ? "full" : "sidebar"} expands context inline without opening File actions`, async () => {
  const h = harness(); h.state.props = { presentation: full ? "full" : "sidebar" }; h.mod.init({}, h.cx); await h.drain();
  h.mod.data.snapshot.files[0].rows = [
    { kind: "hunk", text: "@@ -30,1 +30,1 @@" },
    { kind: "add", new: 30, text: "changed" },
  ];
  h.mod.render(h.cx);
  if (full) {
    const gapIndex = Array.from({ length: h.state.diffList.count }, (_, i) => i).find(i => h.state.diffList.key(i) === "context-0");
    assert.notEqual(gapIndex, undefined);
    assert.ok(h.state.diffList.render(gapIndex));
    h.nodes.filter(n => n.id === h.state.diffList.id).at(-1).events.on_item_click("context-0", h.cx);
  } else h.nodes.find(n => n.id === "inline-context-0").events.on_click(null, h.cx);
  await h.drain();
  assert.equal(h.requests.at(-1).view.context, 23);
});

test("large sidebar previews mount only one page of source rows", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.data.snapshot.files[0].rows = Array.from({ length: 1500 }, (_, n) => ({ kind: "add", new: n + 1, text: `line ${n + 1}` }));
  h.mod.render(h.cx);
  assert.equal(h.nodes.filter(n => /^diff-\d+$/.test(n.id ?? "")).length, 500);
  h.nodes.find(n => n.id === "code-next").events.on_click(null, h.cx);
  h.nodes.length = 0; h.mod.render(h.cx);
  assert.equal(h.nodes.filter(n => /^diff-\d+$/.test(n.id ?? "")).length, 500);
  assert.ok(h.nodes.some(n => n.id === "diff-500"));
});

for (const full of [false, true]) test(`${full ? "full" : "sidebar"} loads large diffs only after explicit opt-in for that file`, async () => {
  const h = harness(); h.state.props = { presentation: full ? "full" : "sidebar" };
  h.mod.init({}, h.cx); await h.drain();
  assert.equal(h.requests.find(r => r.op === "snapshot").view.large_diff, false);
  Object.assign(h.mod.data.snapshot.files[0], { truncated: true, rows: [], note: "Large diff hidden" });
  h.mod.render(h.cx);
  const id = full ? "full-load-large-diff" : "load-large-diff";
  h.nodes.find(n => n.id === id).events.on_click(null, h.cx); await h.drain();
  assert.equal(h.requests.at(-1).view.large_diff, true);
  h.mod.selectFile("another.rs", h.cx); await h.drain();
  assert.equal(h.requests.at(-1).view.large_diff, false);
});

test("Branch comparison and base are independent of Code and Comments tabs", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.changeComparison("branch", "origin/main", h.cx); await h.drain();
  assert.equal(h.requests.at(-1).scope.comparison.mode, "branch");
  assert.equal(h.requests.at(-1).scope.comparison.base, "origin/main");
  h.mod.render(h.cx);
  h.nodes.filter(n => n.id === "view-comments").at(-1).events.on_click(null, h.cx);
  assert.equal(h.mod.mode, "branch");
});

test("section drag sizes persist and context controls render", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  h.nodes.find(n => n.events.on_resize).events.on_resize([210, 400, 190], h.cx);
  assert.equal(h.state.saved.key, "annotator.sections");
  assert.deepEqual(h.state.saved.value, [210, 400, 190]);
  openMenu(h, "file-actions");
  assert.ok(h.nodes.some(n => n.id === "context-more"));
  assert.ok(h.nodes.some(n => n.id === "context-all"));
});

test("large file lists build only visible rows and select by stable path", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.data.snapshot.files = Array.from({ length: 5000 }, (_, i) => ({
    path: `src/file-${i}.rs`, status: "M", rows: [], loaded: false,
  }));
  let built = 0;
  const fileRow = h.mod.fileRow.bind(h.mod);
  h.mod.fileRow = (...args) => { built++; return fileRow(...args); };
  h.mod.render(h.cx);
  assert.equal(built, 0, "offscreen file rows must not be built in render()");
  assert.equal(h.state.virtual.count, 5000);
  assert.equal(h.state.virtual.key(4999), "src/file-4999.rs");
  const start = h.nodes.length;
  h.state.virtual.render({ start: 4990, end: 5000 });
  assert.equal(built, 10);
  assert.ok(h.nodes.slice(start).every(n => !n.events.on_click), "deferred native rows cannot register handlers");
  h.nodes.find(n => n.id === "review-files-list").events.on_item_click("src/file-4999.rs", h.cx);
  await h.drain();
  assert.equal(h.requests.at(-1).view.file, "src/file-4999.rs");
});

test("Open full review pins checkout, comparison, file and exact source chat", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.data.snapshot.scope.comparison = { mode: "branch", base: "origin/main" };
  h.mod.openFull(h.cx); await h.drain();
  const command = h.state.commands[0];
  assert.equal(command.name, "tab.new");
  assert.equal(command.args.mod, "annotator");
  assert.equal(command.args.props.presentation, "full");
  assert.equal(command.args.props.source_target, "t7");
  assert.equal(command.args.props.tab, "tab1");
  assert.equal(command.args.props.file, "a.rs");
  assert.equal(command.args.props.scope.comparison.base, "origin/main");
  // Herdr now lists the new tab; opening again goes to it instead of making another.
  h.state.reviewTabs = [{ id: "review-tab" }]; h.state.reviewPanes = [{ tab: "review-tab", pane: "review-pane", mod: "annotator" }];
  h.mod.editor.set_value("draft"); h.mod.openFull(h.cx);
  assert.equal(h.state.commands.filter(c => c.name === "tab.new").length, 1);
  assert.equal(h.state.commands.at(-1).name, "pane.focus");
  assert.equal(h.state.shared["annotator.fullTabs"]["review-tab"].sourceTab, "tab1");
});

test("full review keeps its original chat and never redirects when it closes", async () => {
  const h = harness();
  h.state.props = { presentation: "full", source_target: "t7", tab: "tab1" };
  h.mod.init({}, h.cx); await h.drain();
  h.state.agents.push({ address: "t8", pane: "p8", space: "space1", tab: "tab1", status: "idle" });
  h.state.focus = { terminal: "t8", pane: "p8" };
  assert.equal(h.mod.currentSession().address, "t7");
  h.mod.render(h.cx);
  assert.ok(h.nodes.some(n => n.id === "annotator-full"));
  assert.ok(h.nodes.some(n => n.id === "full-split"));
  h.state.agents = h.state.agents.filter(a => a.address !== "t7");
  assert.equal(h.mod.currentSession(), null);
  h.mod.sendToSession(h.cx); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "send").length, 0);
});

test("full diff rows are deferred; split selection keeps old and new sides", async () => {
  const h = harness(); h.state.props = { presentation: "full" };
  h.mod.init({}, h.cx); await h.drain();
  h.mod.data.comments = [];
  h.mod.data.snapshot.files[0].rows = [
    { kind: "delete", old: 5, new: null, text: "before" },
    { kind: "add", old: null, new: 8, text: "after" },
  ];
  h.mod.render(h.cx);
  assert.equal(h.state.diffList.count, 3);
  const start = h.nodes.length;
  h.state.diffList.render(1);
  assert.ok(h.nodes.slice(start).every(n => Object.keys(n.events).length === 0));
  const frame = h.nodes.filter(n => n.id === "full-diff-frame").at(-1);
  frame.events.on_mouse_down({ bounds: { width: 1000 }, local_position: { x: 20 }, modifiers: {} });
  h.nodes.filter(n => n.id === h.state.diffList.id).at(-1).events.on_item_click("row-0", h.cx);
  assert.equal(h.mod.selection.side, "old"); assert.equal(h.mod.selection.start, 5);
  frame.events.on_mouse_down({ bounds: { width: 1000 }, local_position: { x: 750 }, modifiers: {} });
  h.nodes.filter(n => n.id === h.state.diffList.id).at(-1).events.on_item_click("row-0", h.cx);
  assert.equal(h.mod.selection.side, "new"); assert.equal(h.mod.selection.start, 8);
});

test("saving an inline comment keeps the native list item count and reading position", async () => {
  const h = harness(); h.state.props = { presentation: "full" };
  h.mod.init({}, h.cx); await h.drain(); h.mod.data.comments = [];
  const rows = Array.from({ length: 200 }, (_, i) => ({ kind: "context", old: i + 1, new: i + 1, text: `line ${i + 1}` }));
  h.mod.data.snapshot.files[0].rows = rows; h.mod.render(h.cx);
  h.state.diffList.scroll = { index: 110, offset: 7 };
  const count = h.state.diffList.count;
  h.mod.selectLine(rows[120], {}, h.cx); h.mod.editor.set_value("Check this line");
  h.state.reply = async request => {
    const data = h.snapshot(); data.snapshot.files[0].rows = rows;
    data.comments = [{ ...data.comments[0], body: request.body, position: { side: "new", start: 121, end: 121 } }];
    return { code: 0, stdout: JSON.stringify({ ok: true, data }) };
  };
  h.mod.saveComment(h.cx); await h.drain(); h.mod.render(h.cx);
  assert.equal(h.state.diffList.count, count, "saved notes must not splice the native source list");
  assert.deepEqual(h.state.diffList.scroll, { index: 110, offset: 7 });
});

test("multiple notes on one line keep separate edit and delete actions", async () => {
  const h = harness(); h.state.props = { presentation: "full" };
  h.mod.init({}, h.cx); await h.drain();
  h.mod.data.comments.push({ ...h.mod.data.comments[0], id: "note2", body: "Second note" });
  h.mod.render(h.cx);
  h.nodes.filter(n => n.id === h.state.diffList.id).at(-1).events.on_item_click("notes-row-0", h.cx);
  assert.equal(h.mod.editDraft, undefined, "do not guess which of several notes was clicked");
  const start = h.nodes.length; h.mod.render(h.cx);
  assert.ok(h.nodes.slice(start).some(n => n.id === "edit-note1"));
  assert.ok(h.nodes.slice(start).some(n => n.id === "edit-note2"));
  h.nodes.slice(start).find(n => n.id === "edit-note2").events.on_click(null, h.cx);
  assert.equal(h.mod.editDraft.id, "note2");
});

test("read toggles omit revision and unread filtering never changes send eligibility", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  h.nodes.find(n => n.id === "read-note1").events.on_click(null, h.cx); await h.drain();
  assert.equal(h.requests.at(-1).op, "read"); assert.equal(h.requests.at(-1).read, true);
  assert.equal("revision" in h.requests.at(-1), false);
  const items = [{ id: "a", read: false }, { id: "b", read: true }];
  assert.deepEqual(review.unreadItems(items, true), [items[0]]);
  assert.equal(review.pendingComments([{ read: true, resolved: false, stale: false }]).length, 1);
});

test("split rows pair unequal changes and never cross hunks", () => {
  const rows = [
    { kind: "delete", old: 1, new: null, text: "a" },
    { kind: "delete", old: 2, new: null, text: "b" },
    { kind: "add", old: null, new: 1, text: "c" },
    { kind: "hunk", text: "@@", old: null, new: null },
    { kind: "context", old: 20, new: 19, text: "same" },
  ];
  const split = review.splitRows(rows);
  assert.equal(split.length, 4);
  assert.equal(split[1].new, null);
  assert.equal(review.splitSelectionRow(split[1], "new"), null);
  assert.equal(review.splitSelectionRow(split[3], "old").new, null);
  assert.equal(review.splitSelectionRow(split[3], "new").old, null);
});

test("the sidebar picks what to review with one switch, and Branch's base with a menu", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  for (const id of ["scope-uncommitted", "scope-last-commit", "scope-branch"]) assert.ok(h.nodes.some(n => n.id === id), id);
  assert.equal(h.nodes.find(n => n.id === "scope-uncommitted").events.on_click, undefined, "the current choice does nothing");
  assert.ok(!h.nodes.some(n => n.id === "choose-base"), "no base until Branch is chosen");
  h.nodes.find(n => n.id === "scope-branch").events.on_click(null, h.cx); await h.drain();
  assert.equal(h.requests.at(-1).scope.comparison.mode, "branch");
  h.nodes.length = 0; h.mod.render(h.cx);
  assert.ok(h.nodes.some(n => n.id === "choose-base"));
  assert.ok(!h.nodes.some(n => n.id === "base-ref-input"), "the base menu is closed until asked for");
  openMenu(h, "choose-base");
  assert.ok(h.nodes.some(n => n.id === "base-ref-input"));
  h.nodes.find(n => n.id === "base-auto").events.on_click(null, h.cx); await h.drain();
  assert.equal(h.mod.menu, null, "choosing closes the menu");
});

test("full reader defaults to two columns with inline notes and an on-demand composer", async () => {
  const h = harness(); h.state.props = { presentation: "full" };
  h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  assert.equal(h.state.panelCalls, 2);
  assert.equal(h.mod.commentsOpen, false);
  assert.ok(!h.nodes.some(n => n.id === "full-composer"));
  assert.equal(h.state.diffList.count, 3, "one source row with fixed before/inline note slots");
  const start = h.nodes.length;
  h.state.diffList.render(2);
  assert.ok(h.nodes.slice(start).some(n => n.id === "full-inline-note1"));
  assert.ok(h.nodes.slice(start).every(n => Object.keys(n.events).length === 0));
  assert.ok(!h.nodes.slice(start).some(n => n.children.includes("Click to mark read, resolve or reopen")));
  h.nodes.filter(n => n.id === h.state.diffList.id).at(-1).events.on_item_click("notes-row-0", h.cx);
  h.mod.render(h.cx);
  assert.ok(h.nodes.some(n => n.id === "full-comment-actions"));
  assert.equal(h.mod.editDraft, undefined, "clicking readonly text must not force editing");
  h.nodes.filter(n => n.id === "edit-note1").at(-1).events.on_click(null, h.cx);
  h.mod.render(h.cx);
  assert.equal(h.mod.editDraft.id, "note1");
  h.nodes.filter(n => n.id === "cancel-edit-note1").at(-1).events.on_click(null, h.cx);
  h.mod.render(h.cx);
  openMenu(h, "full-file-actions");
  h.nodes.filter(n => n.id === "full-new-file-comment").at(-1).events.on_click(null, h.cx);
  h.mod.render(h.cx);
  assert.ok(h.nodes.some(n => n.id === "full-composer"));
  h.nodes.filter(n => n.id === "full-show-comments").at(-1).events.on_click(null, h.cx);
  const before = h.state.panelCalls; h.mod.render(h.cx);
  assert.equal(h.state.panelCalls - before, 3);
  assert.equal(h.state.shared["annotator.fullComments"], true);
});

test("inline note placement respects diff sides, hidden context and file notes", () => {
  const rows = [{ kind: "delete", old: 5, new: null }, { kind: "add", old: null, new: 5 }];
  const comments = [
    { id: "file", position: null, stale: false },
    { id: "old", position: { side: "old", end: 5 } },
    { id: "new", position: { side: "new", end: 5 } },
    { id: "hidden", position: { side: "new", end: 100 } },
    { id: "stale", stale: true },
  ];
  assert.deepEqual(review.diffEntries(rows, comments, false).map(e => e.key),
    ["note-file", "row-0", "note-old", "row-1", "note-new", "note-hidden", "note-stale"]);
  assert.equal(review.diffEntries(review.splitRows(rows), comments, true).filter(e => e.comment).length, 5);
});

test("full review hides Changes on entry and restores it only on the source tab", () => {
  const panel = { id: "panel", stack: "panel-body", active: "changes", hidden: false, changes: true };
  const reviews = { review: { space: "space", sourceTab: "source", sourcePanel: panel } };
  const enter = review.reviewSidebarTransition(null, { tab: "review", space: "space" }, reviews, panel);
  assert.deepEqual(enter.actions, [{ name: "layout.hide", args: { id: "panel" } }]);
  assert.equal(review.reviewSidebarTransition(enter.state, { tab: "review", space: "space" }, reviews, panel), null,
    "manual reopening in the same review must not be immediately hidden again");
  const other = review.reviewSidebarTransition(enter.state, { tab: "other", space: "elsewhere" }, reviews, { ...panel, hidden: true });
  assert.deepEqual(other.actions, []);
  const source = review.reviewSidebarTransition(other.state, { tab: "source", space: "space" }, reviews, { ...panel, hidden: true });
  assert.deepEqual(source.actions.map(a => a.name), ["layout.select", "layout.show"]);
  const files = review.reviewSidebarTransition(enter.state, { tab: "source", space: "space" }, reviews, { ...panel, active: "files", changes: false });
  assert.deepEqual(files.actions, [], "do not replace a Files panel opened manually");
  const originallyHidden = { review: { ...reviews.review, sourcePanel: { ...panel, hidden: true } } };
  const hidden = review.reviewSidebarTransition(null, { tab: "review", space: "space" }, originallyHidden, { ...panel, hidden: true });
  assert.deepEqual(hidden.state.pending, {});
  const beforeRegistration = review.reviewSidebarTransition(null, { tab: "review", space: "space" }, {}, panel);
  assert.deepEqual(beforeRegistration.actions, []);
  const registered = review.reviewSidebarTransition(beforeRegistration.state, { tab: "review", space: "space" }, reviews, panel);
  assert.equal(registered.actions[0].name, "layout.hide", "registration may arrive after Herdr has already selected the new tab");
});

test("full review defaults to Branch and restores global preferences in a fresh tab", async () => {
  const h = harness(); h.state.props = { presentation: "full" };
  h.mod.init({}, h.cx); await h.drain();
  assert.equal(h.requests[0].scope.comparison.mode, "branch");
  h.mod.changeComparison("branch", "origin/custom-base", h.cx); await h.drain();
  h.mod.render(h.cx);
  openFullOptions(h);
  for (const id of ["full-unified", "full-toggle-files", "full-show-comments", "full-unread"]) {
    h.nodes.filter(n => n.id === id).at(-1).events.on_click(null, h.cx);
  }
  h.mod.expandContext(23, h.cx); await h.drain();
  const next = harness();
  next.state.shared = JSON.parse(JSON.stringify(h.state.shared));
  next.state.props = { presentation: "full" };
  next.state.scope = { repo: "/another-checkout", machine: null };
  next.mod.init({}, next.cx); await next.drain();
  assert.equal(next.requests[0].scope.comparison.mode, "branch");
  assert.equal(next.requests[0].scope.comparison.base, null, "base refs must not leak to another checkout");
  assert.equal(next.requests[0].view.context, 23);
  assert.equal(next.mod.diffStyle, "unified");
  assert.equal(next.mod.filesOpen, false);
  assert.equal(next.mod.commentsOpen, true);
  assert.equal(next.mod.onlyUnread, true);
  const same = harness(); same.state.shared = JSON.parse(JSON.stringify(h.state.shared));
  same.state.props = { presentation: "full" };
  same.mod.init({}, same.cx); await same.drain();
  assert.equal(same.requests[0].scope.comparison.base, "origin/custom-base");
  next.mod.changeComparison("uncommitted", null, next.cx); await next.drain();
  const later = harness(); later.state.shared = JSON.parse(JSON.stringify(next.state.shared));
  later.state.props = { presentation: "full" };
  later.mod.init({}, later.cx); await later.drain();
  assert.equal(later.requests[0].scope.comparison.mode, "uncommitted");
});

test("malformed saved preferences use safe defaults", () => {
  const prefs = review.fullPreferences({ mode: "bad", contextLines: -2, filesOpen: "yes", diffStyle: "bad" });
  assert.equal(prefs.mode, "branch"); assert.equal(prefs.contextLines, 3);
  assert.equal(prefs.filesOpen, true); assert.equal(prefs.diffStyle, "split");
});

test("syntax toggles persist and colored rows keep the deferred renderer handler-free", async () => {
  const h = harness(); h.state.props = { presentation: "full" };
  h.mod.init({}, h.cx); await h.drain();
  const file = h.mod.data.snapshot.files[0];
  file.rows[0].text = 'const value = "hello";';
  h.mod.syntaxCache = null; h.mod.prepareSyntax(h.mod.data.snapshot);
  h.mod.render(h.cx);
  const start = h.nodes.length;
  h.state.diffList.render(1);
  assert.ok(h.nodes.slice(start).every(n => Object.keys(n.events).length === 0));
  assert.equal(h.mod.syntax, true);
  openFullOptions(h);
  h.nodes.filter(n => n.id === "full-syntax").at(-1).events.on_click(null, h.cx);
  assert.equal(h.mod.syntax, false); assert.equal(h.mod.syntaxCache, null);
  const next = harness(); next.state.shared = JSON.parse(JSON.stringify(h.state.shared));
  next.state.props = { presentation: "full" };
  next.mod.init({}, next.cx); await next.drain();
  assert.equal(next.mod.syntax, false);
});

for (const full of [false, true]) test(`${full ? "full review" : "sidebar"} shows a neutral empty state outside Git and recovers on Refresh`, async () => {
  const h = harness(); h.state.props = full ? { presentation: "full" } : {};
  h.state.reply = async () => ({ code: 1, stdout: JSON.stringify({ ok: false,
    error: "Git command failed (128): fatal: not a git repository (or any of the parent directories): .git" }) });
  h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  assert.equal(h.mod.error, null);
  assert.ok(h.nodes.some(n => n.id === "review-empty-checkout"));
  assert.ok(!h.nodes.some(n => n.id === "review-error" || n.id === "send-review" || n.id === "full-send"));
  h.mod.saveComment(h.cx); h.mod.sendToSession(h.cx); await h.drain();
  assert.equal(h.requests.length, 1);
  h.state.reply = null;
  h.nodes.find(n => n.id === "empty-refresh").events.on_click(null, h.cx); await h.drain();
  assert.equal(h.mod.snapshotError, null); assert.ok(h.mod.data.snapshot);
});

test("no selected folder shows an empty state without calling Git", async () => {
  const h = harness(); h.state.scope.repo = "";
  h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  assert.equal(h.mod.error, null); assert.equal(h.requests.length, 0);
  assert.ok(h.nodes.some(n => n.id === "review-empty-checkout"));
});

test("a checkout losing Git hides stale actions and preserves drafts through recovery", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  const cached = h.mod.data;
  h.mod.editor.set_value("keep original intent");
  h.mod.draft.anchor({ side: "new", start: 2, end: 2 }, "r1");
  h.mod.snapshotFailed("fatal: not a git repository (or any of the parent directories): .git", h.state.scope);
  const start = h.nodes.length; h.mod.render(h.cx);
  assert.ok(h.nodes.slice(start).some(n => n.id === "review-empty-checkout"));
  assert.ok(!h.nodes.slice(start).some(n => n.id === "diff-0" || n.id === "save-note"));
  const count = h.requests.length;
  h.mod.act("resolve", { id: "note1", resolved: true }, h.cx);
  h.mod.sendToSession(h.cx); await h.drain(); assert.equal(h.requests.length, count);
  assert.equal(h.mod.data, cached); assert.equal(h.mod.editor.value(), "keep original intent");
  h.state.revision = "r2"; h.mod.refresh(h.cx, true); await h.drain();
  assert.equal(h.mod.editor.value(), "keep original intent");
  assert.equal(h.mod.needsSelection, true); assert.equal(h.mod.snapshotError, null);
});

test("unreachable machines show a connection state, not an empty checkout", async () => {
  const h = harness(); h.state.scope.machine = "manjaro";
  const error = 'Command failed (5): {"error":{"kind":"unavailable","message":"manjaro is unreachable: cannot reach manjaro: ssh: connect to host 192.0.2.10 port 22: Operation timed out","hint":"hc machine ls shows when it comes back"}}';
  h.state.reply = async () => ({ code: 1, stdout: JSON.stringify({ ok: false, error }) });
  h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  assert.equal(h.mod.snapshotError.kind, "offline");
  const text = h.nodes.flatMap(n => n.children).filter(v => typeof v === "string");
  assert.ok(text.includes("manjaro is unavailable"));
  assert.ok(!text.includes("Select a Git checkout"));
  assert.ok(text.includes("Files"), "the file list's header still shows");
  assert.ok(!text.some(v => v.includes('"kind":"unavailable"')));
});

test("failed refresh preserves cached rows but blocks review actions until recovery", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  const cached = h.mod.data;
  h.state.reply = async () => ({ code: 1, stdout: JSON.stringify({ ok: false, error: "Connection timed out" }) });
  h.mod.refresh(h.cx); await h.drain();
  assert.equal(h.mod.data, cached);
  const count = h.requests.length;
  h.mod.sendToSession(h.cx);
  h.mod.act("resolve", { id: "note1", resolved: true }, h.cx);
  await h.drain(); assert.equal(h.requests.length, count);
  h.mod.render(h.cx);
  assert.ok(!h.nodes.filter(n => n.id === "send-review").at(-1).events.on_click);
  h.state.reply = null;
  h.mod.refresh(h.cx, true); await h.drain();
  assert.equal(h.mod.snapshotError, null);
  h.mod.render(h.cx);
  assert.ok(h.nodes.filter(n => n.id === "send-review").at(-1).events.on_click);
});

test("known offline machines skip automatic Git calls but Retry still probes", async () => {
  const h = harness(); h.state.scope.machine = "manjaro";
  h.state.machines = [{ name: "manjaro", layout: "unavailable" }];
  h.mod.init({}, h.cx); await h.drain();
  assert.equal(h.requests.length, 0);
  assert.equal(h.mod.snapshotError.kind, "offline");
  h.mod.refresh(h.cx, true); await h.drain();
  assert.equal(h.requests[0].op, "snapshot");
});

test("retry after disconnection preserves drafts and requires reselection on changed code", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.editor.set_value("keep this draft");
  h.mod.snapshotFailed("Connection timed out", h.state.scope);
  h.state.revision = "changed-while-offline";
  h.mod.refresh(h.cx, true); await h.drain();
  assert.equal(h.mod.editor.value(), "keep this draft");
  assert.equal(h.mod.needsSelection, true);
  assert.equal(h.mod.snapshotError, null);
});

test("confirmed Send focuses only the exact recipient; failed Send never changes focus", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.sendToSession(h.cx); await h.drain();
  assert.equal(h.state.commands.at(-1)?.name, "pane.focus");
  assert.equal(h.state.commands.at(-1)?.args.terminal, "t7");
  h.state.commands = [];
  h.state.reply = async () => ({ code: 1, stdout: JSON.stringify({ ok: false, error: "Delivery not confirmed" }) });
  h.mod.sendToSession(h.cx); await h.drain();
  assert.equal(h.state.commands.length, 0);
});

test("Cmd/Ctrl Enter saves one draft without sending; plain Enter stays multiline", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.editor.set_value("save by shortcut"); h.mod.editor.focus();
  h.mod.handleKey({ key: "enter", keystroke: "enter", modifiers: {} }, h.cx);
  await h.drain(); assert.equal(h.requests.filter(r => r.op === "add").length, 0);
  h.mod.handleKey({ key: "enter", keystroke: "cmd-enter", modifiers: { platform: true } }, h.cx);
  h.mod.editor.emit("submit", { secondary: true });
  await h.drain();
  assert.equal(h.requests.filter(r => r.op === "add").length, 1);
  assert.equal(h.requests.filter(r => r.op === "send").length, 0);
  assert.equal(h.mod.editor.value(), "");
  h.mod.editor.set_value("offline draft"); h.mod.snapshotFailed("Connection timed out", h.state.scope);
  h.mod.editor.emit("submit", { secondary: true }); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "add").length, 1);
  assert.equal(h.mod.editor.value(), "offline draft");
});

test("legacy origin/develop becomes Auto; explicit remote choices remain pinned", async () => {
  const h = harness(); h.state.props = { presentation: "full" };
  const key = JSON.stringify([null, "/checkout"]);
  h.state.shared["annotator.baseRefs"] = { [key]: "origin/develop" };
  h.state.reply = async request => {
    const data = h.snapshot();
    if (request.op === "snapshot") data.snapshot.scope.comparison = { mode: "branch", base: request.scope.comparison.base ?? "develop" };
    return { code: 0, stdout: JSON.stringify({ ok: true, data }) };
  };
  h.mod.init({}, h.cx); await h.drain();
  assert.equal(h.requests[0].scope.comparison.base, null);
  assert.equal(h.mod.base, "develop"); assert.equal(h.mod.baseExplicit, false);
  assert.equal(h.state.shared["annotator.baseRefs"][key].explicit, false);
  h.mod.changeComparison("branch", "origin/develop", h.cx, true); await h.drain();
  assert.equal(h.requests.at(-1).scope.comparison.base, "origin/develop");
  const next = harness(); next.state.props = { presentation: "full" };
  next.state.shared = JSON.parse(JSON.stringify(h.state.shared));
  next.mod.init({}, next.cx); await next.drain();
  assert.equal(next.requests[0].scope.comparison.base, "origin/develop");
  next.mod.changeComparison("branch", null, next.cx, false); await next.drain();
  assert.equal(next.requests.at(-1).scope.comparison.base, null);
  assert.equal(next.state.shared["annotator.baseRefs"][key].explicit, false);
});

test("save shortcut requires composer focus; confirmed Send never redirects to a replacement chat", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.editor.set_value("draft");
  h.mod.handleKey({ key: "enter", keystroke: "ctrl-enter", modifiers: { control: true } }, h.cx);
  await h.drain(); assert.equal(h.requests.filter(r => r.op === "add").length, 0);
  h.mod.editor.focus();
  h.mod.handleKey({ key: "enter", keystroke: "ctrl-enter", modifiers: { control: true } }, h.cx);
  h.mod.editor.emit("submit", { secondary: true });
  await h.drain(); assert.equal(h.requests.filter(r => r.op === "add").length, 1);
  h.state.reply = async () => {
    h.state.agents = [{ address: "t8", pane: "p8", space: "space1", tab: "tab1", status: "idle" }];
    return { code: 0, stdout: JSON.stringify({ ok: true, data: h.snapshot() }) };
  };
  h.mod.sendToSession(h.cx); await h.drain();
  assert.equal(h.state.commands.length, 0);
});

test("switching checkout does not wait for an obsolete snapshot or let it clear the new read", async () => {
  const h = harness(), reads = [];
  const settle = async () => { for (let n = 0; n < 20; n++) await Promise.resolve(); };
  h.state.reply = request => request.op === "snapshot" ? new Promise(resolve => reads.push({ request, resolve }))
    : { code: 0, stdout: JSON.stringify({ ok: true, data: h.snapshot() }) };
  h.mod.init({}, h.cx); await settle();
  assert.equal(reads.length, 1);
  h.state.scope = { repo: "/new-checkout", machine: null };
  h.mod.render(h.cx); await settle();
  assert.equal(reads.length, 2, "new checkout read should start without waiting for the old one");
  reads[0].resolve({ code: 0, stdout: JSON.stringify({ ok: true, data: h.snapshot() }) });
  await settle();
  assert.equal(h.mod.busy, true, "obsolete completion must not release the new read's busy guard");
  const data = h.snapshot(); data.snapshot.scope = { repo: "/new-checkout", machine: null };
  reads[1].resolve({ code: 0, stdout: JSON.stringify({ ok: true, data }) });
  await h.drain();
  assert.equal(h.mod.data.snapshot.scope.repo, "/new-checkout");
  assert.equal(h.mod.busy, false);
});

test("copy branch preserves its exact name and branch headers are selectable", async () => {
  for (const full of [false, true]) {
    const h = harness(); h.state.props = full ? { presentation: "full" } : {};
    h.mod.init({}, h.cx); await h.drain();
    h.mod.data.snapshot.branch = "16611-g-deposits-refund-payment-description";
    h.mod.render(h.cx); h.mod.copyItems(h.mod.data.snapshot.files[0]);
    h.nodes.find(node => node.id === "copy-branch").events.on_click({}, h.cx);
    assert.equal(h.state.clipboard, "16611-g-deposits-refund-payment-description");
    assert.equal(h.nodes.find(node => node.id === (full ? "full-branch-name" : "review-branch-name")).selectable, true);
  }
});

test("full review checkout and file paths support native selection and exact copying", async () => {
  const h = harness(); h.state.props = { presentation: "full" };
  h.mod.init({}, h.cx); await h.drain();
  h.mod.data.snapshot.scope.repo = "/home/jakub/worktrees/16611-refund";
  h.mod.render(h.cx); h.mod.copyItems(h.mod.data.snapshot.files[0]);
  // The folder is in the pane's own header now; the file path stays selectable here.
  assert.equal(h.nodes.find(node => node.id === "full-file-path").selectable, true);
  h.nodes.find(node => node.id === "copy-checkout").events.on_click({}, h.cx);
  assert.equal(h.state.clipboard, "/home/jakub/worktrees/16611-refund");
});

test("sidebar full-review button focuses its existing live review without replacing drafts", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.openFull(h.cx); await h.drain();
  h.state.reviewTabs = [{ id: "review-tab" }];
  h.state.reviewPanes = [{ tab: "review-tab", pane: "review-pane", mod: "annotator" }];
  h.mod.editor.set_value("Keep my source draft");
  h.mod.openFull(h.cx); await h.drain();
  assert.equal(h.state.commands.filter(command => command.name === "tab.new").length, 1);
  assert.equal(h.state.commands.at(-1).name, "pane.focus");
  assert.equal(h.state.commands.at(-1).args.pane, "review-pane");
  assert.equal(h.mod.editor.value(), "Keep my source draft");
});

for (const full of [false, true]) test(`${full ? "full" : "sidebar"} Cmd/Ctrl Enter saves, opens confirmation, then sends on the next press`, async () => {
  const h = harness(); h.state.props = full ? { presentation: "full" } : {};
  h.mod.init({}, h.cx); await h.drain();
  h.mod.editor.set_value("Save this comment first"); h.mod.editor.focus();
  const chord = { key: "enter", keystroke: "cmd-enter", modifiers: { platform: true } };
  h.mod.handleKey(chord, h.cx); h.mod.editor.emit("submit", { secondary: true });
  await h.drain();
  assert.equal(h.requests.filter(request => request.op === "add").length, 1);
  assert.equal(h.requests.filter(request => request.op === "send").length, 0);
  h.mod.handleKey(chord, h.cx); h.mod.editor.emit("submit", { secondary: true });
  await h.drain();
  assert.equal(h.requests.filter(request => request.op === "send").length, 0);
  assert.equal(h.mod.reviewSendOpen, true);
  assert.equal(h.state.focusedInput, h.mod.reviewNote.editor);
  h.mod.handleKey(chord, h.cx); h.mod.reviewNote.editor.emit("submit", { secondary: true }); await h.drain();
  assert.equal(h.requests.filter(request => request.op === "send").length, 1);
});

test("Cmd/Ctrl Enter opens confirmation outside an empty composer and includes general notes", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.reviewNote.editor.set_value("Overall direction");
  h.mod.handleKey({ key: "enter", keystroke: "ctrl-enter", modifiers: { control: true } }, h.cx);
  await h.drain();
  assert.equal(h.mod.reviewSendOpen, true);
  assert.equal(h.requests.some(request => request.op === "send"), false);
  h.mod.reviewNote.editor.emit("submit", { secondary: true }); await h.drain();
  assert.equal(h.requests.at(-1).op, "send");
  assert.equal(h.requests.at(-1).note, "Overall direction");
  const noteOnly = harness(); noteOnly.mod.init({}, noteOnly.cx); await noteOnly.drain();
  noteOnly.mod.data.comments = []; noteOnly.mod.reviewNote.editor.set_value("Note-only review");
  noteOnly.mod.beginReviewSend(noteOnly.cx);
  noteOnly.mod.reviewNote.editor.emit("submit", { secondary: true }); await noteOnly.drain();
  assert.equal(noteOnly.requests.at(-1).op, "send");
  assert.equal(noteOnly.requests.at(-1).note, "Note-only review");
});

test("review shortcut respects unfinished editors, hidden drafts and delivery guards", async () => {
  for (const blocked of ["unfocused-comment", "hidden-comment", "edit", "question", "base", "blocked-agent", "missing-agent", "offline", "uncertain", "held", "shift", "alt", "plain"]) {
    const h = harness(); h.mod.init({}, h.cx); await h.drain();
    const chord = { key: "enter", keystroke: "cmd-enter", modifiers: { platform: true } };
    if (blocked === "unfocused-comment") h.mod.editor.set_value("Unfinished comment");
    if (blocked === "hidden-comment") h.mod.navigationDrafts.set(JSON.stringify([h.mod.comparisonKey(), "b.rs"]), { body: "Unfinished hidden comment" });
    if (blocked === "edit") h.mod.beginEdit(h.mod.data.comments[0], h.cx);
    if (blocked === "question") h.mod.beginQuestion({ kind: "file" }, h.cx);
    if (blocked === "base") h.mod.baseOpen = true;
    if (blocked === "blocked-agent") h.state.agents[0].status = "blocked";
    if (blocked === "missing-agent") h.state.agents = [];
    if (blocked === "offline") h.mod.snapshotFailed("Connection timed out", h.state.scope);
    if (blocked === "uncertain") h.mod.reviewNote.uncertain = true;
    if (blocked === "held") chord.is_held = true;
    if (blocked === "shift") chord.modifiers.shift = true;
    if (blocked === "alt") chord.modifiers.alt = true;
    if (blocked === "plain") { chord.keystroke = "enter"; chord.modifiers = {}; }
    h.mod.handleKey(chord, h.cx); await h.drain();
    assert.equal(h.requests.some(request => request.op === "send"), false, blocked);
  }
});

test("saving a full-view comment keeps the empty native composer mounted for the second shortcut", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.full = true;
  h.mod.composerOpen = true;
  h.mod.editor.set_value("Save, do not send"); h.mod.editor.focus();
  h.mod.editor.emit("submit", { secondary: true }); await h.drain();
  assert.equal(h.requests.filter(request => request.op === "add").length, 1);
  assert.equal(h.requests.filter(request => request.op === "send").length, 0);
  assert.equal(h.mod.composerOpen, true);
  assert.equal(h.state.focusedInput, h.mod.editor, "the second shortcut must reach the same native textarea");
  assert.equal(h.mod.editorFocused, true);
  // Parent events must not duplicate the first textarea submit.
  h.mod.handleKey({ key: "enter", keystroke: "cmd-enter", modifiers: { platform: true } }, h.cx);
  await h.drain();
  assert.equal(h.requests.filter(request => request.op === "send").length, 0);
  h.mod.editor.emit("submit", { secondary: true });
  await h.drain();
  assert.equal(h.requests.filter(request => request.op === "send").length, 0);
  assert.equal(h.mod.reviewSendOpen, true);
  h.mod.reviewNote.editor.emit("submit", { secondary: true }); await h.drain();
  assert.equal(h.requests.filter(request => request.op === "send").length, 1);
});

test("native mod focus requests give the review pane a keyboard target", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.handleCommand("focus", h.cx);
  assert.equal(h.state.reviewFocused, true);
});

test("saving does not steal keyboard focus after switching to a different pane", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.full = true;
  let finish;
  h.state.reply = () => new Promise(resolve => { finish = resolve; });
  h.mod.editor.set_value("Save this note"); h.mod.editor.focus();
  h.mod.editor.emit("submit", { secondary: true }); await Promise.resolve(); await Promise.resolve();
  h.state.focus = { ...h.state.focus, pane: "another-pane" };
  finish({ code: 0, stdout: JSON.stringify({ ok: true, data: h.snapshot() }) }); await h.drain();
  assert.notEqual(h.state.reviewFocused, true);
});

for (const full of [false, true]) test(`${full ? "full" : "sidebar"} allows review delivery to a working source`, async () => {
  const h = harness(); h.state.props = full ? { presentation: "full" } : {};
  h.mod.init({}, h.cx); await h.drain();
  h.state.agents[0].status = "working";
  h.mod.render(h.cx);
  const text = h.nodes.flatMap(node => node.children).filter(child => typeof child === "string");
  assert.equal(text.some(value => value.includes("Source session is still working")), false);
  assert.equal(typeof h.nodes.find(node => node.id === (full ? "full-send" : "send-review")).events.on_click, "function");
  h.mod.sendToSession(h.cx); await h.drain();
  assert.equal(h.requests.some(request => request.op === "send"), true);
  assert.equal(h.mod.data.comments[0].body, "Inline note");
});

test("keyboard review delivery accepts working but not blocked or unreported sources", async () => {
  for (const status of ["working", "blocked", null]) {
    const h = harness(); h.mod.init({}, h.cx); await h.drain();
    h.state.agents[0].status = status;
    h.mod.handleKey({ key: "enter", keystroke: "cmd-enter", modifiers: { platform: true } }, h.cx);
    await h.drain();
    assert.equal(h.mod.reviewSendOpen, status === "working");
    h.mod.reviewNote.editor.emit("submit", { secondary: true }); await h.drain();
    assert.equal(h.requests.some(request => request.op === "send"), status === "working", String(status));
  }
});

test("review requests go to the in-process engine and no other program runs", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  assert.deepEqual(h.requests.map(request => request.op), ["snapshot"]);
  assert.deepEqual(h.state.execs ?? [], []);
});

for (const full of [false, true]) test(`${full ? "full" : "sidebar"} has no GitHub tab, updater or AI ordering, and Refresh only reads the diff`, async () => {
  const h = harness(); h.state.props = full ? { presentation: "full" } : {};
  h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  if (full) openFullOptions(h);
  const ids = h.nodes.map(node => node.id).filter(id => typeof id === "string");
  assert.ok(ids.includes(full ? "full-refresh" : "review-refresh"));
  assert.deepEqual(ids.filter(id => /github|update|order/i.test(id)), []);
  h.nodes.find(node => node.id === (full ? "full-refresh" : "review-refresh")).events.on_click(null, h.cx); await h.drain();
  assert.deepEqual(h.requests.map(request => request.op), ["snapshot", "snapshot"]);
  for (const command of ["updates", "refresh"]) { h.mod.handleCommand(command, h.cx); await h.drain(); }
  assert.deepEqual(h.requests.map(request => request.op), ["snapshot", "snapshot", "snapshot"]);
});

// --- Carried over from Herdr's shipped Changes panel: instant refresh. The commit box moved to the Git panel (mods/git). ---

const sidebarLayout = hidden => ({ id: "root", children: [{ id: "panel", hidden, children: [
  { id: "panel-body", active: "changes", children: [{ id: "changes", content: { mod: "annotator" } }] }] }] });

test("committing moved to the Git panel: Review has no commit box", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  for (const id of ["commit-row", "commit", "commit-message", "commit-warning", "commit-note"]) assert.equal(h.nodes.some(node => node.id === id), false, id);
  assert.equal(h.mod.commitMessage, undefined);
  assert.equal(h.mod.commit, undefined);
});

test("Review shares its unsent comments per checkout, for the Git panel's commit box to warn about", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx); await h.drain();
  // Made inside the mod's own realm: compare the plain data.
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(h.state.shared["annotator.unsent"]), { "|/checkout": { count: 1, head: "head1" } }, "one unsent comment, at the HEAD it was counted at");
  h.state.saved = null; h.mod.render(h.cx); await h.drain();
  assert.equal(h.state.saved, null, "written only when it changes");
  h.mod.data.comments[0].delivery = "sent"; h.mod.render(h.cx); await h.drain();
  assert.deepEqual(plain(h.state.shared["annotator.unsent"]), {});
  // Only the Uncommitted comparison counts: a commit doesn't outdate the other comparisons' comments.
  h.mod.mode = "branch"; h.mod.data.comments[0].delivery = null; h.state.saved = null; h.mod.render(h.cx); await h.drain();
  assert.equal(h.state.saved, null);
  const full = harness(); full.state.props = { presentation: "full" };
  full.mod.init({}, full.cx); await full.drain(); full.mod.render(full.cx); await full.drain();
  assert.equal(full.state.shared["annotator.unsent"], undefined, "the full review tab leaves it to the sidebar");
});

test("the sidebar re-reads the diff shortly after files change, coalescing bursts", async () => {
  const h = harness();
  h.state.checkoutEvents = { "/checkout": [["/checkout/a.rs"], ["/checkout/b.rs"], ["/checkout/c.rs"]] };
  h.mod.init({}, h.cx); await h.drain();
  assert.equal(h.requests.length, 1);
  assert.equal(h.state.timers.length, 1, "three events, one pending refresh");
  h.state.timers[0].fire(); await h.drain();
  assert.deepEqual(h.requests.map(request => request.op), ["snapshot", "snapshot"]);
});

test("a file change never refreshes over an unfinished comment", async () => {
  const h = harness();
  h.state.checkoutEvents = { "/checkout": [["/checkout/a.rs"]] };
  h.mod.init({}, h.cx); await h.drain();
  h.mod.editor.set_value("Unfinished comment");
  h.state.timers[0].fire(); await h.drain();
  assert.equal(h.requests.length, 1);
  assert.equal(h.mod.notice, null, "and it does not nag about the draft either");
});

test("a hidden sidebar waits: it re-reads the diff once, when it is shown again", async () => {
  const h = harness(); h.state.layout = sidebarLayout(true);
  h.state.checkoutEvents = { "/checkout": [["/checkout/a.rs"], ["/checkout/b.rs"]] };
  h.mod.init({}, h.cx); await h.drain();
  assert.equal(h.state.timers?.length ?? 0, 0);
  assert.equal(h.requests.length, 1);
  h.state.layout = sidebarLayout(false); h.mod.render(h.cx); await h.drain();
  assert.equal(h.requests.length, 2);
  h.mod.render(h.cx); await h.drain();
  assert.equal(h.requests.length, 2, "once");
});

test("full review tabs and checkouts on other machines are not watched", async () => {
  const full = harness(); full.state.props = { presentation: "full" };
  full.state.checkoutEvents = { "/checkout": [["/checkout/a.rs"]] };
  full.mod.init({}, full.cx); await full.drain();
  assert.equal(full.state.timers?.length ?? 0, 0);
  assert.equal(full.state.checkoutEvents["/checkout"].length, 1, "never asked for events");

  const remote = harness(); remote.state.scope = { repo: "/checkout", machine: "vps" };
  remote.state.checkoutEvents = { "/checkout": [["/checkout/a.rs"]] };
  remote.mod.init({}, remote.cx); await remote.drain();
  assert.equal(remote.state.checkoutEvents["/checkout"].length, 1);
});

test("switching checkouts stops watching the old one", async () => {
  const h = harness();
  h.state.checkoutEvents = { "/checkout": [["/checkout/a.rs"]], "/other": [] };
  h.mod.init({}, h.cx); await h.drain();
  h.state.timers[0].cancel();
  h.state.scope = { repo: "/other", machine: null }; h.mod.refresh(h.cx); await h.drain();
  assert.equal(h.mod.checkoutWatch.root, "/other");
});

test("opening a full review forgets the registrations of review tabs that are gone", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  const elsewhere = { space: "space1", scope: { repo: "/elsewhere", machine: null } };
  h.state.shared["annotator.fullTabs"] = { "closed-review": { sourceTab: "tab7", ...elsewhere }, "open-review": { sourceTab: "tab8", ...elsewhere } };
  h.state.reviewTabs = [{ id: "open-review" }];
  h.mod.openFull(h.cx); await h.drain();
  assert.deepEqual(Object.keys(h.state.shared["annotator.fullTabs"]).sort(), ["open-review", "review-tab"]);
});

test("the send composer counts one item as one item", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.beginReviewSend(h.cx); h.mod.render(h.cx);
  assert.ok(h.nodes.some(node => node.id === "review-send-composer"));
  assert.ok(h.nodes.some(node => node.children.includes("1 review item → t7")));
});

test("switching checkouts while the panel is open loads the new one; no editor state is created during render", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  h.state.scope = { repo: "/other", machine: null };
  h.mod.render(h.cx); // The panel notices the new checkout while it renders.
  await h.drain();
  assert.equal(h.mod.error, null);
  assert.equal(h.mod.snapshotError, null);
  assert.equal(h.mod.data.snapshot.scope.repo, "/other");
  h.mod.beginReviewSend(h.cx); h.nodes.length = 0; h.mod.render(h.cx);
  assert.ok(h.nodes.some(node => node.id === "review-general-note"), "the new checkout has its own general note");
});

test("a pending side-panel restore for a tab that was closed is forgotten", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  const panel = { id: "panel", stack: "panel-body", active: "changes", hidden: false, changes: true };
  h.state.shared["annotator.sidebarFocus"] = { tab: "tab0", space: "space1", review: false,
    pending: { "closed-tab": { space: "space1", panel }, tab1: { space: "space1", panel } } };
  h.state.reviewTabs = [{ id: "tab2" }];
  h.state.focus = { ...h.state.focus, tab: "tab2", space: "space1" };
  h.mod.syncSidebar();
  assert.deepEqual(Object.keys(h.state.shared["annotator.sidebarFocus"].pending), ["tab1"]);
  assert.equal(h.state.shared["annotator.sidebarFocus"].tab, "tab2");
});

// --- The restyle: Linear's controls, menus that never push the panel down, panes with their own buttons. ---

test("split view: a row with one side empty keeps both halves the same width", async () => {
  const h = harness(); h.state.props = { presentation: "full" };
  h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  assert.equal(h.mod.diffStyle, "split");
  const start = h.nodes.length;
  h.state.diffList.render(1); // the added line: nothing on the old side
  const halves = h.nodes.slice(start).filter(node => node.pr !== undefined);
  assert.equal(halves.length, 2, "an empty half and a code half");
  assert.deepEqual(halves.map(node => [node.pr, node.border_l]), [[12, 2], [12, 2]], "same padding and border, so the divider lines up");
});

test("the side panel is called Review, with a checkout or without, and so are its toasts", async () => {
  const outside = harness();
  outside.state.reply = async () => ({ code: 1, stdout: JSON.stringify({ ok: false, error: "Git command failed (128): fatal: not a git repository (or any of the parent directories): .git" }) });
  outside.mod.init({}, outside.cx); await outside.drain(); outside.mod.render(outside.cx);
  const inside = harness(); inside.mod.init({}, inside.cx); await inside.drain(); inside.mod.render(inside.cx);
  for (const h of [outside, inside]) {
    const texts = h.nodes.flatMap(node => node.children.filter(child => typeof child === "string"));
    assert.ok(texts.includes("Review"), "titled Review");
    assert.equal(texts.includes("Changes"), false, "the old name is gone");
  }
  inside.mod.notice = "Save or cancel your draft before editing a comment.";
  assert.equal(inside.state.toasts.at(-1).title, "Review");
});

test("refresh is the same icon button with or without a checkout", async () => {
  const outside = harness();
  outside.state.reply = async () => ({ code: 1, stdout: JSON.stringify({ ok: false, error: "Git command failed (128): fatal: not a git repository (or any of the parent directories): .git" }) });
  outside.mod.init({}, outside.cx); await outside.drain(); outside.mod.render(outside.cx);
  const inside = harness(); inside.mod.init({}, inside.cx); await inside.drain(); inside.mod.render(inside.cx);
  const empty = outside.nodes.find(node => node.id === "empty-refresh"), loaded = inside.nodes.find(node => node.id === "review-refresh");
  for (const button of [empty, loaded]) {
    assert.equal(button.tooltip, "Refresh");
    assert.deepEqual(button.children.filter(child => typeof child === "string"), [], "an icon, no text");
  }
});

test("menus open over the panel: their items exist only while open", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  for (const id of ["context-more", "copy-diff", "ask-file"]) assert.equal(h.nodes.some(node => node.id === id), false, id);
  openMenu(h, "file-actions");
  for (const id of ["context-more", "copy-diff", "ask-file"]) assert.ok(h.nodes.some(node => node.id === id), id);
  h.nodes.find(node => node.id === "copy-diff").events.on_click(null, h.cx);
  assert.equal(h.mod.menu, "file", "copying keeps the menu open so ✓ Copied shows");
  h.nodes.find(node => node.id === "context-all").events.on_click(null, h.cx); await h.drain();
  assert.equal(h.mod.menu, null, "other actions close it");
  assert.equal(h.requests.at(-1).view.context, 1000000);
});

test("the sidebar's file list hides and shows from the button in its own header", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  assert.ok(h.nodes.some(node => node.id === "review-files"));
  h.nodes.find(node => node.id === "toggle-files").events.on_click(null, h.cx);
  h.nodes.length = 0; h.mod.render(h.cx);
  assert.equal(h.nodes.some(node => node.id === "review-files"), false);
  assert.ok(h.nodes.some(node => node.id === "toggle-files"), "the header stays, to show the list again");
});

test("the review tab's Files and Comments panes each hide with their own button and come back from the toolbar", async () => {
  const h = harness(); h.state.props = { presentation: "full" };
  h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  assert.ok(h.nodes.some(node => node.id === "full-toggle-files"));
  assert.equal(h.nodes.some(node => node.id === "full-show-files"), false);
  h.nodes.find(node => node.id === "full-toggle-files").events.on_click(null, h.cx);
  h.nodes.length = 0; h.mod.render(h.cx);
  assert.equal(h.mod.filesOpen, false);
  assert.ok(h.nodes.some(node => node.id === "full-show-files"));
  h.nodes.find(node => node.id === "full-show-comments").events.on_click(null, h.cx);
  h.nodes.length = 0; h.mod.render(h.cx);
  assert.ok(h.nodes.some(node => node.id === "full-comments-header"));
  assert.equal(h.nodes.some(node => node.id === "full-show-comments"), false);
  h.nodes.find(node => node.id === "full-toggle-comments").events.on_click(null, h.cx);
  assert.equal(h.mod.commentsOpen, false);
  assert.equal(h.state.shared["annotator.fullComments"], false);
});

for (const full of [false, true]) test(`${full ? "full" : "sidebar"}: choosing Branch moves nothing; the base is named beside the branch and its menu opens from the segment`, async () => {
  const h = harness(); h.state.props = full ? { presentation: "full" } : {};
  if (full) h.state.shared["annotator.fullPreferences"] = { mode: "uncommitted" };
  h.mod.init({}, h.cx); await h.drain(); h.mod.render(h.cx);
  const row = full ? "full-review-header" : "review-filters", segment = full ? "full-scope-branch" : "scope-branch";
  const before = h.nodes.filter(node => node.id === row).at(-1).children.length;
  h.nodes.filter(node => node.id === segment).at(-1).events.on_click(null, h.cx); await h.drain();
  h.mod.base = "develop"; h.nodes.length = 0; h.mod.render(h.cx);
  assert.equal(h.nodes.find(node => node.id === row).children.length, before, "no control is added beside the switch");
  const face = h.nodes.find(node => node.id === segment);
  assert.ok(face, "the Branch segment is drawn");
  assert.ok(face.children.length > 0 && !h.nodes.some(node => node.children.some(child => typeof child === "string" && child.startsWith("Branch ·"))),
    "the segment keeps its plain label");
  assert.equal(h.nodes.some(node => node.flex_grow !== undefined), false, "every segment keeps the same width");
  assert.ok(h.nodes.some(node => node.id === "review-base-hint" && node.children.includes("vs develop")), "the base is named beside the branch name");
  assert.equal(face.events.on_click, undefined, "the menu, not a click handler, takes the press");
  openMenu(h, full ? "full-base" : "choose-base");
  assert.ok(h.nodes.some(node => node.id === "base-ref-input"));
});

// --- Copy and paste in the text fields: Omarchy's Super+C / Super+V reach Herdr as Ctrl+Shift+C / V. ---

const key = (name, modifiers) => ({ key: name, keystroke: name, modifiers });

test("Super+V (Ctrl+Shift+V), Shift+Insert and Ctrl+V paste the clipboard into the field with the cursor", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.editor.set_value("Before: ");
  h.mod.editor.focus();
  h.state.clipboard = "pasted";
  for (const [name, modifiers] of [["v", { control: true, shift: true }], ["insert", { shift: true }], ["v", { control: true }]]) {
    h.state.stopped = false; h.mod.handleKey(key(name, modifiers), h.cx);
    assert.equal(h.state.stopped, true, `${name} is taken by the panel`);
  }
  assert.equal(h.mod.editor.value(), "Before: pastedpastedpasted");
});

test("Super+C (Ctrl+Shift+C) and Ctrl+Insert copy the selection and leave the text and selection as they were", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.beginReviewSend(h.cx); const field = h.mod.reviewNote.editor; field.focus();
  for (const [name, modifiers] of [["c", { control: true, shift: true }], ["insert", { control: true }]]) {
    field.set_value("copy this text"); field.set_selected_range({ start: 5, end: 9 }); h.state.clipboard = null;
    h.state.stopped = false; h.mod.handleKey(key(name, modifiers), h.cx);
    assert.equal(h.state.clipboard, "this", name);
    assert.equal(field.value(), "copy this text", `${name}: the text is unchanged`);
    assert.deepEqual(field.selection(), { start: 5, end: 9 }, `${name}: the selection is back`);
    assert.equal(h.state.stopped, true);
  }
});

test("Ctrl+Shift+X cuts the selection; with nothing selected, copy and cut leave the clipboard alone", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  const field = h.mod.editor; field.focus();
  field.set_value("copy this text"); field.set_selected_range({ start: 5, end: 10 });
  h.mod.handleKey(key("x", { control: true, shift: true }), h.cx);
  assert.equal(h.state.clipboard, "this ");
  assert.equal(field.value(), "copy text");
  assert.deepEqual(field.selection(), { start: 5, end: 5 }, "the cursor sits where the text was");
  h.state.clipboard = "kept"; field.set_selected_range({ start: 2, end: 2 });
  h.mod.handleKey(key("c", { control: true, shift: true }), h.cx);
  h.mod.handleKey(key("x", { control: true, shift: true }), h.cx);
  assert.equal(h.state.clipboard, "kept");
  assert.equal(field.value(), "copy text");
});

test("clipboard keys do nothing outside a text field, and never touch a field that lost the cursor", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.state.clipboard = "pasted";
  h.mod.handleKey(key("v", { control: true, shift: true }), h.cx);
  h.mod.handleKey(key("c", { control: true, shift: true }), h.cx);
  assert.equal(h.state.clipboard, "pasted", "no field: nothing copied over the clipboard");
  h.mod.editor.focus(); h.mod.focusReview(); // the field had the cursor, then the review took it back
  h.mod.handleKey(key("v", { control: true, shift: true }), h.cx);
  assert.equal(h.mod.editor.value(), "");
  h.mod.editor.focus();
  h.mod.handleKey(key("v", { control: true, shift: true }), h.cx);
  assert.equal(h.mod.editor.value(), "pasted", "a field with the cursor gets the paste");
  h.state.clipboard = undefined; // an image: nothing to type
  h.mod.handleKey(key("v", { control: true }), h.cx);
  assert.equal(h.mod.editor.value(), "pasted");
});

// --- An agent herdr-core reports as "done" (finished its turn) is ready, like an idle one. ---

test("a done agent is ready: questions and reviews can be sent to it", async () => {
  const h = harness(); h.state.agents[0].status = "done";
  h.mod.init({}, h.cx); await h.drain();
  assert.equal(review.reviewTargetReady(h.mod.currentSession()), true);
  h.mod.beginQuestion({ kind: "file" }, h.cx);
  h.mod.questionDraft.editor.set_value("Why?");
  h.state.reply = async () => ({ code: 0, stdout: JSON.stringify({ ok: true, data: { question: { status: "confirmed", error: null } } }) });
  h.mod.sendQuestion(h.cx); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "ask").length, 1);
  h.mod.render(h.cx);
  assert.ok(h.nodes.some(node => node.children.includes("Ready")), "the footer calls it Ready");
});

test("a question refused before delivery is not 'uncertain': nothing was typed, so it can simply be sent again", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.beginQuestion({ kind: "file" }, h.cx);
  h.mod.questionDraft.editor.set_value("Why?");
  h.state.reply = async () => ({ code: 1, stdout: JSON.stringify({ ok: false, error: "Target must be an idle agent; blocked/working/unknown states are refused" }) });
  h.mod.sendQuestion(h.cx); await h.drain();
  assert.equal(h.mod.questionDraft.status, null);
  assert.match(h.mod.questionDraft.error, /Target must be an idle agent/);
  h.state.reply = async () => ({ code: 0, stdout: JSON.stringify({ ok: true, data: { question: { status: "confirmed", error: null } } }) });
  h.mod.sendQuestion(h.cx); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "ask").length, 2, "Send question works again without the 'I checked chat' detour");
});

test("a review the agent refused sent nothing: its general note stays sendable", async () => {
  const h = harness(); h.mod.init({}, h.cx); await h.drain();
  h.mod.reviewNote.editor.set_value("Keep this note");
  h.state.reply = request => { if (request.op === "send") throw new Error("Target must be an idle or working agent; blocked/unknown states are refused"); };
  h.mod.beginReviewSend(h.cx); h.mod.confirmReviewSend(h.cx); await h.drain();
  assert.equal(h.mod.reviewNote.uncertain, false);
  assert.deepEqual(h.state.toasts.map(toast => [toast.title, toast.level]), [["Review not sent", "error"]]);
  h.state.reply = null; h.mod.confirmReviewSend(h.cx); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "send").length, 2, "sent again without the 'I checked chat' step");
});

// --- Asking while reading: the comment box switches between Comment and Ask. ---

const confirmed = async () => ({ code: 0, stdout: JSON.stringify({ ok: true, data: { question: { status: "confirmed", error: null } } }) });
const askOnLine = async (full = false) => {
  const h = harness(); h.state.props = full ? { presentation: "full", } : {};
  if (full) h.state.shared["annotator.fullPreferences"] = { mode: "uncommitted", commentsOpen: true };
  h.mod.init({}, h.cx); await h.drain();
  h.mod.selectLine(h.mod.data.snapshot.files[0].rows[0], {}, h.cx);
  h.mod.render(h.cx);
  return h;
};

for (const full of [false, true]) test(`${full ? "full" : "sidebar"}: after clicking a line, the comment box can ask the agent about it instead`, async () => {
  const h = await askOnLine(full), p = full ? "full-" : "";
  assert.ok(h.nodes.some(node => node.id === `${p}compose-comment`) && h.nodes.some(node => node.id === `${p}compose-ask`), "the Comment | Ask switch");
  assert.ok(h.nodes.some(node => node.id === (full ? "full-save" : "save-note")), "Comment is the default");
  h.nodes.filter(node => node.id === `${p}compose-ask`).at(-1).events.on_click(null, h.cx);
  h.nodes.length = 0; h.mod.render(h.cx);
  assert.equal(h.nodes.some(node => node.id === (full ? "full-save" : "save-note")), false);
  h.mod.editor.set_value("Why is this needed?");
  h.nodes.length = 0; h.mod.render(h.cx);
  h.state.reply = confirmed;
  h.nodes.filter(node => node.id === `${p}ask-send`).at(-1).events.on_click(null, h.cx); await h.drain();
  const ask = h.requests.filter(r => r.op === "ask");
  assert.equal(ask.length, 1);
  assert.deepEqual(ask[0].context, { kind: "selection", selection: { side: "new", start: 2, end: 2 } });
  assert.equal(ask[0].body, "Why is this needed?");
  assert.equal(ask[0].target, "t7");
  assert.equal(h.requests.some(r => r.op === "add"), false, "no comment is saved");
  assert.equal(h.mod.editor.value(), "", "the box is emptied for the next question");
  assert.ok(h.mod.selection, "the lines stay selected");
  assert.equal(h.mod.composeMode, "ask", "Ask stays on until switched back");
});

// The switch's track must stand out from what it sits on: in the panel the comment box is
// raised, in the review tab the composer sits on the page background.
for (const full of [false, true]) test(`${full ? "full" : "sidebar"}: the Comment | Ask switch stands out from the box it sits in`, async () => {
  const h = await askOnLine(full), p = full ? "full-" : "";
  const last = id => h.nodes.filter(node => node.id === id).at(-1);
  const track = last(`${p}compose`), selected = last(`${p}compose-comment`);
  const behind = last(full ? "full-compose-box" : "compose-box").bg ?? "#17191d";
  assert.ok(track.bg, "the track has a colour");
  assert.notEqual(track.bg, behind, "the track is not the colour of the box behind it");
  assert.notEqual(selected.bg, track.bg, "the selected segment stands out from the track");
});

test("Ctrl+Enter asks while Ask is on, and saves a comment while Comment is on", async () => {
  const h = await askOnLine();
  h.mod.composeMode = "ask"; h.mod.editor.set_value("Question?"); h.mod.editor.focus();
  h.state.reply = confirmed;
  h.mod.editor.emit("submit", { secondary: true }); await h.drain();
  assert.deepEqual(h.requests.map(r => r.op).filter(op => op !== "snapshot"), ["ask"]);
  h.mod.composeMode = "comment"; h.mod.editor.set_value("A comment"); h.state.reply = null;
  h.mod.editor.emit("submit", { secondary: true }); await h.drain();
  assert.deepEqual(h.requests.map(r => r.op).filter(op => op !== "snapshot"), ["ask", "add"]);
});

test("Ask about the whole file: with no lines selected the question is about the file's diff", async () => {
  const h = await askOnLine();
  h.mod.composeMode = "ask"; h.mod.fileNote(h.cx); h.mod.editor.set_value("What does this file do?");
  h.state.reply = confirmed; h.mod.askFromComposer(h.cx); await h.drain();
  assert.deepEqual(h.requests.find(r => r.op === "ask").context, { kind: "file" });
});

test("Ask waits for the agent: busy or missing agents can't be asked, and the box says why", async () => {
  const h = await askOnLine(); h.state.agents[0].status = "working";
  h.mod.composeMode = "ask"; h.mod.editor.set_value("Now?");
  h.nodes.length = 0; h.mod.render(h.cx);
  const send = h.nodes.find(node => node.id === "ask-send");
  assert.equal(send.events.on_click, undefined);
  assert.match(send.tooltip, /idle/);
  h.mod.askFromComposer(h.cx); await h.drain();
  assert.equal(h.requests.some(r => r.op === "ask"), false);
});

test("a question whose delivery is uncertain stays in the box with a checked retry; a refusal just shows why", async () => {
  const h = await askOnLine();
  h.mod.composeMode = "ask"; h.mod.editor.set_value("Did you see this?");
  h.state.reply = async () => ({ code: 0, stdout: JSON.stringify({ ok: true, data: { question: { status: "uncertain", error: "disconnected" } } }) });
  h.mod.askFromComposer(h.cx); await h.drain();
  assert.equal(h.mod.editor.value(), "Did you see this?", "kept: it may not have arrived");
  h.nodes.length = 0; h.mod.render(h.cx);
  assert.ok(h.nodes.some(node => node.id === "ask-retry"));
  assert.equal(h.nodes.find(node => node.id === "ask-send").events.on_click, undefined, "no plain resend while uncertain");
  h.state.reply = confirmed;
  h.nodes.find(node => node.id === "ask-retry").events.on_click(null, h.cx); await h.drain();
  assert.equal(h.requests.filter(r => r.op === "ask").at(-1).retry, true);
  assert.equal(h.mod.editor.value(), "");

  h.mod.editor.set_value("Another one");
  h.state.reply = async () => ({ code: 1, stdout: JSON.stringify({ ok: false, error: "Target must be an idle agent; blocked/working/unknown states are refused" }) });
  h.mod.askFromComposer(h.cx); await h.drain();
  assert.equal(h.mod.editor.value(), "Another one");
  assert.match(h.mod.composerQuestion.error, /idle agent/);
  assert.equal(h.mod.composerQuestion.status, null, "a refusal sent nothing");
});

for (const full of [false, true]) test(`${full ? "full" : "sidebar"}: switching Comment and Ask never changes the box's height`, async () => {
  const h = await askOnLine(full), p = full ? "full-" : "";
  h.mod.editor.set_value("Text in the box");
  const rows = () => { h.nodes.length = 0; h.mod.render(h.cx); return h.nodes.filter(node => node.id === `${p}compose-box`).at(-1).children.length; };
  const comment = rows();
  h.mod.composeMode = "ask";
  assert.equal(rows(), comment, "same rows in Ask");
  assert.ok(h.nodes.some(node => node.children.some(child => typeof child === "string" && child.includes("t7"))), "the recipient is named in the title line");
  h.mod.composerQuestion = { status: "uncertain", error: "disconnected", body: "Text in the box", target: "t7" };
  assert.equal(rows(), comment, "an unconfirmed question adds no line either");
  h.mod.composeMode = "comment";
  assert.equal(rows(), comment);
});


// The panel's ↗ opens the full review in the panel's own comparison (the user's ask, 2026-11-10):
// Last commit stays Last commit, Branch stays Branch with the same base.
test("a full review opened from the panel starts in the panel's comparison, not the one last used in a full tab", async () => {
  const key = JSON.stringify([null, "/checkout"]);
  for (const [comparison, explicit, want] of [
    [{ mode: "last_commit", base: null }, false, { mode: "last_commit", base: null }],
    [{ mode: "uncommitted", base: null }, false, { mode: "uncommitted", base: null }],
    [{ mode: "branch", base: "origin/feature" }, true, { mode: "branch", base: "origin/feature" }],
    [{ mode: "branch", base: "develop" }, false, { mode: "branch", base: null }],
  ]) {
    const h = harness();
    h.state.shared["annotator.fullPreferences"] = { mode: comparison.mode === "branch" ? "last_commit" : "branch" };
    h.state.shared["annotator.baseRefs"] = { [key]: { base: "origin/pinned", explicit: true } };
    h.state.props = { presentation: "full", scope: { repo: "/checkout", machine: null, comparison }, base_explicit: explicit };
    h.mod.init({}, h.cx); await h.drain();
    assert.deepEqual(h.requests[0].scope.comparison, want, `opened with ${JSON.stringify(comparison)}`);
  }
});

test("↗ on an open full review switches it to the panel's comparison, and a reload keeps the last one shown", async () => {
  const shared = {};
  const echo = h => async request => {
    const data = h.snapshot();
    if (request.op === "snapshot") data.snapshot.scope.comparison = { mode: request.scope.comparison.mode, base: request.scope.comparison.base ?? (request.scope.comparison.mode === "branch" ? "develop" : null) };
    return { code: 0, stdout: JSON.stringify({ ok: true, data }) };
  };
  const panel = harness(); panel.state.shared = shared; panel.state.reply = echo(panel);
  panel.mod.init({}, panel.cx); await panel.drain();
  panel.mod.changeComparison("last_commit", null, panel.cx); await panel.drain();
  panel.mod.openFull(panel.cx); await panel.drain();
  const opened = panel.state.commands.find(c => c.name === "tab.new").args.props;
  // Herdr now shows the new tab; the full review starts in Last commit.
  panel.state.reviewTabs = [{ id: "review-tab" }]; panel.state.reviewPanes = [{ tab: "review-tab", pane: "review-pane", mod: "annotator" }];
  const fullTab = () => {
    const h = harness(); h.state.shared = shared; h.state.reply = echo(h); h.state.props = opened;
    h.state.reviewTabs = [{ id: "review-tab" }];
    return h;
  };
  const full = fullTab(); full.mod.init({}, full.cx); await full.drain();
  assert.equal(full.requests[0].scope.comparison.mode, "last_commit");
  // Back in the panel: Branch, then ↗ again. It goes to the open tab, which follows.
  panel.mod.changeComparison("branch", null, panel.cx); await panel.drain();
  panel.mod.openFull(panel.cx); await panel.drain();
  assert.equal(panel.state.commands.filter(c => c.name === "tab.new").length, 1, "no second tab");
  assert.equal(panel.state.commands.at(-1).name, "pane.focus");
  full.mod.queueSidebarSync(["/app-home/shared.json"], full.cx); full.state.timers.at(-1).fire(); await full.drain();
  assert.equal(full.mod.mode, "branch");
  assert.deepEqual(full.requests.at(-1).scope.comparison, { mode: "branch", base: null });
  // A reload (or a Herdr restart) brings back what the tab showed last, not what it opened with.
  const reloaded = fullTab(); reloaded.mod.init({}, reloaded.cx); await reloaded.drain();
  assert.equal(reloaded.requests[0].scope.comparison.mode, "branch");
  // A choice made in the full tab itself is kept the same way.
  reloaded.mod.changeComparison("uncommitted", null, reloaded.cx); await reloaded.drain();
  const again = fullTab(); again.mod.init({}, again.cx); await again.drain();
  assert.equal(again.requests[0].scope.comparison.mode, "uncommitted");
  // Nothing new from the panel: a watcher event changes nothing.
  again.mod.queueSidebarSync(["/app-home/shared.json"], again.cx); again.state.timers.at(-1).fire(); await again.drain();
  assert.equal(again.mod.mode, "uncommitted");
});
