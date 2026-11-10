import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, v_resizable, resizable_panel, v_virtual_list, Scrollbar, TextareaState, Textarea, TextView, InputState, Input, Popover } from "gpui-base";
import { icon, iconButton, iconTrigger, refreshButton, segmented, menuBox, menuSeparator, menuHeading, tab, toggleChip, paneHeader } from "./ui.js";
import { spaces, panes, focused, agents, exec, notify, props, theme, settings, shared, setShared, run, layout, appHome, watchFolder, machines, nextCommand } from "herdr";
import { selectionFor, selectionPayload, selected, inlineAt, pendingComments, sessionTarget, fileStats, pathParts, commentStatus, commentLocation, reviewSummary, unreadItems, visibleComments, layoutSidebar, reviewSidebarTransition, fullPreferences, snapshotFailure, needsFreshSnapshot, savedBaseChoice } from "./review.js";
import { renderFull } from "./full.js";
import { highlightDiff } from "./syntax.js";
import { DraftLifecycle } from "./draft.js";
import { reviewLocation } from "./review.js";
import { reviewEngine } from "./runtime.js";
import { escapeText, copiedDiff, copiedSelection, contextGaps } from "./review.js";
import { existingReviewTab, liveReviewTabs, deliveryBlocker, reviewTargetReady, reviewedDraft, idleLike } from "./review.js";
import { openedComparison, ownReviewTab, comparisonStamp } from "./review.js";

function location() {
  const fixed = props();
  return fixed?.scope ? reviewLocation(fixed) : reviewLocation(null, focused(), spaces(), panes(), agents());
}
const contextKey = () => JSON.stringify(location());
const ACTION_FAILED = { add: "Comment not saved", edit: "Comment not updated", delete: "Comment not deleted",
  resolve: "Comment not changed", read: "Comment not changed", send: "Review not sent", export: "Review not exported" };
const focusOwner = () => { const f = focused(); return JSON.stringify([f?.space, f?.tab, f?.pane]); };

export default class Annotator extends View {
  init(_props, cx) {
    this.data = null; this.open = null; this.busy = false;
    this.error = null; this.notice = null; this.context = null;
    this.snapshotError = null; this.showErrorDetails = false;
    this.sessions = new Map(); this.exportText = null;
    this.edits = new Map(); this.questions = new Map();
    this.navigationDrafts = new Map(); this.navigationFiles = new Map();
    this.reviewNotes = new Map();
    this.reviewSend = null; this.menu = null;
    // The comment box either saves a comment or asks the agent ("comment" | "ask").
    this.composeMode = "comment"; this.composerQuestion = null;
    this.full = props()?.presentation === "full"; this.onlyUnread = false;
    const preferences = this.fullSettings();
    this.commentsOpen = preferences.commentsOpen;
    this.diffStyle = preferences.diffStyle;
    this.syntax = preferences.syntax; this.syntaxCache = null;
    this.onlyUnread = this.full && preferences.onlyUnread;
    const widths = shared("annotator.fullWidths");
    this.fullWidths = Array.isArray(widths) && [2, 3].includes(widths.length) && widths.every(n => Number.isFinite(n) && n > 0)
      ? [widths[0], widths.slice(1).reduce((sum, n) => sum + n, 0)] : [260, 1230];
    this.commentWidth = Array.isArray(widths) && widths.length === 3 ? widths[2] : 330;
    this.mode = "uncommitted"; this.base = null; this.contextLines = 3;
    this.baseExplicit = false; this.editorFocused = false;
    this.comparisonAt = 0; // a full review: when the comparison it shows was set (followComparison)
    this.baseEditor = InputState.new({ placeholder: "Branch/ref, e.g. develop" });
    this.trackField(this.baseEditor);
    this.baseEditor.on("change", (_event, cx) => cx.notify());
    this.baseEditor.on("submit", (_event, cx) => this.applyBase(cx));
    this.bases = [];
    const sizes = shared("annotator.sections");
    this.sizes = Array.isArray(sizes) && sizes.length === 3 && sizes.every(n => Number.isFinite(n) && n > 0) ? sizes : [140, 360, 175];
    this.view = props()?.view === "comments" ? "comments" : "diff"; this.filesOpen = this.full ? preferences.filesOpen : true;
    this.editor = TextareaState.new({ placeholder: "What should change? Ask a question or leave feedback…", rows: 3 });
    this.draft = new DraftLifecycle(this.editor);
    this.editor.on("change", (_e, cx) => cx.notify());
    this.editor.on("focus", () => { this.editorFocused = true; this.field = this.editor; });
    this.editor.on("blur", () => { this.editorFocused = false; if (this.field === this.editor) this.field = null; });
    this.editor.on("submit", (event, cx) => {
      if (event.secondary && !event.shift && !event.is_held && !event.alt) this.reviewShortcut(cx, true);
    });
    this.output = TextareaState.new({ placeholder: "Exported review", rows: 6 });
    this.trackField(this.output);
    this.blankReviewNote = this.createReviewNote();
    this.ensureReviewNote(contextKey());
    this.handle = cx.focus_handle();
    this.refresh(cx);
    cx.timer.every(15000, cx => { this.followComparison(cx); if (!this.editor.value().trim()) this.refresh(cx); });
    cx.spawn(async cx => {
      try { for (;;) { const command = await nextCommand(); this.handleCommand(command, cx); } }
      catch (e) { this.commandError = String(e); }
    });
    // A hidden sidebar and an inactive review tab need not render. Herdr saves
    // focus in view.json; native file events keep restoration alive without
    // polling focus or keeping a redraw timer alive.
    cx.spawn(async cx => {
      try {
        for (;;) { this.queueSidebarSync(await watchFolder(appHome()), cx); }
      } catch (e) { this.sidebarWatchError = String(e); }
    });
  }

  selectableText(id, text) {
    // Plain content only: never interpret comments as HTML/Markdown or load
    // images/links from them. TextView owns native selection and Cmd/Ctrl+C.
    return TextView.html(id, escapeText(text).replace(/\n/g, "<br>"))
      .selectable(true).scrollable(false).w_full();
  }

  copyText(text, cx) {
    try {
      cx.write_to_clipboard(text);
      this.copyTimer?.cancel(); this.copiedId = this.copySource ?? null;
      if (this.copiedId) this.copyTimer = cx.timer.after(1100, cx => {
        this.copiedId = null; if (!this.closed) cx.notify();
      });
    }
    catch (error) { this.failed("Not copied", error); }
    cx.notify();
  }

  // Copy actions stay in the open menu, so "✓ Copied" shows on the item clicked.
  copyItems(file) {
    const selection = this.selection, keep = { keepOpen: true };
    return [
      this.menuItem("copy-diff", file?.truncated ? "Copy diff preview" : "Copy diff", cx => this.copyText(copiedDiff(file), cx), Boolean(file?.loaded && file.rows.length), keep),
      this.menuItem("copy-selection", "Copy selected lines", cx => this.copyText(copiedSelection(file, selection), cx), Boolean(file && selection), keep),
      this.menuItem("copy-path", "Copy file path", cx => this.copyText(file.path, cx), Boolean(file), keep),
      this.menuItem("copy-branch", "Copy branch", cx => this.copyText(this.data.snapshot.branch, cx), Boolean(this.data?.snapshot.branch), keep),
      this.menuItem("copy-checkout", "Copy checkout folder", cx => this.copyText(this.data?.snapshot.scope.repo ?? location().scope.repo, cx), true, keep),
      this.menuItem("copy-all-comments", "Copy all comments", cx => this.copyText((this.data?.comments ?? []).map(comment => `${comment.path} · ${commentLocation(comment)}\n${comment.body}`).join("\n\n"), cx), Boolean(this.data?.comments.length), keep),
    ];
  }

  // One menu open at a time ("base", "file", "options"). A Popover paints above the panel,
  // so opening a menu never pushes the rest of the panel down.
  openMenu(name, open, cx) {
    this.menu = open ? name : this.menu === name ? null : this.menu;
    if (open && name === "base") { this.baseEditor.set_value(this.baseExplicit ? this.base ?? "" : ""); this.baseEditor.focus(); }
    cx.notify();
  }

  popover(id, name, anchor, trigger, content) {
    return Popover.new(id).anchor(anchor).open(this.menu === name)
      .on_open_change((open, cx) => this.openMenu(name, open, cx))
      .trigger(trigger).content(this.menu === name ? content() : div());
  }

