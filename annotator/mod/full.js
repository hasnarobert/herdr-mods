import { div, list, svg } from "gpui-kit";
import { v_flex, h_flex, h_resizable, resizable_panel, v_virtual_list, Scrollbar, Textarea } from "gpui-base";
import { icon, iconButton, iconTrigger, refreshButton, segmented, menuBox, menuHeading, tab, paneHeader } from "./ui.js";
import { theme, settings, setShared } from "herdr";
import { splitRows, splitSelectionRow, selected, pendingComments, unreadItems, visibleComments, fileStats, diffReaderEntries, commentStatus, commentLocation, deliveryBlocker, reviewTargetReady, contextGaps } from "./review.js";

function pageCards(self, id, items, render) {
  self.cardPages ??= new Map();
  const pages = Math.max(1, Math.ceil(items.length / 20));
  const page = Math.min(self.cardPages.get(id) ?? 0, pages - 1);
  return v_flex().gap(3)
    .children(items.slice(page * 20, (page + 1) * 20).map(render))
    .when(pages > 1, el => el.child(h_flex().p(8).gap(6).items_center()
      .child(self.button(`${id}-previous`, "Previous", cx => { self.cardPages.set(id, page - 1); cx.notify(); }, page > 0))
      .child(div().text_size(11).child(`${page + 1} / ${pages}`))
      .child(self.button(`${id}-next`, "Next", cx => { self.cardPages.set(id, page + 1); cx.notify(); }, page + 1 < pages))));
}

// Pure row builders: deferred native list renderers cannot register handlers.
function codeCell(row, side, selection, t, marks, self, highlights) {
  if (!row) return div().flex_1().min_w(0).min_h(26).pr(12).border_l(2).border_color(t.border).bg(t.raised);
  const active = selected(row, selection) && (!side || selection?.side === side);
  const color = row.kind === "add" ? t.ansi2 : row.kind === "delete" ? t.ansi1 : t.dim;
  const number = side ? row[side] : null;
  const count = marks.get(`${side ?? (row.new != null ? "new" : "old")}:${number ?? row.new ?? row.old}`) ?? 0;
  return h_flex().flex_1().min_w(0).min_h(26).py(3).pr(12).gap(9).items_start().overflow_hidden()
    .bg(active ? t.selected : row.kind === "add" ? t.ansi2 + "18" : row.kind === "delete" ? t.ansi1 + "18" : t.background)
    .border_l(2).border_color(active ? t.accent : t.border)
    .when(!side, el => el.child(div().w(44).flex_none().text_right().text_color(t.dim).child(row.old == null ? "" : String(row.old))))
    .child(div().w(44).flex_none().text_right().text_color(t.dim).child(side ? String(number ?? "") : String(row.new ?? "")))
    .child(div().w(10).flex_none().text_color(color).child(row.kind === "add" ? "+" : row.kind === "delete" ? "−" : ""))
    .child(self.codeText(row, side, t, highlights))
    .when(count > 0, el => el.child(div().text_color(t.accent).text_size(11).child(`● ${count}`)));
}

function diffRow(row, split, selection, t, font, marks, self, highlights) {
  if (row.kind === "hunk" || row.kind === "meta") {
    return div().w_full().min_h(29).px(14).py(5).bg(t.raised).text_color(t.muted)
      .font_family(font).text_size(11).child(row.text);
  }
  return h_flex().w_full().min_h(26).font_family(font).text_size(13).cursor_pointer()
    .when(split, el => el.child(codeCell(row.old, "old", selection, t, marks, self, highlights)).child(codeCell(row.new, "new", selection, t, marks, self, highlights)))
    .when(!split, el => el.child(codeCell(row, null, selection, t, marks, self, highlights)));
}

function inlineNote(comment, active, t, self) {
  const status = commentStatus(comment);
  return v_flex().id(`full-inline-${comment.id}`).mx(10).my(4).p(8).gap(4).rounded(7).bg(t.raised)
    .border_1().border_color(active ? t.accent : t.border).cursor_pointer()
    .child(h_flex().gap(8).items_center().text_size(11)
      .child(div().text_color(comment.read ? t.dim : t.accent).child(comment.read ? "Read" : "● Unread"))
      .child(div().flex_1().text_color(t.muted).child(commentLocation(comment)))
      .child(div().text_color(t[status.tone]).child(status.label)))
    .child(self.selectableText(`inline-body-${comment.id}`, comment.body).text_size(12));
}

export function renderFull(self, cx) {
  const t = theme(), font = settings().font ?? "JetBrains Mono";
  const data = self.data, snapshot = data?.snapshot, files = self.reviewFiles(snapshot), allComments = data?.comments ?? [];
  const comments = visibleComments(allComments, self.showResolved);
  const draftPaths = self.draftPaths();
  const file = files.find(f => f.path === self.open), fileIndex = files.indexOf(file);
  const fileComments = comments.filter(c => c.path === self.open);
  const counts = new Map(), marks = new Map();
  for (const c of comments) counts.set(c.path, (counts.get(c.path) ?? 0) + 1);
  for (const c of fileComments) if (!c.stale && c.position) {
    const key = `${c.position.side}:${c.position.end}`;
    marks.set(key, (marks.get(key) ?? 0) + 1);
  }
  const split = self.diffStyle === "split";
  const rows = file ? split ? splitRows(file.rows) : file.rows : [];
  const gaps = contextGaps(file?.rows ?? [], self.contextLines);
  const sourceIndices = new Map((file?.rows ?? []).map((row, index) => [row, index]));
  const entries = diffReaderEntries(rows, unreadItems(fileComments, self.onlyUnread), split).flatMap(entry => {
    const index = entry.row ? split ? entry.row.sourceIndex : sourceIndices.get(entry.row) : -1;
    return gaps.has(index) ? [{ key: `context-${index}`, gap: gaps.get(index) }, entry] : [entry];
  });
  if (file && gaps.has(file.rows.length)) entries.push({ key: "context-end", gap: gaps.get(file.rows.length) });
  const byKey = new Map(entries.map(entry => [entry.key, entry]));
  const activeComments = fileComments.filter(comment => comment.id === self.activeComment || self.activeCommentIds?.includes(comment.id));
  const highlights = self.syntaxCache?.key === JSON.stringify([snapshot?.revision, file?.path]) ? self.syntaxCache.tokens : null;
  const stats = file ? fileStats(file) : null;
  const hasDraft = self.hasDraft(), hasNoteDraft = Boolean(self.editor.value().trim()), selection = self.selection;
  const reviewDrafts = self.hasReviewDrafts();
  const pending = pendingComments(allComments), batch = pending.length + (self.reviewNote.editor.value().trim() ? 1 : 0);
  const target = self.currentSession(), unread = comments.filter(c => !c.read).length;
  const sendBlocked = deliveryBlocker(target, reviewDrafts, self.reviewNote.uncertain);
  const listId = `full-diff-${file?.path ?? "empty"}-${self.diffStyle}`;
  const diff = v_flex().id("full-diff-frame").relative().flex_1().min_h(0)
    .on_mouse_down("left", event => { self.diffPress = { event, path: file?.path, revision: snapshot?.revision }; self.diffRelease = null; })
    .on_mouse_down("right", event => { self.diffPress = { event, path: file?.path, revision: snapshot?.revision }; })
    .on_mouse_up("left", event => { self.diffRelease = event; })
    .child(list(listId, entries.length, index => entries[index].key, index => {
      const entry = entries[index];
      if (entry.gap) return div().w_full().min_h(30).px(14).py(6).bg(t.raised).text_color(t.accent).cursor_pointer().child(entry.gap);
      if (entry.row) return diffRow(entry.row, split, selection, t, font, marks, self, highlights);
      return entry.comments.length ? v_flex().children(entry.comments.map(comment => inlineNote(comment, comment.id === self.activeComment, t, self))) : div().h(0);
    })
      .size_full().on_item_click((key, cx) => {
        if (!file || self.open !== file.path || self.data?.snapshot.revision !== snapshot.revision) return;
        const down = self.diffPress?.event.local_position, up = self.diffRelease?.local_position;
        if (down && up && Math.hypot(up.x - down.x, up.y - down.y) > 3) return;
        const entry = byKey.get(key);
        if (!entry) return;
        if (entry.gap) { self.expandContext(Math.min(1000000, self.contextLines + 20), cx); return; }
        if (entry.comments) {
          if (!entry.comments.length) return;
          if (hasDraft) { self.notice = "Save or cancel your draft before opening a comment."; cx.notify(); return; }
          const comment = entry.comments[0];
          self.activeCommentIds = entry.comments.map(comment => comment.id);
          // Keep readonly text mounted for word/drag selection. Editing is an
          // explicit action, not a side effect of trying to copy a comment.
          self.activeComment = comment.id; self.composerOpen = false; self.selection = null; cx.notify();
          return;
        }
        if (file.truncated) return;
        const item = entry.row;
        const captured = self.diffPress;
        const press = captured?.path === file.path && captured?.revision === snapshot.revision ? captured.event : null;
        let row = item;
        if (split) {
          if (!press?.bounds || !press?.local_position) return;
          row = splitSelectionRow(item, press.local_position.x < press.bounds.width / 2 ? "old" : "new");
        }
        if (row && (row.old != null || row.new != null)) self.selectLine(row, press, cx);
        self.diffPress = null;
      }).on_item_secondary_click((key, event, cx) => {
        if (!file || self.open !== file.path || self.data?.snapshot.revision !== snapshot.revision) return;
        const entry = byKey.get(key);
        if (!entry?.row || file.truncated) return;
        const item = entry.row;
        if (item.kind === "hunk") { self.beginQuestion({ kind: "hunk", row: split ? item.sourceIndex : file.rows.indexOf(item) }, cx); return; }
        const press = event?.bounds && event?.local_position ? event
          : self.diffPress?.path === file.path && self.diffPress?.revision === snapshot.revision ? self.diffPress.event : null;
        const row = split ? press?.bounds && press?.local_position
          ? splitSelectionRow(item, press.local_position.x < press.bounds.width / 2 ? "old" : "new") : null : item;
        if (row?.old != null || row?.new != null) {
          const side = row.new != null ? "new" : "old", line = row[side];
          self.beginQuestion({ kind: "selection", selection: { side, start: line, end: line } }, cx);
        }
        self.diffPress = null;
      }))
    .child(Scrollbar.vertical(listId).absolute().inset_0());

  const toggleFiles = cx => { self.filesOpen = !self.filesOpen; self.rememberFull({ filesOpen: self.filesOpen }); cx.notify(); };
  const toggleComments = cx => {
    self.commentsOpen = !self.commentsOpen; self.rememberFull({ commentsOpen: self.commentsOpen }); setShared("annotator.fullComments", self.commentsOpen); cx.notify();
  };
  const setStyle = (style, cx) => { self.diffStyle = style; self.rememberFull({ diffStyle: style }); setShared("annotator.diffStyle", style); cx.notify(); };

  const main = v_flex().size_full().min_w(0).min_h(0)
    .child(h_flex().id("full-view-toolbar").h(34).flex_none().px(6).gap(4).items_center().border_b(1).border_color(t.border)
      .when(!self.filesOpen, el => el.child(iconButton("full-show-files", "panel-left", t, (_e, cx) => toggleFiles(cx), { size: 14, tooltip: "Show the file list" })))
      .child(tab("full-code", "Code", null, self.view === "diff", cx => { self.view = "diff"; cx.notify(); }, t))
      .child(tab("full-comments", "Comments", comments.length, self.view === "comments", cx => { self.view = "comments"; cx.notify(); }, t))
      .child(div().flex_1())
      .when(self.view === "diff", el => el.child(segmented("full-diff-style", [
        { value: "unified", label: "Unified", id: "full-unified" }, { value: "split", label: "Split", id: "full-split" }],
        self.diffStyle, setStyle, t, 24).w(132)))
      .when(!self.commentsOpen, el => el.child(iconButton("full-show-comments", "panel-right", t, (_e, cx) => toggleComments(cx), { size: 14, tooltip: "Show the comments pane" }))))
    .when(self.view === "diff", el => el
      .child(h_flex().id("full-file-toolbar").h(34).flex_none().pl(12).pr(6).gap(4).items_center().border_b(1).border_color(t.border)
        .child(self.selectableText("full-file-path", file?.path ?? self.snapshotError?.title ?? (snapshot ? "No changes to review" : "Loading checkout…")).flex_1().min_w(0).truncate().font_semibold())
        .when(Boolean(stats?.added), el => el.child(self.badge(`+${stats.added}`, t.ansi2)))
        .when(Boolean(stats?.removed), el => el.child(self.badge(`−${stats.removed}`, t.ansi1)))
        .child(iconButton("full-prev-file", "chevron-left", t, (_e, cx) => self.selectFile(files[fileIndex - 1].path, cx), { enabled: fileIndex > 0 && !self.busy, size: 14, tooltip: "Previous file" }))
        .child(iconButton("full-next-file", "chevron-right", t, (_e, cx) => self.selectFile(files[fileIndex + 1].path, cx), { enabled: fileIndex >= 0 && fileIndex + 1 < files.length && !self.busy, size: 14, tooltip: "Next file" }))
        .child(self.fileMenu(file)))
      .when(Boolean(file?.note), el => el.child(div().px(12).py(8).text_size(12).text_color(t.ansi3).child(file.note)))
      .when(Boolean(file?.truncated && !file.rows.length && !snapshot.view?.large_diff), el => el.child(h_flex().px(12).pb(8).child(self.button("full-load-large-diff", "Load large diff", cx => self.loadLargeDiff(cx), !self.busy, "secondary"))))
      .when(split && Boolean(file), el => el.child(h_flex().h(20).flex_none().bg(t.raised).text_size(10.5).text_color(t.muted)
        .child(div().flex_1().px(14).child("Before"))
        .child(div().flex_1().px(14).child("After"))))
      .child(diff))
    .when(self.view === "comments", el => el.child(v_flex().flex_1().min_h(0).overflow_y_scrollbar().py(4)
      .child(pageCards(self, "full-local", unreadItems(comments, self.onlyUnread), c => self.commentCard(c, t, true)))))
    .when(self.view === "diff" && !self.commentsOpen && activeComments.length > 0, el => el.child(v_flex().id("full-comment-actions").max_h(230).flex_none().overflow_y_scrollbar().border_t(1).border_color(t.border)
      .child(h_flex().px(10).pt(6).child(self.button("full-close-comment", "Close comments", cx => { self.activeComment = null; self.activeCommentIds = null; cx.notify(); })))
      .children(activeComments.map(comment => self.commentCard(comment, t)))))
    .when(!self.reviewSendOpen && !self.commentsOpen && !self.editDraft && !self.questionDraft && Boolean(selection || hasNoteDraft || self.composerOpen), el => el.child(v_flex().id("full-composer").flex_none().p(12).gap(6).border_t(1).border_color(t.border)
      .child(h_flex().gap(8).items_center()
        .child(self.composeSwitch("full-", t))
        .child(div().flex_1().min_w(0).child(self.composeTitleRow("full-", selection, file, t, 12)))
        .child(self.button("full-file-note", "Whole file", cx => self.fileNote(cx), Boolean(file)))
        .child(self.button("full-cancel", "Cancel", cx => self.cancelDraft(cx))))
      .child(div().rounded(6).bg(t.raised).border_1().border_color(t.border).p(6).child(Textarea.new(self.editor).h(70).w_full().text_size(13)))
      .child(h_flex().gap(6).justify_end().items_center()
        .children(self.composeActions("full-", t, "full-save")))));

  // The comments pane: this file's comments and the composer, hidden with its own button.
  const inspector = () => v_flex().size_full().min_h(0).border_l(1).border_color(t.border)
    .child(paneHeader("full-comments-header", "Comments", fileComments.length, t, [
      iconButton("full-toggle-comments", "panel-right", t, (_e, cx) => toggleComments(cx), { size: 14, tooltip: "Hide the comments pane" })]))
    .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar().py(4)
      .child(pageCards(self, `inspector-${self.open}`, unreadItems(fileComments, self.onlyUnread), c => self.commentCard(c, t)))
      .when(!fileComments.length, el => el.child(div().p(14).text_size(12).text_color(t.dim).child("Select source lines to leave a comment. Saved comments appear here."))))
    .when(!self.reviewSendOpen, el => el.child(v_flex().id("full-compose-box").p(12).gap(8).flex_none().border_t(1).border_color(t.border)
      .child(self.composeSwitch("full-", t))
      .child(self.composeTitleRow("full-", selection, file, t, 12))
      .child(self.selectableText("full-inspector-path", file?.path ?? "Select a file").truncate().text_size(11).text_color(t.dim))
      .child(div().rounded(6).bg(t.raised).border_1().border_color(t.border).p(6).child(Textarea.new(self.editor).h(100).w_full().text_size(13)))
      .child(h_flex().gap(5)
        .child(self.button("full-file-note", "Whole file", cx => self.fileNote(cx), Boolean(file)))
        .child(self.button("full-cancel", "Cancel", cx => self.cancelDraft(cx), hasDraft || Boolean(selection))))
      .child(h_flex().gap(6).items_center().children(self.composeActions("full-", t, "full-save")))));

  // Review-wide view options, in a menu rather than a row that pushes the review down.
  const options = self.popover("full-review-options", "options", "top_right",
    iconTrigger("full-review-options-face", "sliders", t, self.menu === "options", "View options"),
    () => menuBox("full-options-menu", t, 240)
      .child(menuHeading("Comments", t))
      .child(self.menuItem("full-unread", `Unread only · ${unread} unread`, cx => { self.onlyUnread = !self.onlyUnread; self.rememberFull({ onlyUnread: self.onlyUnread }); cx.notify(); }, true, { on: self.onlyUnread, keepOpen: true }))
      .child(self.menuItem("full-resolved", `Show sent and resolved · ${self.resolvedCount()}`, cx => self.toggleResolved(cx), self.resolvedCount() > 0 || self.showResolved, { on: self.showResolved, keepOpen: true }))
      .child(menuHeading("Code", t))
      .child(self.menuItem("full-syntax", "Syntax colours", cx => { self.syntax = !self.syntax; self.rememberFull({ syntax: self.syntax }); self.prepareSyntax(self.data?.snapshot); cx.notify(); }, true, { on: self.syntax, keepOpen: true })));

  return self.frame(v_flex().id("annotator-full"), t).track_focus(self.handle)
    .on_key_down((event, cx) => self.handleKey(event, cx))
    .child(h_flex().id("full-review-header").h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      // One line: the branch, and what it is compared with. "Review" and the folder are in the
      // pane's own header above; the file count is in the Files pane.
      .child(h_flex().flex_1().min_w(0).gap(7).items_center()
        .child(svg(icon("git-branch")).size(14).flex_none().text_color(t.dim))
        .when(Boolean(snapshot?.scope.machine), el => el.child(div().flex_none().text_size(12).text_color(t.dim).child(`${snapshot.scope.machine} ·`)))
        .child(div().min_w(0).flex_shrink(1).child(self.selectableText("full-branch-name", snapshot?.branch ?? (snapshot ? "detached HEAD" : "Loading checkout…")).truncate().font_semibold().text_size(12.5)))
        .when(Boolean(self.baseHint(t)), el => el.child(self.baseHint(t)))
        .when(Boolean(self.snapshotError && snapshot), el => el.child(self.badge("cached", t.ansi3, t.ansi3 + "18"))))
      .child(self.scopeSwitch("full-scope", t).w(360))
      .child(options)
      .child(refreshButton("full-refresh", t, self.busy, (_e, cx) => self.refresh(cx, true))))
    .when(Boolean(self.error), el => el.child(self.errorCard(t)))
    .child(h_resizable(self.commentsOpen ? "annotator-reader-with-comments" : "annotator-reader").flex_1().min_h(0)
      .on_resize((sizes, cx) => { self.fullWidths = sizes.slice(0, 2); self.commentWidth = sizes[2] ?? self.commentWidth; setShared("annotator.fullWidths", sizes); cx.notify(); })
      .child(resizable_panel().size(self.fullWidths[0]).size_range(160, 500).visible(self.filesOpen)
        .child(v_flex().size_full().min_h(0).border_r(1).border_color(t.border)
          .child(paneHeader("full-files-header", "Files", snapshot ? files.length : null, t, [
            iconButton("full-toggle-files", "panel-left", t, (_e, cx) => toggleFiles(cx), { size: 14, tooltip: "Hide the file list" })]))
          .child(v_flex().relative().flex_1().min_h(0).py(4)
            .child(v_virtual_list("full-files", files.length, 42, index => files[index].path,
              range => files.slice(range.start, range.end).map(f => self.fileRow(f, counts.get(f.path) ?? 0, t, draftPaths.has(f.path))))
              .size_full().on_item_click((path, cx) => self.selectFile(path, cx)))
            .child(Scrollbar.vertical("full-files").absolute().inset_0()))))
      .child(resizable_panel().size(self.fullWidths[1]).size_range(300).child(main))
      .when(self.commentsOpen, el => el.child(resizable_panel().size(self.commentWidth).size_range(280, 600).child(inspector()))))
    .when(Boolean(self.questionDraft), el => el.child(self.questionComposer()))
    .when(Boolean(self.exportText), el => el.child(v_flex().p(12).gap(5).border_t(1).border_color(t.border)
      .child(Textarea.new(self.output).h(110).w_full())
      .child(self.button("full-close-export", "Close export", cx => { self.exportText = null; cx.notify(); }))))
    .when(self.reviewSendOpen, el => el.child(self.reviewSendComposer()))
    .when(!self.reviewSendOpen, el => el.child(h_flex().id("full-review-footer").h(40).flex_none().px(14).gap(8).items_center().border_t(1).border_color(t.border)
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().id("full-recipient").truncate().text_size(11.5).child(target ? `${pending.length} comment${pending.length === 1 ? "" : "s"} → ${target.address} · ${target.status}` : "Source chat unavailable · sending disabled"))
        .when(Boolean(self.snapshotError || self.reviewNote.uncertain || (target && !reviewTargetReady(target))), el => el
          .child(div().text_size(11).text_color(t.ansi3).child(self.snapshotError ? "Refresh failed. Review actions paused." : deliveryBlocker(target, false, self.reviewNote.uncertain)))))
      .child(self.button("full-export", "Export…", cx => self.act("export", {}, cx), batch > 0))
      .child(self.button("full-send", `Review & send…${batch ? ` · ${batch}` : ""}`, cx => self.beginReviewSend(cx), reviewTargetReady(target) && !reviewDrafts, "primary").tooltip(sendBlocked ?? "Add an optional general note, then send · ⌘Enter / Ctrl+Enter"))));
}