  menuItem(id, label, action, enabled = true, { on = null, keepOpen = false } = {}) {
    const t = theme(), copied = this.copiedId === id;
    const active = enabled && (!this.busy || id.startsWith("copy-")) && !(this.snapshotError && needsFreshSnapshot(id));
    return h_flex().id(id).h(28).flex_none().px(8).gap(8).items_center().rounded(6).text_size(12.5)
      .text_color(copied ? t.ansi2 : active ? t.foreground : t.dim)
      .when(active, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => {
        if (!keepOpen) { this.menu = null; this.focusReview(); }
        this.copySource = id.startsWith("copy-") ? id : null;
        try { action(cx); } finally { this.copySource = null; }
        cx.notify();
      }))
      .child(div().flex_1().min_w(0).truncate().child(copied ? "✓ Copied" : label))
      .when(on === true, el => el.child(svg(icon("check")).size(12).flex_none().text_color(t.accent)));
  }

  // The file's menu: context, questions, a whole-file comment and the copy actions.
  fileMenu(file) {
    const t = theme(), p = this.full ? "full-" : "", hasDraft = this.hasDraft(), selection = this.selection;
    const more = Math.min(1000000, this.contextLines + 20);
    return this.popover(`${p}file-actions`, "file", "top_right", iconTrigger(`${p}file-actions-face`, "ellipsis", t, this.menu === "file", "File actions"),
      () => menuBox(`${p}file-menu`, t, 236)
        .child(menuHeading("Context", t))
        .child(this.menuItem(`${p}context-more`, "Show 20 more lines", cx => this.expandContext(more, cx), Boolean(file) && this.contextLines < 1000000))
        .child(this.menuItem(`${p}context-all`, "Show the whole file", cx => this.expandContext(1000000, cx), Boolean(file) && this.contextLines < 1000000))
        .child(this.menuItem(this.full ? "full-context-collapse" : "context-reset", "Collapse to 3 lines", cx => this.expandContext(3, cx), this.contextLines > 3))
        .child(menuSeparator(t))
        .child(this.menuItem(`${p}new-file-comment`, "Comment on the whole file", cx => this.fileNote(cx), Boolean(file)))
        .child(this.menuItem(`${p}ask-file`, "Ask about this diff…", cx => this.beginQuestion({ kind: "file" }, cx), !hasDraft && Boolean(file?.loaded) && !file?.truncated))
        .when(Boolean(selection), el => el.child(this.menuItem(`${p}ask-selection`, "Ask about the selected lines…", cx => this.beginQuestion({ kind: "selection", selection: selectionPayload(selection) }, cx), !hasDraft)))
        .child(menuSeparator(t))
        .child(menuHeading("Copy", t))
        .children(this.copyItems(file)));
  }

  // Nothing is ever written as a line in the panel (it would push the panel down): guidance and
  // errors are toasts, and a success needs no message because its result shows in the diff.
  get notice() { return this._notice ?? null; }
  set notice(value) {
    this._notice = value ?? null;
    if (value) notify({ title: "Review", body: value, level: "warning" });
  }

  failed(title, error) {
    notify({ title, body: String(error).replace(/^Error:\s*/, ""), level: "error", timeout: 8000 });
  }

  close() { this.closed = true; this.copyTimer?.cancel(); this.sidebarTimer?.cancel(); this.checkoutTimer?.cancel(); }

  get selection() { return this.draft.selection; }
  set selection(value) { this.draft.selection = value; }
  get needsSelection() { return this.draft.needsSelection; }
  get composerOpen() { return this.draft.composerOpen; }
  set composerOpen(value) { this.draft.composerOpen = value; }
  get drafts() { return this.draft.saved; }

  get showResolved() { return shared("annotator.showResolved") === true; }

  resolvedCount() {
    const items = this.data?.comments ?? [];
    return items.length - visibleComments(items).length;
  }

  toggleResolved(cx) {
    setShared("annotator.showResolved", !this.showResolved);
    this.activeComment = null; this.activeCommentIds = null; cx.notify();
  }

  resolvedFilter(id) {
    return toggleChip(id, `Sent/resolved · ${this.resolvedCount()}`, this.showResolved, cx => this.toggleResolved(cx), theme(),
      this.showResolved ? "Hide sent and resolved comments" : "Show sent and resolved comments");
  }

  fileNote(cx) {
    if (this.editDraft || this.questionDraft) return;
    this.reviewSend = null;
    this.draft.anchor(null, this.data?.snapshot.revision);
    this.activeComment = null; this.activeCommentIds = null; this.editor.focus(); cx.notify();
  }

  cancelDraft(cx) {
    this.draft.cancel(this.context); this.notice = null; cx.notify();
  }

  fullSettings() {
    return fullPreferences(shared("annotator.fullPreferences"), {
      diffStyle: shared("annotator.diffStyle"), commentsOpen: shared("annotator.fullComments"),
    });
  }

  rememberFull(patch) {
    if (!this.full) return;
    setShared("annotator.fullPreferences", { ...this.fullSettings(), ...patch });
  }

  rememberBase(scope, base) {
    if (!this.full || !base) return;
    const key = JSON.stringify([scope.machine ?? null, scope.repo]);
    const bases = shared("annotator.baseRefs") ?? {};
    const entry = { base, explicit: this.baseExplicit };
    if (bases[key]?.base !== base || bases[key]?.explicit !== entry.explicit) setShared("annotator.baseRefs", { ...bases, [key]: entry });
  }

  baseLabel() { return this.baseExplicit ? this.base ?? "Base…" : this.base ? `Auto: ${this.base}` : "Auto"; }

  applyBase(cx) {
    const base = this.baseEditor.value().trim();
    if (base) this.changeComparison("branch", base, cx, true);
  }

  // Branch's base: the selected Branch segment opens this menu, which takes a typed ref or
  // lists the local ones.
  baseMenu(id, face, t) {
    return this.popover(id, "base", "top_right", face,
      () => menuBox("review-bases", t, 280)
        .child(h_flex().p(2).gap(5)
          .child(Input.new(this.baseEditor).id("base-ref-input").flex_1().min_w(0).h(28).px(8).rounded(6).bg(t.raised).text_size(12))
          .child(this.button("base-apply", "Compare", cx => this.applyBase(cx), Boolean(this.baseEditor.value().trim()))))
        .child(menuSeparator(t))
        .child(v_flex().id("review-bases-list").max_h(260).overflow_y_scrollbar()
          .child(this.menuItem("base-auto", "Auto · develop or the default branch", cx => this.changeComparison("branch", null, cx, false), true, { on: !this.baseExplicit }))
          .children(this.bases.map(base => this.menuItem(`base-${base}`, base, cx => this.changeComparison("branch", base, cx, true), true, { on: this.baseExplicit && this.base === base })))));
  }

  // The panel's frame and title row, Linear's: rounded and bordered as a side panel; a review
  // tab is a pane, which already has Herdr's frame around it.
  // "vs develop" beside the branch name while comparing with a base: the switch stays as it is.
  baseHint(t) {
    return this.mode === "branch" && this.base
      ? div().id("review-base-hint").flex_none().text_size(11).text_color(t.dim).child(`vs ${this.base}`) : null;
  }

  frame(el, t) {
    const base = el.size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13);
    return this.full ? base : base.rounded(10).overflow_hidden().border_1().border_color(t.border);
  }

  header(t, title, middle, controls) {
    return h_flex().id("review-header").h(42).flex_none().px(14).gap(4).items_center().border_b(1).border_color(t.border)
      .child(div().flex_none().font_semibold().child(title))
      .child(middle ?? div().flex_1())
      .children(controls);
  }

  // Uncommitted / Last commit / Branch. The segments never change size or label; while Branch is
  // selected its segment opens the base menu, and the base is named beside the branch name.
  scopeSwitch(id, t) {
    const head = this.data?.snapshot.head, branch = this.mode === "branch";
    const base = this.base ?? "Auto";
    return segmented(id, [
      { value: "uncommitted", label: "Uncommitted", id: this.full ? "full-scope-local" : "scope-uncommitted", tooltip: "Changes not committed yet" },
      { value: "last_commit", label: "Last commit", id: this.full ? "full-scope-last-commit" : "scope-last-commit", enabled: !this.data || Boolean(head), tooltip: "The last commit, plus uncommitted changes" },
      { value: "branch", label: "Branch", id: this.full ? "full-scope-branch" : "scope-branch",
        tooltip: branch ? `Compared with ${base}${this.baseExplicit ? "" : " (picked automatically)"} · click to change the base` : "Everything since the branch left its base, committed or not",
        menu: face => this.baseMenu(this.full ? "full-base" : "choose-base", face, t) },
    ], this.mode, (mode, cx) => this.changeComparison(mode, mode === "branch" ? this.base : null, cx), t);
  }

  comparisonKey() { return JSON.stringify([this.context, this.mode, this.baseExplicit ? this.base : null]); }
  navigationKey() { return JSON.stringify([this.comparisonKey(), this.open]); }

  stashNavigationDraft() {
    const key = this.navigationKey();
    if (this.editor.value().trim() || this.selection || this.composerOpen) this.navigationDrafts.set(key, {
      body: this.editor.value(), selection: this.selection, revision: this.draft.revision,
      needsSelection: this.needsSelection, composerOpen: this.composerOpen, contextLines: this.contextLines,
    });
    else this.navigationDrafts.delete(key);
    this.navigationFiles.set(this.comparisonKey(), this.open);
    this.editor.set_value(""); this.draft.reset();
  }

  restoreNavigationDraft() {
    const key = this.navigationKey(), draft = this.navigationDrafts.get(key);
    if (draft) {
      this.editor.set_value(draft.body); this.selection = draft.selection; this.draft.revision = draft.revision;
      this.draft.needsSelection = draft.needsSelection; this.composerOpen = draft.composerOpen;
      this.contextLines = draft.contextLines; this.navigationDrafts.delete(key);
    }
    if (this.editDraft) this.activeComment = this.editDraft.id;
    return Boolean(draft?.body.trim() || this.editDraft || this.questionDraft);
  }

  draftPaths() {
    const paths = new Set(), comparison = this.comparisonKey();
    if (this.hasDraft() && this.open) paths.add(this.open);
    for (const [key, draft] of this.navigationDrafts) {
      const [scope, path] = JSON.parse(key);
      if (scope === comparison && draft.body.trim()) paths.add(path);
    }
    for (const key of [...this.edits.keys(), ...this.questions.keys()]) {
      const [scope, path] = JSON.parse(key);
      if (scope === comparison) paths.add(path);
    }
    return paths;
  }

  reviewFiles(snapshot = this.data?.snapshot) {
    const files = snapshot?.files ?? [], present = new Set(files.map(file => file.path));
    const drafts = [...this.draftPaths()].filter(path => path && !present.has(path));
    return drafts.length ? [...files, ...drafts.map(path => ({ path, status: "draft", rows: [], loaded: false, draftOnly: true,
      note: "Unfinished draft: this file has no diff in this comparison. The text is kept; copy or cancel it, or return when the file changes." }))] : files;
  }

  canSaveComment() {
    return Boolean(!this.editDraft && !this.questionDraft && !this.needsSelection && this.editor.value().trim()
      && this.data?.snapshot.files.some(file => file.path === this.open && file.loaded));
  }

  saveComment(cx) {
    if (this.busy || this.snapshotError || !this.canSaveComment()) return;
    this.act("add", { path: this.open, selection: selectionPayload(this.selection), body: this.editor.value(),
      reviewed: reviewedDraft(this.data.snapshot, this.open, this.selection) }, cx);
  }

  get editDraft() { return this.edits.get(this.navigationKey()); }
  get questionDraft() { return this.questions.get(this.navigationKey()); }
  hasDraft() { return Boolean(this.editor.value().trim() || this.editDraft || this.questionDraft); }
  hasReviewDrafts() {
    const sameReview = key => JSON.parse(key)[0] === this.comparisonKey();
    return this.hasDraft() || [...this.edits.keys(), ...this.questions.keys()].some(sameReview)
      || [...this.navigationDrafts.entries()].some(([key, draft]) => sameReview(key) && draft.body?.trim());
  }

  beginEdit(comment, cx) {
    if (this.busy || this.snapshotError || contextKey() !== this.context || comment.delivery || comment.resolved) return;
    if (this.hasDraft()) { this.notice = "Save or cancel your draft before editing a comment."; cx.notify(); return; }
    this.reviewSend = null;
    const editor = TextareaState.new({ value: comment.body, rows: 3 });
    editor.set_value(comment.body); editor.on("change", (_event, cx) => cx.notify()); this.trackField(editor);
    editor.on("submit", (event, cx) => { if (event.secondary && !event.shift) this.saveEdit(cx); });
    this.edits.set(this.navigationKey(), { id: comment.id, expected_body: comment.body, editor });
    this.activeComment = comment.id; this.activeCommentIds = null; this.view = this.full ? this.view : "comments"; editor.focus(); cx.notify();
  }

  saveEdit(cx) {
    const edit = this.editDraft;
    if (!edit?.editor.value().trim()) return;
    this.act("edit", { id: edit.id, expected_body: edit.expected_body, body: edit.editor.value() }, cx);
  }

  beginQuestion(context, cx) {
    if (this.busy || this.snapshotError || !this.data || contextKey() !== this.context) return;
    if (this.hasDraft()) { this.notice = "Save or cancel your draft before asking a question."; cx.notify(); return; }
    const file = this.data.snapshot.files.find(f => f.path === this.open);
    if (!file?.loaded || file.truncated) { this.notice = "Load a complete preview before asking about this diff."; cx.notify(); return; }
    this.reviewSend = null;
    const editor = TextareaState.new({ placeholder: "What do you want to ask about this code?", rows: 3 });
    editor.on("change", (_event, cx) => cx.notify()); this.trackField(editor);
    editor.on("submit", (event, cx) => { if (event.secondary && !event.shift) this.sendQuestion(cx); });
    this.questions.set(this.navigationKey(), { id: this.questionId(), path: file.path, context,
      revision: this.data.snapshot.revision, scope: this.data.snapshot.scope,
      view: this.data.snapshot.view ?? { file: file.path, context: this.contextLines }, editor, status: null });
    this.notice = null; editor.focus(); cx.notify();
  }

  sendQuestion(cx, retry = false) {
    const draft = this.questionDraft, target = this.currentSession();
    if (!draft || this.busy || this.snapshotError || !draft.editor.value().trim() || contextKey() !== this.context) return;
    if (draft.status === "uncertain" && !retry) return;
    if (!idleLike(target)) { draft.error = "Focus the source chat and wait until it is idle."; cx.notify(); return; }
    if (retry && (draft.body !== draft.editor.value() || draft.target !== target.address)) {
      draft.error = "Retry must use the original question and recipient. Check the chat first."; cx.notify(); return;
    }
    const key = this.context, navigation = this.navigationKey(), body = draft.editor.value();
    draft.body = body; draft.target = target.address; draft.status = "uncertain"; draft.error = null;
    this.busy = true; cx.notify();
    cx.spawn(async cx => {
      try {
        const data = await this.request({ op: "ask", scope: draft.scope, revision: draft.revision, view: draft.view,
          question_id: draft.id, target: draft.target, path: draft.path, context: draft.context, body, retry });
        draft.status = data.question.status;
        draft.error = data.question.error;
        if (draft.status === "confirmed") {
          if (draft.editor.value() === body) this.questions.delete(navigation);
          else { draft.status = null; draft.id = this.questionId(); }
          if (contextKey() === key) {
            if (agents().some(a => a.address === draft.target)) run("pane.focus", { terminal: draft.target });
          }
        }
      } catch (e) {
        // The engine throws only before anything is typed (a refusal, a changed diff): the question
        // is not "uncertain", and Send question works again.
        draft.status = null; draft.error = String(e).replace(/^Error:\s*/, "");
      }
      finally { this.busy = false; cx.notify(); }
    });
  }

  // Asking from the comment box: the text is a question about the selected lines (or the whole
  // file's diff), sent once to the idle agent in this tab. Nothing is saved; the lines stay
  // selected and the box is emptied for the next question. Delivery follows the same rules as
  // the Ask composer: an uncertain one is kept and only re-sent after the person checks.
  askFromComposer(cx, retry = false) {
    const target = this.currentSession(), body = this.editor.value(), previous = this.composerQuestion;
    if (this.busy || this.snapshotError || !this.data || !body.trim() || contextKey() !== this.context) return;
    if (previous?.status === "uncertain" && !retry) return;
    const blocked = this.askBlocker(target);
    if (blocked) { this.composerQuestion = { ...(previous ?? {}), status: previous?.status ?? null, error: blocked }; this.failed("Question not sent", blocked); cx.notify(); return; }
    if (retry && (previous?.body !== body || previous?.target !== target.address)) {
      previous.error = "A retry needs the same question and agent. Check the chat first."; this.failed("Question not sent", previous.error); cx.notify(); return;
    }
    const file = this.data.snapshot.files.find(candidate => candidate.path === this.open);
    if (!file?.loaded || file.truncated) { this.notice = "Load a complete preview before asking about this diff."; cx.notify(); return; }
    const snapshot = this.data.snapshot;
    const question = retry ? previous : { id: this.questionId(), body, target: target.address, path: file.path,
      context: this.selection ? { kind: "selection", selection: selectionPayload(this.selection) } : { kind: "file" } };
    question.status = "uncertain"; question.error = null; this.composerQuestion = question;
    this.busy = true; cx.notify();
    cx.spawn(async cx => {
      try {
        const data = await this.request({ op: "ask", scope: snapshot.scope, revision: snapshot.revision,
          view: snapshot.view ?? { file: file.path, context: this.contextLines }, question_id: question.id, target: question.target,
          path: question.path, context: question.context, body: question.body, retry });
        question.status = data.question.status; question.error = data.question.error;
        if (question.status === "confirmed") {
          if (this.editor.value() === question.body) this.editor.set_value("");
          if (this.composerQuestion === question) this.composerQuestion = null;
        } else notify({ title: "Question may not have arrived", body: `${question.error ?? "Delivery was not confirmed"}. Check the agent's chat, then use Ask again.`, level: "warning", timeout: 10000 });
      } catch (error) {
        // Thrown only before anything was typed: not uncertain, just not sent.
        question.status = null; question.error = String(error).replace(/^Error:\s*/, "");
        this.failed("Question not sent", question.error);
      } finally { this.busy = false; cx.notify(); }
    });
  }

  askBlocker(target) {
    if (!target) return "No agent in this tab to ask.";
    if (!idleLike(target)) return target.status === "blocked" ? "The agent needs you first. Answer it, then ask." : "The agent is busy. Ask when it is idle.";
    return null;
  }

  // `onRaised`: the panel's comment box is raised, so the switch needs a lighter track there.
  composeSwitch(p, t, onRaised = false) {
    return segmented(`${p}compose`, [
      { value: "comment", label: "Comment", id: `${p}compose-comment`, tooltip: "Save a comment for the review" },
      { value: "ask", label: "Ask", id: `${p}compose-ask`, tooltip: "Ask the agent about this code now; nothing is saved" },
    ], this.composeMode, (mode, cx) => { this.composeMode = mode; cx.notify(); }, t, 24, onRaised ? t.selected : t.raised).w(150);
  }

  composeTitle(selection, file) {
    const what = selection ? `${selection.side === "old" ? "old " : ""}L${selection.start}${selection.end === selection.start ? "" : `–${selection.end}`}` : "this file";
    return file || selection ? `${this.composeMode === "ask" ? "Ask about" : "Comment on"} ${what}` : "Select a changed file first";
  }

  // The box's title line, the same height in both modes: in Ask it also names who receives the
  // question. Nothing else ever adds a line, so switching Comment / Ask moves nothing.
  composeTitleRow(p, selection, file, t, size = 11.5) {
    const ask = this.composeMode === "ask", target = this.currentSession();
    const to = target ? `→ ${target.program?.name ?? target.app ?? "Agent"} · ${target.address} · ${target.status}` : "→ no agent in this tab";
    return h_flex().id(`${p}compose-title`).min_w(0).gap(6).items_center()
      .child(div().flex_none().font_semibold().text_size(size).text_color(selection ? t.accent : t.foreground).child(this.composeTitle(selection, file)))
      .when(ask, el => el.child(div().id(`${p}ask-to`).min_w(0).truncate().text_size(10.5).text_color(target && idleLike(target) ? t.dim : t.ansi3).child(to)));
  }

  // The box's main button: Save comment, or Ask agent (with a checked retry when uncertain).
  composeActions(p, t, saveId) {
    if (this.composeMode !== "ask") {
      return [div().flex_1(), this.button(saveId, "+ Save comment", cx => this.saveComment(cx), this.canSaveComment(), "primary").tooltip("Save comment · ⌘Enter / Ctrl+Enter")];
    }
    const target = this.currentSession(), q = this.composerQuestion, uncertain = q?.status === "uncertain";
    const file = this.data?.snapshot.files.find(candidate => candidate.path === this.open);
    const blocked = this.askBlocker(target) ?? (!file?.loaded || file.truncated ? "Load a complete preview before asking." : null);
    const ready = !blocked && Boolean(this.editor.value().trim()) && !uncertain;
    return [div().flex_1(),
      ...(uncertain && !this.busy ? [this.button(`${p}ask-retry`, "I checked the chat · Ask again", cx => this.askFromComposer(cx, true), !blocked, "outline")] : []),
      this.button(`${p}ask-send`, this.busy && uncertain ? "Asking…" : "Ask agent", cx => this.askFromComposer(cx), ready, "primary")
        .tooltip(blocked ?? (uncertain ? "Check the chat first, then use Ask again" : "Ask the agent · ⌘Enter / Ctrl+Enter"))];
  }

  questionComposer() {
    const draft = this.questionDraft;
    if (!draft) return div();
    const target = this.currentSession();
    return v_flex().id("question-composer").p(10).gap(6).flex_none().border_t(1).border_color(theme().border)
      .child(div().font_semibold().text_size(12).child(`Ask · ${draft.path} · ${draft.context.kind}`))
      .child(Textarea.new(draft.editor).h(70).w_full())
      .child(div().text_size(11).text_color(theme().muted).child(target ? `To ${target.address} · ${target.status}` : "Source chat unavailable"))
      .when(Boolean(draft.error), el => el.child(div().text_size(11).text_color(theme().ansi3).child(draft.error)))
      .when(draft.status === "uncertain", el => el.child(div().text_size(11).text_color(theme().ansi3).child("Delivery is uncertain. Check the chat before retrying. Do not change the question or recipient.")))
      .child(h_flex().gap(5)
        .child(this.button("question-cancel", "Close", cx => { this.questions.delete(this.navigationKey()); cx.notify(); }))
        .child(this.button("question-send", "Send question", cx => this.sendQuestion(cx), Boolean(draft.editor.value().trim()) && idleLike(target) && draft.status !== "uncertain", "primary"))
        .when(draft.status === "uncertain", el => el.child(this.button("question-retry", "I checked chat · Send again", cx => this.sendQuestion(cx, true), idleLike(target)))));
  }

  handleCommand(command, cx) {
    if (command === "focus") this.focusReview();
    else if (command === "submit") this.reviewSendOpen ? this.confirmReviewSend(cx) : this.beginReviewSend(cx);
    else if (command === "ask") this.beginQuestion(this.selection ? { kind: "selection", selection: selectionPayload(this.selection) } : { kind: "file" }, cx);
    else if (command === "scope") {
      const modes = ["uncommitted", "last_commit", "branch"];
      this.changeComparison(modes[(modes.indexOf(this.mode) + 1) % modes.length], this.base, cx);
    } else if (command === "refresh") this.refresh(cx, true);
    else if (command === "full") this.openFull(cx);
    cx.notify();
  }

  consumeOpenRequest(cx) {
    const request = shared("annotator.open");
    if (!request) return;
    const clear = () => { if (shared("annotator.open")?.id === request.id) setShared("annotator.open", null); };
    if (typeof request.id !== "string" || !request.id || !Number.isFinite(request.at)
      || Date.now() - request.at > 30000 || request.at > Date.now() + 5000 || typeof request.path !== "string"
      || !request.path.startsWith("/") || request.path.includes("\0") || request.path.split("/").some(p => p === ".." || p === ".")) { clear(); return; }
    if (this.busy || this.snapshotError || !this.data) return;
    const scope = this.data.snapshot.scope, root = scope.repo.replace(/\/$/, "");
    if ((request.on ?? null) !== (scope.machine ?? null) || !request.path.startsWith(`${root}/`)) return;
    if (this.openRequestId !== request.id) { this.openRequestId = request.id; this.refresh(cx, true, true); return; }
    const path = request.path.slice(root.length + 1), file = this.data.snapshot.files.find(f => f.path === path);
    if (!file) { this.notice = "Requested file has no diff in this scope."; clear(); return; }
    if (this.open !== path || !file.loaded) { this.selectFile(path, cx); return; }
    this.view = "diff"; this.filesOpen = true; clear();
  }

  trackField(state) {
    state.on("focus", () => { this.field = state; });
    state.on("blur", () => { if (this.field === state) this.field = null; });
  }

  // A text field offers no way to read its selection. Swap the selection for a marker, see where
  // the marker landed, then put the text back: `{ before, start, end, text }`, or null. Ranges
  // are in the same units as JavaScript strings (checked in Herdr, emoji included).
  selectionOf(state) {
    const before = state.value(), marker = "\uE000";
    if (before.includes(marker)) return null;
    state.replace(marker);
    const after = state.value(), start = after.indexOf(marker), length = before.length - (after.length - marker.length);
    if (start < 0 || length < 0) { state.set_value(before); return null; }
    return { before, start, end: start + length, text: before.slice(start, start + length) };
  }

  copySelection(state, cut, cx) {
    const selection = this.selectionOf(state);
    if (!selection) return;
    const { before, start, end, text } = selection;
    if (cut && text) { state.set_value(before.slice(0, start) + before.slice(end)); state.set_selected_range({ start, end: start }); }
    else { state.set_value(before); state.set_selected_range({ start, end }); }
    if (text) cx.write_to_clipboard(text);
  }

  // Omarchy counts Herdr as a terminal, so Super+C / Super+V arrive as Ctrl+Shift+C / Ctrl+Shift+V,
  // which Herdr's text fields don't know. Key listeners only see keys no binding took, so a field
  // that handles a chord itself is never handled twice. The panel does the copy, cut and paste
  // itself on the field that has the cursor.
  clipboardKey(event, cx) {
    const m = event.modifiers ?? {}, key = String(event.key ?? "").toLowerCase();
    if (!this.field || m.alt || m.platform) return false;
    const paste = (key === "v" && m.control) || (key === "insert" && m.shift && !m.control);
    const copy = (key === "c" && m.control) || (key === "insert" && m.control && !m.shift);
    const cut = key === "x" && m.control;
    if (paste) {
      const text = cx.read_from_clipboard();
      if (typeof text === "string" && text) this.field.replace(text);
    } else if (copy || cut) this.copySelection(this.field, cut, cx);
    else return false;
    cx.stop_propagation();
    return true;
  }

  handleKey(event, cx) {
    if (this.clipboardKey(event, cx)) return;
    const chord = ["cmd-enter", "ctrl-enter", "cmd-return", "ctrl-return"].includes(event.keystroke);
    if (chord && !event.is_held && !event.modifiers?.shift && !event.modifiers?.alt) {
      // Textareas own their submit events. Handling the same press here too
      // could send after an asynchronous comment save has emptied the editor.
      if (this.editorFocused || this.reviewNoteFocused) return;
      if (this.reviewShortcut(cx)) cx.stop_propagation();
      return;
    }
    if (event.key === "escape") {
      if (this.reviewSendOpen) this.cancelReviewSend(cx);
      this.requeue = null; this.exportText = null;
      this.menu = null; cx.notify();
    }
  }

  focusReview() {
    this.editorFocused = false; this.reviewNoteFocused = false;
    this.handle.focus();
  }

  reviewShortcut(cx, commentComposer = this.editorFocused) {
    // Nested editors keep their own shortcuts. Never send a batch while a ref
    // picker or an unfinished comment elsewhere in this comparison is open.
    if (this.busy || this.snapshotError || this.menu || this.editDraft || this.questionDraft) return false;
    if (this.editor.value().trim()) {
      if (!commentComposer) return false;
      if (this.composeMode === "ask") this.askFromComposer(cx); else this.saveComment(cx);
      return true;
    }
    if (this.hasReviewDrafts()) return false;
    if (this.reviewSendOpen) this.confirmReviewSend(cx); else this.beginReviewSend(cx);
    return true;
  }

  prepareSyntax(snapshot) {
    if (!this.syntax || !snapshot) { this.syntaxCache = null; return; }
    const file = snapshot.files.find(f => f.path === this.open);
    if (!file || (!this.full && file.rows.length > 120)) { this.syntaxCache = null; return; }
    const key = JSON.stringify([snapshot.revision, file.path]);
    if (this.syntaxCache?.key === key) return;
    const tokens = highlightDiff(file.rows, file.path);
    // The compact sidebar builds its code eagerly. Bound its native text-run
    // count; full review virtualizes rows and can color the whole preview.
    const count = [...tokens.values()].reduce((sum, line) => sum + line.length, 0);
    this.syntaxCache = { key, tokens: !this.full && count > 600 ? new Map() : tokens };
  }

  codeText(row, side, t, highlights) {
    const source = side ?? (row.new != null ? "new" : "old");
    const tokens = this.syntax ? highlights?.get(`${source}:${row[source]}`) : null;
    if (!tokens?.some(token => token.kind !== "plain")) return div().flex_1().min_w(0).child(row.text || " ");
    const colors = { keyword: t.ansi5, string: t.ansi2, comment: t.muted,
      number: t.ansi3, literal: t.ansi3, function: t.ansi4, type: t.ansi6, property: t.ansi4, plain: t.foreground };
    return h_flex().flex_1().min_w(0).flex_wrap().items_start().gap(0)
      .children(tokens.map(token => div().max_w("100%").text_color(colors[token.kind] ?? t.foreground).child(token.text)));
  }

  // The review engine runs inside this mod (engine.js): it reads Git, keeps the
  // saved comments and sends through herdr-core. Nothing else is started.
  async request(request) { return reviewEngine().handle(request); }

  machineUnavailable(scope) {
    return Boolean(scope.machine && machines().some(machine => machine.name === scope.machine && machine.layout === "unavailable"));
  }

  snapshotFailed(error, scope) {
    this.snapshotError = snapshotFailure(error, scope.machine);
    this.error = this.snapshotError.kind === "not-repository" ? null : this.snapshotError.message;
  }

  emptyCheckout(t) {
    const scope = location().scope;
    return this.frame(v_flex().id("review-empty-checkout"), t)
      .child(this.header(t, "Review", null, [refreshButton("empty-refresh", t, this.busy, (_e, cx) => this.refresh(cx, true))]))
      .child(v_flex().flex_1().min_h(0).p(20).gap(10).justify_center()
        .child(div().font_semibold().text_size(14).child(scope.repo ? "Not a Git checkout" : "Select a Git checkout"))
        .child(div().text_size(12).text_color(t.muted).child("Open a folder with a Git repository to review its changes."))
        .when(Boolean(scope.repo), el => el.child(div().w_full().truncate().text_size(11).text_color(t.dim)
          .child(`${scope.machine ? scope.machine + " · " : ""}${scope.repo}`)))
        .when(Boolean(this.editor.value().trim()), el => el.child(div().text_size(12).text_color(t.muted).child("Your unsaved draft is kept. Return to a Git checkout to continue."))));
  }

  errorCard(t) {
    const failure = this.snapshotError;
    return v_flex().id("review-error").m(8).p(10).gap(6).rounded(6).bg(t.ansi1 + "12").text_size(12)
      .child(div().font_semibold().text_color(t.ansi1).child(failure?.title ?? "Review operation failed"))
      .child(this.selectableText("review-error-text", this.error ?? "").text_color(t.muted))
      .child(this.button("copy-error", "Copy error", cx => this.copyText(this.snapshotError?.detail ?? this.error ?? "", cx)))
      .when(Boolean(failure && this.data), el => el.child(div().text_color(t.ansi3).child("Showing the last loaded diff. Review actions are paused until Refresh succeeds.")))
      .when(Boolean(failure), el => el.child(h_flex().gap(5)
        .child(this.button("error-retry", "Retry", cx => this.refresh(cx, true), true, "secondary"))
        .when(failure.kind === "offline", el => el.child(this.button("error-machines", "Machines…", () => run("app.settings", { section: "machines" }))))
        .when(Boolean(failure.detail), el => el.child(this.button("error-details", this.showErrorDetails ? "Hide details" : "Details", cx => { this.showErrorDetails = !this.showErrorDetails; cx.notify(); })))))
      .when(Boolean(this.showErrorDetails && failure?.detail), el => el.child(div().text_size(11).text_color(t.dim).child(failure.detail)));
  }

  refresh(cx, force = false, navigating = false) {
    const next = contextKey();
    if (this.busy && !(this.snapshotRequest && next !== this.context)) return;
    if (this.snapshotRequest && next !== this.context) {
      this.snapshotRequest = null; this.busy = false;
    }
    if (next !== this.context) {
      this.reviewSend = null; this.menu = null;
      const draft = this.draft.enter(next, this.context, { open: this.open, mode: this.mode, base: this.base, baseExplicit: this.baseExplicit, contextLines: this.contextLines }, this.data?.snapshot.revision);
      this.context = next; this.data = null; this.open = draft?.open ?? props()?.file ?? null;
      const preferences = this.fullSettings(), scope = location().scope;
      const savedBase = (shared("annotator.baseRefs") ?? {})[JSON.stringify([scope.machine ?? null, scope.repo])];
      const propBase = props()?.scope?.comparison?.base;
      const propChoice = props()?.base_explicit === undefined ? propBase : { base: propBase, explicit: props().base_explicit };
      // A full review shows what its registry entry says (the last comparison it showed, or the
      // one the panel's ↗ asked for), else the comparison the panel had when it was opened, and
      // only without either the saved preference.
      const wanted = this.full ? ownReviewTab(shared("annotator.fullTabs") ?? {}, props())?.[1].comparison ?? openedComparison(props()) : null;
      const choice = wanted ? { base: wanted.base ?? null, explicit: Boolean(wanted.explicit) }
        : this.full ? savedBaseChoice(props()?.base_explicit === true ? propChoice : savedBase ?? propChoice)
        : { base: propBase ?? null, explicit: props()?.base_explicit ?? Boolean(propBase) };
      this.comparisonAt = wanted?.at ?? 0;
      this.mode = draft?.mode ?? wanted?.mode ?? (this.full ? preferences.mode : props()?.scope?.comparison?.mode ?? "uncommitted");
      this.base = draft?.base ?? choice.base; this.baseExplicit = draft?.baseExplicit ?? choice.explicit;
      this.contextLines = draft?.contextLines ?? (this.full ? preferences.contextLines : props()?.context_lines ?? 3); this.bases = [];
      this.exportText = null; this.error = null; this.snapshotError = null; this.showErrorDetails = false; this.notice = null; this.activeComment = this.editDraft?.id ?? null; this.activeCommentIds = null; this.composerOpen = false;
      this.view = props()?.view === "comments" ? "comments" : "diff";
    } else if (this.editor.value().trim() && !navigating) {
      if (!(force && this.snapshotError)) { this.notice = "Save or cancel your draft before refreshing."; cx.notify(); return; }
    }
    const current = location();
    if (!current.scope.repo) {
      this.error = null; this.snapshotError = { kind: "not-repository" }; cx.notify(); return;
    }
    if (!force && this.machineUnavailable(current.scope)) {
      this.snapshotFailed(`Machine ${current.scope.machine} is unavailable`, current.scope); cx.notify(); return;
    }
    const context = this.context;
    const token = {}; this.snapshotRequest = token;
    const request = { op: "snapshot", scope: { ...current.scope, comparison: { mode: this.mode, base: this.baseExplicit ? this.base : null } }, view: { file: this.open, context: this.contextLines, large_diff: this.largeDiffs?.has(this.navigationKey()) ?? false } };
    this.busy = true;
    cx.spawn(async cx => {
      try {
        if (this.snapshotRequest !== token) return;
        const data = await this.request(request);
        // Only now, after the request: a task spawned while rendering starts inside the render
        // call, where Herdr refuses to create editor state.
        this.ensureReviewNote(context);
        if (this.snapshotRequest !== token || contextKey() !== context) return;
        const previousRevision = this.data?.snapshot.revision;
        if (this.data && this.data.snapshot.branch !== data.snapshot.branch) this.reviewSend = null;
        this.data = data;
        this.watchCheckout(data.snapshot.scope, cx);
        this.bases = data.snapshot.bases ?? [];
        this.base = data.snapshot.scope.comparison?.base ?? this.base;
        if (this.mode === "branch") this.rememberBase(data.snapshot.scope, this.base);
        if (this.draft.observe(data.snapshot.revision, previousRevision)) {
          this.notice = "Diff changed since this draft. Select the intended lines again, or choose File note. Your text is kept.";
        }
        if (!this.open || (!this.editor.value().trim() && !data.snapshot.files.some(f => f.path === this.open))) {
          this.open = data.snapshot.files[0]?.path ?? null;
        }
        this.prepareSyntax(data.snapshot);
        this.error = null;
        this.snapshotError = null; this.showErrorDetails = false;
        if (props()?.source_draft && !this.sourceDraftNoticeShown) {
          this.notice = "An unfinished comment is kept in the source view. Switch back there to continue it.";
          this.sourceDraftNoticeShown = true;
        }
      } catch (e) { if (this.snapshotRequest === token && contextKey() === context) this.snapshotFailed(e, current.scope); }
      finally {
        if (this.snapshotRequest === token) { this.snapshotRequest = null; this.busy = false; }
        cx.notify();
      }
    });
  }

  act(op, details, cx) {
    if (this.busy || this.snapshotError || !this.data || contextKey() !== this.context) return;
    const context = this.context;
    const originalFocus = focusOwner();
    const snapshot = this.data.snapshot;
    const draftToken = op === "add" ? this.draft.capture(context) : null;
    const editToken = op === "edit" ? this.editDraft : null;
    const editKey = this.navigationKey();
    const noteToken = ["send", "export"].includes(op) ? this.reviewNote : null;
    const sendToken = op === "send" && details.include_local ? this.reviewSend : null;
    if (op === "export") details = { note: noteToken.editor.value(), ...details };
    this.busy = true; this.error = null; this.notice = null;
    cx.spawn(async cx => {
      try {
        const data = await this.request({ op, scope: snapshot.scope, view: snapshot.view ?? { file: this.open, context: this.contextLines }, ...(["resolve", "read"].includes(op) ? {} : { revision: snapshot.revision }), ...details });
        if (op === "send" && details.note && noteToken.editor.value() === details.note) {
          noteToken.editor.set_value(""); noteToken.uncertain = false;
        }
        if (sendToken && this.reviewSend === sendToken) this.reviewSend = null;
        if (editToken) {
          if (editToken.editor.value() === details.body) this.edits.delete(editKey);
          else editToken.expected_body = details.body.trim();
        }
        if (contextKey() !== context) {
          if (draftToken) this.draft.complete(draftToken, this.context);
          return;
        }
        if (op === "export") { this.exportText = data.text; this.output.set_value(data.text); }
        else { this.data = data; this.prepareSyntax(data.snapshot); }
        if (draftToken) {
          const completed = this.draft.complete(draftToken, this.context);
          // Keep the native input mounted after a keyboard save. Removing it
          // strands focus, so a second Cmd/Ctrl+Enter never emits submit.
          // Don't reopen/focus it if the person moved to another pane.
          if (completed && this.editorFocused && focusOwner() === originalFocus) {
            this.composerOpen = true; this.editor.focus();
          }
          this.activeComment = null; this.activeCommentIds = null;
        }
        if (contextKey() !== context) return;
        if (op === "send") {
          if (agents().some(agent => agent.address === details.target)) run("pane.focus", { terminal: details.target });
        }
      } catch (e) {
        // Only a failure while typing leaves a sent note uncertain; a refusal sent nothing.
        if (op === "send" && details.note && /^(Error:\s*)?Delivery not confirmed/.test(String(e))) noteToken.uncertain = true;
        if (contextKey() === context) this.failed(ACTION_FAILED[op] ?? "Not done", e);
      }
      finally { this.busy = false; cx.notify(); }
    });
    cx.notify();
  }

  // Committing moved to the Git panel (mods/git), whose commit box warns about unsent comments the
  // way this panel's did: Review shares the count per checkout ("machine|repo"), with the HEAD it
  // counted at, so a commit made since doesn't keep warning. Written only when it changes, and after
  // render (past one await: render itself mustn't change shared state).
  shareUnsent(snapshot, count, cx) {
    const key = `${snapshot.scope.machine ?? ""}|${snapshot.scope.repo}`, entry = count > 0 ? { count, head: snapshot.head ?? null } : null;
    const all = shared("annotator.unsent") ?? {};
    if (JSON.stringify(all[key] ?? null) === JSON.stringify(entry)) return;
    cx.spawn(async () => {
      await null;
      const now = { ...(shared("annotator.unsent") ?? {}) };
      if (entry) now[key] = entry; else delete now[key];
      setShared("annotator.unsent", now);
    });
  }

  // Carried over from Herdr's shipped Changes panel: the sidebar reads the diff again soon
  // after files change. Full review tabs and other machines keep the 15-second timer.
  watchCheckout(scope, cx) {
    if (this.full || scope.machine || this.checkoutWatch?.root === scope.repo) return;
    const watch = this.checkoutWatch = { root: scope.repo };
    cx.spawn(async cx => {
      try {
        while (this.checkoutWatch === watch && !this.closed) {
          await watchFolder(watch.root);
          if (this.checkoutWatch === watch && !this.closed) this.checkoutChanged(cx);
        }
      } catch {
        // No file events for this folder (too many folders, or it is gone). The timer still refreshes.
      }
    });
  }

  checkoutChanged(cx) {
    if (this.checkoutTimer) return;
    if (!this.sidebarShown()) { this.checkoutStale = true; return; }
    // One fixed window per burst: an agent writing many files causes one read, not one per file.
    this.checkoutTimer = cx.timer.after(800, cx => { this.checkoutTimer = null; this.refreshAfterChange(cx); });
  }

  refreshAfterChange(cx) {
    // Same rule as the 15-second timer: never refresh over an unfinished comment.
    if (this.closed || contextKey() !== this.context || this.editor.value().trim()) return;
    if (this.busy) { this.checkoutStale = true; return; }
    this.refresh(cx);
  }

  sidebarShown() {
    const panel = layoutSidebar(layout());
    return !panel || (!panel.hidden && panel.changes);
  }

  currentSession() {
    const current = location();
    const pinned = props()?.source_target;
    if (pinned) return sessionTarget(agents().filter(a => a.address === pinned), current, null, pinned);
    const key = JSON.stringify([current.scope.machine, current.space, current.tab]);
    const target = sessionTarget(agents(), current, focused(), this.sessions.get(key));
    if (target) this.sessions.set(key, target.address);
    return target;
  }

  get reviewSendOpen() {
    return Boolean(this.reviewSend && this.reviewSend.comparison === this.comparisonKey()
      && this.reviewSend.branch === this.data?.snapshot.branch && contextKey() === this.context);
  }

  beginReviewSend(cx) {
    if (this.busy || this.snapshotError || !this.data || contextKey() !== this.context || this.hasReviewDrafts()) return;
    const target = this.currentSession();
    if (!reviewTargetReady(target)) { this.notice = deliveryBlocker(target, false); cx.notify(); return; }
    this.reviewSend = { comparison: this.comparisonKey(), branch: this.data.snapshot.branch, target: target.address };
    this.notice = null; this.composerOpen = false;
    this.menu = null;
    this.reviewNote.editor.focus(); cx.notify();
  }

  cancelReviewSend(cx) {
    if (this.busy) return;
    this.reviewSend = null; this.focusReview(); cx.notify();
  }

  confirmReviewSend(cx) {
    if (!this.reviewSendOpen || this.busy) return;
    if (this.currentSession()?.address !== this.reviewSend.target) {
      this.notice = "Source chat changed. Cancel and reopen Review & send."; cx.notify(); return;
    }
    this.sendToSession(cx);
  }

  reviewSendComposer() {
    const t = theme(), target = this.currentSession(), sameTarget = target?.address === this.reviewSend?.target;
    const count = pendingComments(this.data?.comments ?? []).length;
    const blocked = !sameTarget ? "Source chat changed. Cancel and reopen Review & send." : deliveryBlocker(target, this.hasReviewDrafts(), this.reviewNote.uncertain);
    return v_flex().id("review-send-composer").flex_none().px(12).py(8).gap(6).border_t(1).border_color(t.border)
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(`${count} review item${count === 1 ? "" : "s"} → ${this.reviewSend?.target}`))
        .child(this.button("review-send-cancel", "Cancel", cx => this.cancelReviewSend(cx))))
      .child(this.reviewNoteComposer())
      .when(Boolean(blocked && !this.reviewNote.uncertain), el => el.child(div().text_size(11).text_color(t.ansi3).child(blocked)))
      .child(h_flex().justify_end().child(this.button("review-send-confirm", this.busy ? "Sending…" : "Send review", cx => this.confirmReviewSend(cx),
        !blocked && !this.snapshotError && (count > 0 || Boolean(this.reviewNote.editor.value().trim())), "primary").tooltip(blocked ?? "Send review · ⌘Enter / Ctrl+Enter")));
  }

  sendToSession(cx) {
    if (this.busy || this.snapshotError || !this.data || contextKey() !== this.context || this.hasReviewDrafts()) return;
    const note = this.reviewNote.editor.value();
    if (this.reviewNote.uncertain) return;
    if (!pendingComments(this.data.comments).length && !note.trim()) return;
    const target = this.currentSession();
    if (!reviewTargetReady(target)) {
      this.notice = target ? `The open session is ${target.status}. Send when it is idle or working; permission prompts are never bypassed.`
        : "Focus the agent chat in this tab first. Reviews are never routed to another tab automatically.";
      cx.notify(); return;
    }
    this.act("send", { target: target.address, include_local: true, note }, cx);
  }

  get reviewNote() {
    return this.reviewNotes.get(this.context) ?? this.blankReviewNote;
  }

  createReviewNote() {
    const editor = TextareaState.new({ placeholder: "General note (optional)…", rows: 2 });
    editor.on("focus", () => { this.reviewNoteFocused = true; this.field = editor; });
    editor.on("blur", () => { this.reviewNoteFocused = false; if (this.field === editor) this.field = null; });
    editor.on("change", (_event, cx) => cx.notify());
    editor.on("submit", (event, cx) => {
      if (event.secondary && !event.shift && !event.is_held && !event.alt && this.reviewSendOpen) this.reviewShortcut(cx, false);
    });
    return { editor, uncertain: false };
  }

  ensureReviewNote(context) {
    if (!this.reviewNotes.has(context)) this.reviewNotes.set(context, this.createReviewNote());
  }

  reviewNoteComposer() {
    if (!this.reviewNotes.has(this.context)) return div().h(0);
    const note = this.reviewNote;
    return v_flex().gap(4)
      .child(Textarea.new(note.editor).id("review-general-note").h(54).w_full())
      .when(note.uncertain, el => el
        .child(div().text_size(11).text_color(theme().ansi3).child("Delivery unconfirmed. Check the chat before sending this note again."))
        .child(this.button("review-note-checked", "I checked chat · Allow sending again", cx => { note.uncertain = false; cx.notify(); })));
  }

  changeComparison(mode, base, cx, explicit = undefined) {
    if (this.busy) return;
    this.reviewSend = null;
    this.stashNavigationDraft();
    this.baseExplicit = explicit ?? (base !== this.base ? Boolean(base) : this.baseExplicit);
    this.mode = mode; this.base = base; this.menu = null; this.selection = null;
    this.open = this.navigationFiles.get(this.comparisonKey()) ?? this.open;
    this.activeComment = null; this.activeCommentIds = null;
    this.restoreNavigationDraft(); this.notice = null;
    this.rememberFull({ mode });
    if (mode === "branch") this.rememberBase(location().scope, base);
    if (mode === "branch" && !this.baseExplicit && !base && this.full) {
      const scope = location().scope, key = JSON.stringify([scope.machine ?? null, scope.repo]);
      setShared("annotator.baseRefs", { ...(shared("annotator.baseRefs") ?? {}), [key]: { base: null, explicit: false } });
    }
    this.recordComparison();
    this.data = null;
    this.refresh(cx, false, true);
  }

  // A full review keeps the comparison it shows in its registry entry, so a reload or a Herdr
  // restart brings it back, and the panel's ↗ can ask for another one there (followComparison).
  recordComparison() {
    if (!this.full) return;
    const reviews = shared("annotator.fullTabs") ?? {}, own = ownReviewTab(reviews, props());
    if (!own) return;
    const [tab, entry] = own;
    const comparison = { mode: this.mode, base: this.base, explicit: this.baseExplicit, at: comparisonStamp(entry.comparison) };
    this.comparisonAt = comparison.at;
    setShared("annotator.fullTabs", { ...liveReviewTabs(reviews, spaces()), [tab]: { ...entry, comparison } });
  }

  // The panel's ↗ on this open full review: show the comparison the panel shows. Runs on
  // shared-state changes and the 15 s timer; while a request is in flight it waits for the next.
  followComparison(cx) {
    if (!this.full || this.busy) return;
    const wanted = ownReviewTab(shared("annotator.fullTabs") ?? {}, props())?.[1].comparison;
    if (!wanted || !(wanted.at > this.comparisonAt)) return;
    this.comparisonAt = wanted.at;
    const branch = wanted.mode === "branch";
    const same = wanted.mode === this.mode && (!branch
      || ((wanted.base ?? null) === (this.base ?? null) && Boolean(wanted.explicit) === Boolean(this.baseExplicit)));
    if (!same) this.changeComparison(wanted.mode, branch ? wanted.base ?? null : null, cx, branch ? Boolean(wanted.explicit) : undefined);
  }

  expandContext(lines, cx) {
    if (this.busy) return;
    this.contextLines = lines; this.rememberFull({ contextLines: lines });
    if (!this.editor.value().trim()) this.selection = null;
    this.refresh(cx, false, true);
  }

  loadLargeDiff(cx) {
    if (this.busy) return;
    this.largeDiffs ??= new Set();
    this.largeDiffs.add(this.navigationKey());
    this.refresh(cx, false, true);
  }

  openFull(cx) {
    if (!this.data || this.busy || this.openingFull) return;
    const current = location(), snapshot = this.data.snapshot, target = this.currentSession();
    const reviews = shared("annotator.fullTabs") ?? {};
    const existing = existingReviewTab({ ...current, scope: snapshot.scope }, spaces(), panes(), reviews);
    // The full review shows what this panel shows: a new one starts there, an open one switches.
    const comparison = { mode: this.mode, base: this.base, explicit: this.baseExplicit };
    if (existing) {
      const entry = reviews[existing.tab];
      if (entry) setShared("annotator.fullTabs", { ...liveReviewTabs(reviews, spaces()),
        [existing.tab]: { ...entry, comparison: { ...comparison, at: comparisonStamp(entry.comparison) } } });
      if (existing.pane) run("pane.focus", { pane: existing.pane });
      else run("tab.select", { id: existing.tab });
      cx.notify(); return;
    }
    const args = { name: `Review · ${snapshot.branch ?? "changes"}`, space: current.space,
      mod: "annotator", props: { presentation: "full", scope: snapshot.scope,
        space: current.space, tab: current.tab, source_target: target?.address ?? null,
         file: this.open, base_explicit: this.baseExplicit, context_lines: this.contextLines, view: this.view,
         source_draft: this.hasDraft() } };
    const sourcePanel = layoutSidebar(layout());
    this.openingFull = true;
    cx.spawn(async cx => {
      try {
        // run() has no return value. The local app CLI returns the exact created
        // tab/pane, so only that tab is registered and focused, including on SSH.
        const result = await exec("herdr-app", ["do", "tab.new", JSON.stringify(args)]);
        const made = JSON.parse(result.stdout);
        if (result.code !== 0 || made.error || !made.tab || !made.pane) throw new Error(made.error ?? "Could not create review tab");
        const qualify = id => current.scope.machine && !id.startsWith(`${current.scope.machine}/`) ? `${current.scope.machine}/${id}` : id;
        const tab = qualify(made.tab), pane = qualify(made.pane);
        setShared("annotator.fullTabs", { ...liveReviewTabs(shared("annotator.fullTabs") ?? {}, spaces()),
          [tab]: { sourceTab: current.tab, space: current.space, sourcePanel, scope: snapshot.scope, comparison: { ...comparison, at: comparisonStamp(null) } } });
        run("pane.focus", { pane });
      } catch (e) { this.failed("Review tab not opened", e); }
      finally { this.openingFull = false; cx.notify(); }
    });
  }

  queueSidebarSync(paths, cx) {
    const root = appHome().replace(/\\/g, "/").replace(/\/$/, "");
    const relevant = paths.some(path => {
      const normalized = path.replace(/\\/g, "/").replace(/\/$/, "");
      return normalized === root || normalized === `${root}/view.json`
        || normalized === `${root}/shared.json` || normalized.startsWith(`${root}/layouts/`);
    });
    if (this.closed || this.sidebarTimer || !relevant) return;
    // Fixed window: coalesce bursts without starving focus restoration while
    // writes continue. syncSidebar only publishes an actual state transition;
    // no unconditional notify (which would repaint the entire window).
    this.sidebarTimer = cx.timer.after(100, () => {
      this.sidebarTimer = null;
      if (!this.closed) { this.syncSidebar(); this.followComparison(cx); }
    });
  }

  syncSidebar() {
    const transition = reviewSidebarTransition(shared("annotator.sidebarFocus"), focused() ?? {},
      shared("annotator.fullTabs") ?? {}, layoutSidebar(layout()));
    if (!transition) return;
    // A restore waiting for a tab that was closed will never happen: forget it.
    setShared("annotator.sidebarFocus", { ...transition.state, pending: liveReviewTabs(transition.state.pending, spaces()) });
    for (const action of transition.actions) run(action.name, action.args);
  }

  questionId() { return `ask-${Date.now()}-${Math.random().toString(36).slice(2)}`; }

  button(id, text, action, enabled = true, variant = "quiet") {
    const t = theme();
    const copied = this.copiedId === id;
    const active = enabled && (!this.busy || id.startsWith("copy-")) && !(this.snapshotError && needsFreshSnapshot(id));
    return h_flex().id(id).h(26).px(10).rounded(6).text_size(12).items_center().justify_center().flex_none()
      .text_color(copied ? t.ansi2 : active ? t.foreground : t.dim)
      .opacity(copied ? 0.72 : 1).transition("opacity", 140)
      .when(variant === "primary", el => el.bg(active ? t.solid : t.raised)
        .text_color(active ? t.solid_foreground : t.dim))
      .when(variant === "secondary", el => el.bg(t.background).border_1().border_color(t.border))
      // On a raised card the plain border is the card's own colour: outline uses the stronger one.
      .when(variant === "outline", el => el.bg(t.background).border_1().border_color(t.input))
      .when(active, el => el.cursor_pointer().hover(s => variant === "primary" ? s.opacity(0.9) : s.bg(t.hover))
        .on_click((_e, cx) => {
          this.focusReview(); this.copySource = id.startsWith("copy-") ? id : null;
          try { action(cx); } finally { this.copySource = null; }
        })).child(copied ? "✓ Copied" : text);
  }

  badge(text, color, background = null) {
    return h_flex().px(6).h(19).rounded(4).items_center().text_size(10.5).text_color(color)
      .when(Boolean(background), el => el.bg(background)).child(text);
  }

  selectFile(path, cx) {
    if (this.busy) return;
    this.reviewSend = null;
    this.focusReview();
    if (path === this.open) {
      this.view = "diff";
      if (!this.data?.snapshot.files.find(file => file.path === path)?.loaded) this.refresh(cx, false, true);
      cx.notify(); return;
    }
    this.stashNavigationDraft(); this.open = path; this.activeComment = null; this.activeCommentIds = null;
    this.restoreNavigationDraft(); this.notice = null;
    this.view = "diff"; this.refresh(cx, false, true); cx.notify();
  }

  selectLine(row, event, cx) {
    if (this.busy || this.editDraft || this.questionDraft) return;
    this.reviewSend = null;
    this.draft.anchor(selectionFor(this.selection, row, event?.modifiers?.shift), this.data?.snapshot.revision);
    this.activeComment = null; this.activeCommentIds = null; this.composerOpen = true;
    this.exportText = null; this.notice = null; this.editor.focus(); cx.notify();
  }

  commentCard(comment, t, showFile = false) {
    // Every action on a card is an outlined button; Save changes stays the solid one.
    const cardButton = (id, text, action, enabled = true, variant = "outline") => this.button(id, text, action, enabled, variant === "secondary" ? "outline" : variant);
    const status = commentStatus(comment);
    const color = t[status.tone];
    const path = pathParts(comment.path);
    const hasDiff = this.data?.snapshot.files.some(f => f.path === comment.path);
    return v_flex().id(`note-${comment.id}`).mx(8).my(6).p(10).gap(7).rounded(8).min_w(0)
      .bg(t.raised).border_1().border_color(t.border)
      .when(showFile, el => el.child(h_flex().min_w(0).items_center().gap(4)
        .child(div().flex_1().min_w(0).truncate().text_size(12).font_semibold().child(path.name))
        .child(cardButton(`open-note-${comment.id}`, hasDiff ? "View code" : "No diff", cx => {
          if (!this.busy && !this.editor.value().trim()) this.contextLines = Math.max(this.contextLines, comment.context ?? 3);
          this.selectFile(comment.path, cx);
        }, Boolean(hasDiff)))))
      .when(showFile && Boolean(path.folder), el => el.child(div().text_size(10.5).text_color(t.dim).child(path.folder)))
      .child(h_flex().flex_wrap().items_center().gap(6)
        .when(!comment.read, el => el.child(div().id(`unread-${comment.id}`).size(7).flex_none().rounded(4).bg(t.accent).tooltip("Unread")))
        .child(div().text_size(11).text_color(t.muted).child(commentLocation(comment)))
        .child(div().flex_1())
        .child(this.badge(status.label, color, color + "18")))
      .when(this.editDraft?.id !== comment.id, el => el.child(this.selectableText(`comment-body-${comment.id}`, comment.body).text_size(13).text_color(t.foreground)))
      .when(this.editDraft?.id === comment.id, el => el.child(v_flex().gap(5)
        .child(Textarea.new(this.editDraft.editor).h(70).w_full())
        .child(h_flex().gap(4)
          .child(cardButton(`cancel-edit-${comment.id}`, "Cancel", cx => { this.edits.delete(this.navigationKey()); cx.notify(); }))
          .child(cardButton(`save-edit-${comment.id}`, "Save changes", cx => this.saveEdit(cx), Boolean(this.editDraft.editor.value().trim()), "primary")))))
      .when(comment.stale && !comment.resolved && !comment.delivery, el => el.child(div().text_size(11).text_color(t.ansi3)
        .child("Code changed. This comment will not be sent. Add a new comment on the current lines.")))
      .when(comment.delivery === "uncertain", el => el.child(div().text_size(11).text_color(t.ansi3)
        .child("Check the chat before sending again; it may already have received this comment.")))
      .child(h_flex().flex_wrap().gap(4).justify_end()
        .child(cardButton(`copy-comment-${comment.id}`, "Copy", cx => this.copyText(comment.body, cx)))
        .when(!comment.resolved && !comment.delivery, el => el
          .child(cardButton(`edit-${comment.id}`, "Edit", cx => this.beginEdit(comment, cx), !this.hasDraft()))
          .child(cardButton(`delete-${comment.id}`, "Delete…", cx => { this.deleting = comment.id; cx.notify(); }, !this.hasDraft())))
        .child(cardButton(`read-${comment.id}`, comment.read ? "Mark unread" : "Mark read", cx => this.act("read", { id: comment.id, read: !comment.read }, cx), !this.editDraft))
        .when(Boolean(comment.delivery) && !comment.resolved, el => el.child(cardButton(`requeue-${comment.id}`, "Send again…", cx => {
          this.requeue = this.requeue === comment.id ? null : comment.id; cx.notify();
        })))
        .child(cardButton(`resolve-${comment.id}`, comment.resolved ? "Reopen" : "✓ Resolve", cx => this.act("resolve", { id: comment.id, resolved: !comment.resolved }, cx), !this.editDraft, "secondary")))
      .when(this.deleting === comment.id, el => el.child(h_flex().flex_wrap().gap(4).justify_end()
        .child(cardButton(`cancel-delete-${comment.id}`, "Keep comment", cx => { this.deleting = null; cx.notify(); }))
        .child(cardButton(`confirm-delete-${comment.id}`, "Delete permanently", cx => {
          this.deleting = null; this.act("delete", { id: comment.id, expected_body: comment.body }, cx);
        }, !this.hasDraft(), "secondary"))))
      .when(this.requeue === comment.id, el => el.child(v_flex().gap(4)
        .child(div().text_size(11).text_color(t.ansi3).child("Requeue only after checking the chat. This can duplicate feedback."))
        .child(cardButton(`confirm-requeue-${comment.id}`, "Confirm requeue", cx => {
          this.requeue = null; this.act("resolve", { id: comment.id, resolved: false }, cx);
        }, true, "secondary"))));
  }

  fileRow(file, count, t, draft = false) {
    const path = pathParts(file.path), stats = fileStats(file);
    const active = file.path === this.open;
    const code = file.draftOnly ? "·" : file.status.includes("D") ? "D" : file.status.includes("A") || file.status === "??" ? "+" : "M";
    const color = code === "D" ? t.ansi1 : code === "+" ? t.ansi2 : t.ansi3;
    return h_flex().id(`file-${file.path}`).h(42).flex_none().px(6).py(2).cursor_pointer().child(h_flex().size_full().px(8).gap(8).items_center().rounded(7)
      .bg(active ? t.selected : t.background).hover(s => s.bg(active ? t.selected : t.hover))
      .child(h_flex().size(23).rounded(5).bg(color + "18").text_color(color).text_size(11).font_semibold().items_center().justify_center().flex_none().child(code))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().truncate().text_size(12.5).font_semibold().child(path.name))
        .when(Boolean(path.folder), el => el.child(div().truncate().text_size(10.5).text_color(t.dim).child(path.folder))))
      .child(v_flex().gap(3).items_end().flex_none()
        .child(h_flex().gap(5)
          .when(stats.added > 0, el => el.child(div().text_size(10.5).text_color(t.ansi2).child(`+${stats.added}`)))
          .when(stats.removed > 0, el => el.child(div().text_size(10.5).text_color(t.ansi1).child(`−${stats.removed}`))))
        .when(draft || count > 0, el => el.child(h_flex().gap(6).items_center().text_size(10.5).text_color(t.accent)
          .when(draft, el => el.child(div().id(`draft-${file.path}`).flex_none().tooltip("Unfinished comment").child(svg(icon("square-pen")).size(11))))
          .when(count > 0, el => el.child(h_flex().id(`comments-${file.path}`).gap(3).items_center().flex_none()
            .tooltip(`${count} comment${count === 1 ? "" : "s"}`)
            .child(svg(icon("comment")).size(12)).child(String(count))))))));
  }

  codeRows(file, comments, t) {
    if (file.truncated && !file.rows.length && !this.data?.snapshot.view?.large_diff)
      return [this.button("load-large-diff", "Load large diff", cx => this.loadLargeDiff(cx), !this.busy)];
    const inline = comments.filter(c => c.path === file.path && !c.stale && c.position);
    const gaps = contextGaps(file.rows, this.contextLines);
    const expand = i => this.button(`inline-context-${i}`, gaps.get(i), cx => this.expandContext(Math.min(1000000, this.contextLines + 20), cx), !this.busy);
    const pageKey = JSON.stringify([this.data?.snapshot.revision, file.path]);
    if (this.codePageKey !== pageKey) { this.codePageKey = pageKey; this.codePage = 0; }
    const pageSize = 500, pages = Math.ceil(file.rows.length / pageSize), start = this.codePage * pageSize;
    const result = file.rows.slice(start, start + pageSize).flatMap((row, offset) => {
      const i = start + offset;
      const active = selected(row, this.selection);
      const selectable = !file.truncated && (row.old != null || row.new != null);
      const code = h_flex().id(`diff-${i}`).w_full().min_h(25).py(3).flex_none().gap(5).pr(8).items_start()
        .font_family(settings().font ?? "JetBrains Mono").text_size(12)
        .border_l(3).border_color(active ? t.accent : t.background)
        .when(row.kind === "hunk", el => el.bg(t.raised).text_color(t.dim))
        .when(row.kind === "add", el => el.bg(t.ansi2 + "16"))
        .when(row.kind === "delete", el => el.bg(t.ansi1 + "16"))
        .when(active, el => el.bg(t.selected))
        .when(selectable, el => el.cursor_pointer().hover(s => s.bg(t.hover))
          .on_click((event, cx) => this.selectLine(row, event, cx)))
        .when(selectable || row.kind === "hunk", el => el.on_mouse_down("right", (_event, cx) => {
          cx.stop_propagation();
          this.beginQuestion(row.kind === "hunk" ? { kind: "hunk", row: i }
            : { kind: "selection", selection: selectionPayload(selectionFor(null, row)) }, cx);
        }))
        .child(div().w(29).flex_none().text_right().text_color(active ? t.accent : t.dim).child(row.old == null ? "" : String(row.old)))
        .child(div().w(29).flex_none().text_right().text_color(active ? t.accent : t.dim).child(row.new == null ? "" : String(row.new)))
        .child(div().w(10).flex_none().text_color(row.kind === "add" ? t.ansi2 : row.kind === "delete" ? t.ansi1 : t.dim)
          .child(row.kind === "add" ? "+" : row.kind === "delete" ? "−" : ""))
        .child(this.codeText(row, null, t, this.syntaxCache?.tokens));
      return [...(gaps.has(i) ? [expand(i)] : []), code, ...inline.filter(c => inlineAt(c, row)).map(c => this.commentCard(c, t))];
    });
    if (start + pageSize >= file.rows.length && gaps.has(file.rows.length)) result.push(expand(file.rows.length));
    if (pages > 1) result.unshift(h_flex().gap(6).items_center()
      .child(this.button("code-previous", "Previous rows", cx => { this.codePage--; cx.notify(); }, this.codePage > 0))
      .child(div().child(`${this.codePage + 1} / ${pages}`))
      .child(this.button("code-next", "Next rows", cx => { this.codePage++; cx.notify(); }, this.codePage + 1 < pages)));
    return result;
  }

  render(cx) {
    this.syncSidebar();
    if (contextKey() !== this.context && (!this.busy || this.snapshotRequest)) this.refresh(cx);
    else if (this.checkoutStale && !this.busy && this.sidebarShown()) { this.checkoutStale = false; this.refreshAfterChange(cx); }
    this.consumeOpenRequest(cx);
    if (contextKey() === this.context && this.machineUnavailable(location().scope) && !this.snapshotError) {
      this.snapshotFailed(`Machine ${location().scope.machine} is unavailable`, location().scope);
    }
    const t = theme();
    const current = contextKey() === this.context;
    if (!current) return div().p(12).text_color(t.dim).child("Finishing the previous worktree's request…");
    if (this.snapshotError?.kind === "not-repository") return this.emptyCheckout(t);
    if (this.full) return renderFull(this, cx);
    const data = current ? this.data : null;
    const files = this.reviewFiles(data?.snapshot);
    const allComments = data?.comments ?? [];
    const comments = visibleComments(allComments, this.showResolved);
    const listedComments = unreadItems(comments, this.onlyUnread);
    const commentCounts = new Map();
    const draftPaths = this.draftPaths();
    for (const comment of comments) commentCounts.set(comment.path, (commentCounts.get(comment.path) ?? 0) + 1);
    const file = files.find(f => f.path === this.open);
    const fileComments = file ? comments.filter(c => c.path === this.open) : [];
    const other = fileComments.filter(c => c.stale || !c.position);
    const missing = comments.filter(c => !files.some(f => f.path === c.path));
    const pending = pendingComments(allComments);
    // A commit outdates only the Uncommitted comparison's comments.
    if (data && !this.snapshotError && this.mode === "uncommitted") this.shareUnsent(data.snapshot, pending.length, cx);
    const target = this.currentSession();
    const selection = this.selection;
    const summary = reviewSummary(comments);
    const hasDraft = this.hasDraft();
    const reviewDrafts = this.hasReviewDrafts();
    const sendBlocked = deliveryBlocker(target, reviewDrafts, this.reviewNote.uncertain);
    const source = file ? pathParts(file.path) : null;
    const stats = file ? fileStats(file) : null;
    const chat = target?.program?.name ?? (target?.app === "opencode" ? "OpenCode" : target?.app) ?? "Agent";
    const batchSize = pending.length + (this.reviewNote.editor.value().trim() ? 1 : 0);
    const sendLabel = batchSize ? `Review & send… · ${batchSize}` : "Review & send…";
    const branchLabel = `${data?.snapshot.scope.machine ? data.snapshot.scope.machine + " · " : ""}${data?.snapshot.branch ?? ""}`;
    return this.frame(v_flex().id("annotator-root"), t).track_focus(this.handle)
      .on_key_down((event, cx) => this.handleKey(event, cx))
      .child(this.header(t, "Review", h_flex().flex_1().min_w(0).gap(5).items_center()
        .child(div().min_w(0).flex_shrink(1).child(this.selectableText("review-branch-name", branchLabel).truncate().text_size(11).text_color(t.dim)))
        .when(Boolean(this.baseHint(t)), el => el.child(this.baseHint(t))), [
        iconButton("open-full-review", "external", t, (_e, cx) => this.openFull(cx), { enabled: Boolean(data), size: 14, tooltip: "Open in a full review tab" }),
        refreshButton("review-refresh", t, this.busy, (_e, cx) => this.refresh(cx, true))]))
      .child(v_flex().id("review-filters").flex_none().px(10).pt(10).pb(8).gap(8).border_b(1).border_color(t.border)
        .child(this.scopeSwitch("review-scope", t)))
      .child(h_flex().id("review-tabs").h(38).flex_none().px(10).gap(4).items_center().border_b(1).border_color(t.border)
        .child(tab("view-diff", "Code", null, this.view === "diff", cx => { this.view = "diff"; cx.notify(); }, t))
        .child(tab("view-comments", "Comments", summary.total, this.view === "comments", cx => { this.view = "comments"; cx.notify(); }, t))
        .child(div().flex_1())
        .when(summary.outdated > 0, el => el.child(this.badge(`${summary.outdated} outdated`, t.ansi3, t.ansi3 + "18")))
        .when(this.view === "comments", el => el.child(toggleChip("filter-unread", "Unread", this.onlyUnread, cx => { this.onlyUnread = !this.onlyUnread; cx.notify(); }, t, "Only unread comments")))
        .when(this.resolvedCount() > 0 || this.showResolved, el => el.child(this.resolvedFilter("filter-resolved"))))
      .when(Boolean(this.error), el => el.child(this.errorCard(t)))
      .when(this.view === "diff", el => el.child(paneHeader("review-files-header", "Files", data ? files.length : null, t, [
        iconButton("toggle-files", "panel-top", t, (_e, cx) => { this.filesOpen = !this.filesOpen; cx.notify(); },
          { size: 14, tooltip: this.filesOpen ? "Hide the file list" : "Show the file list" })])
        .when(!this.filesOpen || !files.length, el => el.border_b(1))))
      .child(v_resizable("annotator-sections").flex_1().min_h(0)
        .on_resize((sizes, cx) => { this.sizes = sizes; setShared("annotator.sections", sizes); cx.notify(); })
        .child(resizable_panel().size(this.sizes[0]).size_range(50).visible(this.view === "diff" && this.filesOpen && files.length > 0)
          .child(this.view === "diff" && this.filesOpen ? v_flex().id("review-files").relative().size_full().min_h(0).py(4)
            .child(v_virtual_list("review-files-list", files.length, 42,
              index => files[index].path,
              range => files.slice(range.start, range.end).map(f => this.fileRow(f, commentCounts.get(f.path) ?? 0, t, draftPaths.has(f.path))))
              .size_full().on_item_click((path, cx) => this.selectFile(path, cx)))
            .child(Scrollbar.vertical("review-files-list").absolute().inset_0()) : div()))
        .child(resizable_panel().size(this.sizes[1]).size_range(90).child(v_flex().size_full().min_h(0)
      .when(this.view === "diff", el => el
        .when(Boolean(file), el => el.child(v_flex().id("review-file-header").flex_none().pl(12).pr(6).py(6).gap(2).border_t(1).border_b(1).border_color(t.border)
          .child(h_flex().gap(6).items_center()
            .child(div().flex_1().min_w(0).truncate().font_semibold().text_size(12.5).child(source?.name))
            .when(stats?.added > 0, el => el.child(this.badge(`+${stats.added}`, t.ansi2)))
            .when(stats?.removed > 0, el => el.child(this.badge(`−${stats.removed}`, t.ansi1)))
            .child(this.fileMenu(file)))
          .when(Boolean(source?.folder), el => el.child(div().text_size(10.5).text_color(t.dim).truncate().child(source.folder)))
          .child(div().text_size(10.5).text_color(t.dim).child("Click a line to comment · Shift-click for a range · right-click to ask"))))
        .child(v_flex().id("review-diff").flex_1().min_h(0).overflow_y_scrollbar().children([
          ...(file?.note ? [div().m(8).p(8).rounded(7).bg(t.raised).text_size(11).text_color(t.muted).child(file.note)] : []),
          ...(file ? this.codeRows(file, comments, t) : [v_flex().p(18).gap(7)
            .child(div().font_semibold().child(this.busy ? "Loading changes…" : this.snapshotError?.title ?? (data ? "No changes to review" : "Select a Git checkout")))
            .child(div().text_size(12).text_color(t.muted).child(this.snapshotError ? "Changes could not be loaded. No files or saved comments were removed." : data ? "Saved feedback is kept in Comments, even when the code is committed." : "Open a project space to review its uncommitted changes."))]),
          ...other.map(c => this.commentCard(c, t)),
          ...missing.map(c => this.commentCard(c, t, true)),
        ])))
      .when(this.view === "comments", el => el.child(v_flex().id("review-comments").flex_1().min_h(0).overflow_y_scrollbar().py(4)
        .children(listedComments.map(c => this.commentCard(c, t, true)))
        .when(!listedComments.length, el => el.child(v_flex().p(18).gap(8)
          .child(div().font_semibold().child(allComments.length ? "No comments match these filters" : "Your review starts with a comment"))
          .child(div().text_size(12).text_color(t.muted).child(allComments.length ? "Turn on Sent/resolved or turn off Unread to see saved notes." : "Choose a file in Code, select a line, and write what should change. Save several comments, then send them together."))))))))
        .child(resizable_panel().size(this.sizes[2]).size_range(110).visible(!this.editDraft && !this.questionDraft && !this.reviewSendOpen).child(v_flex().size_full().min_h(0).overflow_y_scrollbar().child(v_flex().id("compose-box").mx(10).mt(8).mb(8).p(9).gap(6).rounded(8).bg(t.raised).border_1().border_color(selection ? t.accent : t.border)
        .child(h_flex().items_center().gap(6)
          .child(this.composeSwitch("", t, true))
          .child(div().flex_1())
          .when(Boolean(selection) || this.needsSelection, el => el.child(this.button("file-note", "Whole file", cx => this.fileNote(cx), Boolean(file)))))
        .child(this.composeTitleRow("", selection, file, t))
        .when(!selection && Boolean(file), el => el.child(div().text_size(10.5).text_color(t.dim).child(source.name)))
        .child(div().rounded(6).bg(t.background).border_1().border_color(t.border).p(6)
          .child(Textarea.new(this.editor).h(65).w_full().text_size(13)))
        .child(h_flex().gap(5).items_center()
          .when(hasDraft || Boolean(selection), el => el.child(this.button("cancel-note", "Cancel", cx => {
            this.cancelDraft(cx);
          })))
          .children(this.composeActions("", t, "save-note")))))))
      .when(Boolean(this.questionDraft), el => el.child(this.questionComposer()))
      .when(Boolean(this.exportText), el => el.child(v_flex().mx(10).mb(8).p(8).gap(4).rounded(8).bg(t.raised).border_1().border_color(t.border).flex_none()
        .child(div().text_size(11).text_color(t.muted).child("Review text · select and copy"))
        .child(Textarea.new(this.output).h(95).w_full()).child(this.button("close-export", "Close", cx => { this.exportText = null; cx.notify(); }))))
      .when(this.reviewSendOpen, el => el.child(this.reviewSendComposer()))
      .when(!this.reviewSendOpen, el => el.child(v_flex().id("review-send").flex_none().px(10).py(8).gap(6).border_t(1).border_color(t.border)
        .child(h_flex().gap(8).items_center()
          .child(v_flex().flex_1().min_w(0).gap(1)
            .child(div().id("review-session").font_semibold().text_size(12).truncate().child(target ? `To ${chat} · ${target.address}` : "No chat selected"))
            .child(div().text_size(10.5).text_color(t.dim).child(`${pending.length} comment${pending.length === 1 ? "" : "s"} ready`)))
          .when(Boolean(target), el => el.child(this.badge(idleLike(target) ? "Ready" : target.status === "blocked" ? "Needs you" : "Working", idleLike(target) ? t.ansi2 : t.ansi3)))
          .child(this.button("export-review", "Export…", cx => this.act("export", {}, cx), batchSize > 0)))
        .child(this.button("send-review", sendLabel, cx => this.beginReviewSend(cx), reviewTargetReady(target) && !reviewDrafts, "primary").w_full().h(28).tooltip(sendBlocked ?? "Add an optional general note, then send · ⌘Enter / Ctrl+Enter"))
        .when(Boolean(this.snapshotError || this.reviewNote.uncertain || (target && !reviewTargetReady(target))), el => el
          .child(div().text_size(10.5).text_color(t.ansi3).child(this.snapshotError ? "Refresh failed. Review actions paused." : deliveryBlocker(target, false, this.reviewNote.uncertain))))));
  }
}
