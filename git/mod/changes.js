// The panel's top half, VS Code's Source Control: the commit box and the
// Staged Changes / Changes groups, plus the header's sync button and its menu.
// The data (groups, upstream counts, operation, stashes) is read by the Graph
// that owns this. There is no diff view: the Review panel shows diffs.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { exec, notify, openOverlay, readTextFile, shared } from "herdr";
import { READ, menuHeight, hasConflictMarkers, upstreamParts } from "./git.js";
import { commitValues, parseAheadBehind } from "./scm.js";
import { perform, openDialog } from "./act.js";
import { icon } from "./menu.js";
import * as K from "./kit.js";
import { MAX_ROWS, discardOf, fileMenu } from "./cursor.js";

const STASHES = 10;
const STATUS_WORD = { M: "modified", A: "added", D: "deleted", U: "untracked", R: "renamed", "!": "conflicted" };
export const statusColor = (t, s) => ({ A: t.ansi2, U: t.ansi2, D: t.ansi1, "!": t.ansi1 })[s] ?? t.ansi3;
const item = (label, glyph, action) => ({ label, icon: glyph, action });
const STOPPED_WORD = { rebase: "Rebasing…", merge: "Merging…", "cherry-pick": "Cherry-picking…", revert: "Reverting…" };

export class Changes {
  constructor(graph) { this.g = graph; }

  init(cx) {
    this.message = ""; this.typing = false; this.hover = null; this.collapsed = { staged: false, changes: false };
    this.input = InputState.new({ placeholder: "Message (Ctrl+Enter)" });
    this.input.on("change", (_e, cx) => { this.message = this.input.value(); cx.notify(); });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
  }

  // The commit message belongs to the repository it was typed in: showing
  // another repository clears it (a folder that isn't one leaves it alone).
  follow(root, on) {
    const key = root && `${on ?? ""}\0${root}`;
    if (!key || key === this.repo) return;
    this.repo = key; this.message = ""; this.input.set_value("");
  }

  // The files in the order they're drawn: what ↑/↓ steps through while a diff is open.
  order() {
    const { staged, changes, conflicts } = this.g.groups;
    return [...staged.map((file) => ({ file, group: "staged" })), ...[...conflicts, ...changes].map((file) => ({ file, group: "changes" }))];
  }

  // A conflicted file's +: asks first, saying whether it still holds conflict markers.
  markResolved(file, cx) {
    const ctx = this.g.ctx;
    if (!ctx) return;
    cx.spawn(async () => {
      const text = await readTextFile(`${ctx.root}/${file.path}`, { on: ctx.on }).catch(() => null);
      openDialog({ type: "markResolved", path: file.path, markers: text === null ? undefined : hasConflictMarkers(text) }, ctx);
    });
  }

  // Asks first when the action has a dialog, else runs it; every copy refreshes after.
  act(action, cx) {
    const ctx = this.g.ctx;
    if (!ctx || openDialog(action, ctx)) return;
    cx.spawn(async (cx) => { await perform(action, {}, ctx); cx.notify(); });
  }

  commit(cx) {
    const g = this.g, values = commitValues(g.groups, this.message);
    if (!values || this.committing || !g.ctx) return;
    this.committing = true;
    const ctx = g.ctx;
    cx.spawn(async (cx) => {
      // Through the commit action, so staging everything keeps its unmerged-files guard.
      const result = await perform({ type: "commit" }, values, ctx);
      this.committing = false;
      if (result.ok) { this.input.set_value(""); this.message = ""; }
      cx.notify();
    });
    cx.notify();
  }

  // Where Push and Force push go: the current branch's upstream, as { remote, branch }, or null.
  forceTarget() {
    const g = this.g;
    return g.current ? upstreamParts(g.upstream, g.remoteNames) : null;
  }

  // Runs a transfer at once, its button spinning meanwhile (key: which button).
  transfer(key, action, cx) {
    const ctx = this.g.ctx;
    if (!ctx || this.busy) return;
    this.busy = key;
    cx.spawn(async (cx) => { await perform(action, {}, ctx); this.busy = null; cx.notify(); });
    cx.notify();
  }

  fetch(cx) { this.transfer("fetch", { type: "fetch" }, cx); }

  // Pull fast-forwards. A branch that has diverged (known now, or found by the pull's own fetch)
  // asks how to combine them: rebase, merge, or overwrite the upstream (Force push).
  pull(cx) {
    const g = this.g, ctx = g.ctx;
    if (!ctx || !g.upstream || !ctx.current || this.busy) return;
    const diverged = { type: "pullRebase", upstream: g.upstream, force: this.forceTarget() };
    if (g.ahead > 0 && g.behind > 0) return this.act(diverged, cx);
    this.busy = "pull";
    cx.spawn(async (cx) => {
      const result = await perform({ type: "pull", upstream: g.upstream }, {}, ctx, { toast: false });
      if (!result.ok && !result.stale && !result.conflict) {
        const r = await exec("git", [...READ, "rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd: ctx.root, on: ctx.on }).catch(() => null);
        const { ahead, behind } = parseAheadBehind(r?.code === 0 ? r.stdout : "");
        if (ahead > 0 && behind > 0) openDialog(diverged, { ...ctx, ahead, behind });
        else notify({ title: "Couldn't pull", body: result.message, level: "error" });
      } else if (!result.ok) notify({ title: "Couldn't pull", body: result.message, level: "error" });
      this.busy = null;
      cx.notify();
    });
    cx.notify();
  }

  // Push sends the branch to its upstream; a branch without one is published (push -u).
  push(cx) {
    const g = this.g, ctx = g.ctx, to = this.forceTarget();
    if (!ctx?.current || !ctx.head || !ctx.remotes.length) return;
    if (!g.upstream) return this.act({ type: "publish", name: ctx.current }, cx);
    if (to) this.transfer("push", { type: "pushUpstream", ...to }, cx);
  }

  forcePush(cx) {
    const to = this.forceTarget();
    if (to) this.act({ type: "forcePush", ...to }, cx);
  }

  // The commit button's ⌄: amend, the two stashes, then each stash's Apply / Pop / Drop.
  commitMenuItems() {
    const g = this.g, dirty = this.order().length > 0;
    const sections = [
      [g.head && item("Amend last commit…", "commit", { type: "amend", staged: g.groups.staged.length > 0 })],
      [dirty && item("Stash all changes…", "stash", { type: "stash" }),
        g.groups.staged.length > 0 && item("Stash staged changes…", "stash", { type: "stashStaged" })],
      g.stashes.slice(0, STASHES).flatMap((s) => {
        const what = `${s.ref}${s.message ? `: ${s.message}` : ""}`, a = { ref: s.ref, hash: s.hash, message: s.message };
        return [item(`Apply ${what}`, "stash", { type: "stashApply", ...a }), item(`Pop ${what}`, "check", { type: "stashPop", ...a }),
          item(`Drop ${what}`, "trash", { type: "stashDrop", ...a })];
      }),
    ].map((s) => s.filter(Boolean)).filter((s) => s.length);
    return sections.flatMap((s, i) => (i ? [{ separator: true }, ...s] : s));
  }

  // at: where the keyboard opens it (m), else at the pointer.
  openCommitMenu(at = "pointer") {
    const ctx = this.g.ctx, items = ctx && this.commitMenuItems();
    if (items?.length) openOverlay({ mod: "git", kind: "popup", at, width: 280, height: menuHeight(items), props: { role: "menu", items, ctx } });
  }

  // A file's right-click: its own actions, Open in Review, Copy path.
  openFileMenu(file, group) {
    const ctx = this.g.ctx, items = fileMenu(file, group);
    if (ctx) openOverlay({ mod: "git", kind: "popup", at: "pointer", width: 220, height: menuHeight(items), props: { role: "menu", items, ctx } });
  }

  // A short text control (Continue, Abort): h 26, rounded 6, 11px, hover fill.
  textButton(id, text, tip, color, t, action) {
    return h_flex().id(id).h(26).px(6).flex_none().items_center().rounded(6).text_size(K.SIZE.meta).font_medium().cursor_pointer()
      .text_color(color).hover((s) => s.bg(t.hover)).tooltip(tip).accessibility_label(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((e, cx) => { cx.stop_propagation(); action(e, cx); })
      .child(text);
  }

  // Under the header: Fetch, Pull, Push and Force push, always there (no "sync"), or while a merge,
  // rebase, cherry-pick or revert is stopped, its banner with Continue / Skip / Abort.
  transferRow(t) {
    return this.g.operation ? this.banner(t) : this.remoteRow(t);
  }

  banner(t) {
    const g = this.g, op = g.operation;
    return h_flex().id("git-operation").h(36).flex_none().pl(14).pr(8).gap(4).items_center().border_b(1).border_color(t.border).bg(t.blocked + "14")
      .child(div().flex_1().min_w(0).truncate().text_size(K.SIZE.meta).font_medium().text_color(t.blocked).child(STOPPED_WORD[op] ?? "Stopped…"))
      // Continue only once every conflicted file is marked resolved.
      .when(g.groups.conflicts.length === 0, (e) => e
        .child(this.textButton("git-continue", "Continue", `Continue the ${op}`, t.accent, t, (_e, cx) => this.act({ type: "continueOperation", op }, cx))))
      // A merge stops once; the others can leave out the commit they stopped at.
      .when(op !== "merge", (e) => e
        .child(this.textButton("git-skip", "Skip", `Skip the commit the ${op} stopped at`, t.muted, t, (_e, cx) => this.act({ type: "skipOperation", op }, cx))))
      .child(this.textButton("git-abort", "Abort", `Abort the ${op}`, t.blocked, t, (_e, cx) => this.act({ type: "abortOperation", op }, cx)));
  }

  remoteRow(t) {
    const g = this.g, ctx = g.ctx, remote = ctx.remotes.length > 0, onBranch = Boolean(g.current && g.head), to = this.forceTarget();
    const where = g.upstream ?? "its upstream";
    // A 26px text button: icon, label, then a count in its color. Disabled: the hairline colour, no hover.
    const button = (id, glyph, label, { count = 0, color, tip, enabled, danger = false, onClick }) => {
      const busy = this.busy === id.slice(4);
      return h_flex().id(id).h(26).px(8).gap(5).flex_none().items_center().rounded(6).text_size(K.SIZE.meta).font_medium()
        .text_color(enabled ? t.muted : t.border)
        .when(enabled, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover).text_color(danger ? t.blocked : t.foreground)).on_click((_e, cx) => onClick(cx)))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .tooltip(tip).accessibility_label(tip)
        .child(busy ? K.spinner(t.muted, 12) : svg(icon(glyph)).size(13).flex_none())
        .child(label)
        .when(count > 0, (e) => e.child(div().text_color(color).child(String(count))));
    };
    return h_flex().id("git-remote-row").h(36).flex_none().px(8).gap(2).items_center().border_b(1).border_color(t.border)
      .child(button("git-fetch", "fetch-cloud", "Fetch", { enabled: remote && !this.busy, onClick: (cx) => this.fetch(cx),
        tip: remote ? "Fetch: update every remote's branches, change nothing here" : "No remote to fetch from" }))
      .child(button("git-pull", "pull", "Pull", { count: g.behind, color: t.ansi1, enabled: Boolean(onBranch && g.upstream) && !this.busy, onClick: (cx) => this.pull(cx),
        tip: !onBranch ? "Not on a branch" : !g.upstream ? "No upstream to pull from" : g.ahead && g.behind ? `Diverged from ${where}: pull with rebase or merge` : `Pull: fast-forward ${g.current} to ${where}` }))
      .child(button("git-push", "push", g.upstream || !onBranch ? "Push" : "Publish", { count: g.ahead, color: t.ansi2, enabled: onBranch && remote && !this.busy, onClick: (cx) => this.push(cx),
        tip: !onBranch ? "Not on a branch" : !remote ? "No remote to push to" : g.upstream ? `Push ${g.current} to ${where}` : `Publish: push ${g.current} and set its upstream` }))
      .child(div().flex_1())
      .child(button("git-force-push", "force-push", "Force push", { danger: true, enabled: Boolean(to) && !this.busy, onClick: (cx) => this.forcePush(cx),
        tip: to ? `Force push to ${where}: overwrite it with ${g.current}. Git refuses if someone else pushed there since you last pulled.` : "No upstream to force push to" }));
  }

  // A row's hover action: a Crew icon button, 22px, that keeps the click from opening the row.
  rowButton(id, glyph, tip, t, action) {
    return K.iconButton(t, id, icon(glyph), (e, cx) => { cx.stop_propagation(); action(e, cx); }, { tip, size: 13 }).size(22);
  }

  // The message field (Crew's field: h 32, rounded 8, accent while typing) and the commit button.
  // How many of Review's comments are unsent for this checkout as it is now (Review shares the count
  // with the HEAD it counted at; after a commit HEAD moves, and the warning waits for Review's recount).
  unsentComments() {
    const g = this.g, entry = g.root ? shared("annotator.unsent")?.[`${g.on ?? ""}|${g.root}`] : null;
    return entry && entry.head === g.head ? entry.count : 0;
  }

  commitBox(t) {
    const values = commitValues(this.g.groups, this.message), ready = Boolean(values) && !this.committing, unsent = this.unsentComments();
    const more = this.commitMenuItems().length > 0;
    return v_flex().flex_none()
      .when(unsent > 0, (e) => e.child(div().id("git-commit-warning").px(10).pt(8).text_size(10.5).text_color(t.ansi3)
        .child(`${unsent} unsent Review comment${unsent === 1 ? "" : "s"} will be marked outdated once this is committed.`)))
      .child(this.commitRow(t, values, ready, more));
  }

  commitRow(t, values, ready, more) {
    return h_flex().flex_none().px(8).pt(8).pb(4).gap(8).items_center()
      .child(div().id("git-commit-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8).border_1()
        .border_color(this.typing ? t.accent : t.input).bg(t.background).cursor_text()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        // Ctrl+Enter: ⌘ is Super on Linux, and Super+Enter belongs to the desktop (Omarchy: a terminal).
        .on_key_down((e, cx) => { if (["ctrl-enter", "ctrl-return"].includes(e.keystroke)) { this.commit(cx); cx.stop_propagation(); } })
        .child(Input.new(this.input).h_full().w_full().text_size(K.SIZE.body).text_color(t.foreground)))
      // Ready: the solid primary. Not ready: an outline in the field's hairline, not a faded slab (a 45% solid
      // reads as a dead grey block on a see-through window). Rounded 8, h 32: the field's twin.
      .child(h_flex().id("git-commit").h(32).px(12).flex_none().items_center().justify_center().rounded(8).border_1()
        .text_size(K.SIZE.body).font_medium()
        .when(ready, (e) => e.bg(t.solid).border_color(t.solid).text_color(t.solid_foreground).cursor_pointer()
          .hover((s) => s.opacity(0.88)).on_click((_e, cx) => this.commit(cx)))
        .when(!ready, (e) => e.border_color(t.border).text_color(this.committing ? t.muted : t.dim))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .tooltip(values?.all ? "Stage everything and commit (Ctrl+Enter)" : values ? "Commit the staged changes (Ctrl+Enter)" : this.message.trim() ? "Nothing to commit" : "Write a message to commit")
        .child(this.committing ? "Committing…" : values?.all ? "Commit all" : "Commit"))
      .when(more, (e) => e.child(K.iconButton(t, "git-commit-menu", "chevron-down", () => this.openCommitMenu(), { tip: "Amend the last commit, stash what's staged", size: 12 }).w(20).ml(-4)));
  }

  // A group's header, as Crew's section: 11px muted words, count and chevron on the right; on hover its "all" buttons.
  // cursor: the keyboard's place (accent border, selected fill; px 7 + 1px border keeps the text where it was).
  groupHeader(key, title, files, t, cursor = false) {
    const hovered = this.hover === `h-${key}`, collapsed = this.collapsed[key];
    const changes = files.filter((f) => f.status !== "!");
    return h_flex().id(`git-group-${key}`).h(28).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer()
      .text_size(K.SIZE.meta).text_color(hovered || cursor ? t.foreground : t.muted)
      .when(cursor, (e) => e.px(7).border_1().border_color(t.accent).bg(t.selected))
      .accessibility_label(`${collapsed ? "Show" : "Hide"} ${title.toLowerCase()}`)
      .on_hover((h, cx) => this.hovered(`h-${key}`, h, cx))
      .on_click((_e, cx) => { this.collapsed[key] = !collapsed; cx.notify(); })
      // The group's kind, in the 16px gutter the rows' status letters use: staged ✓, changes a diff.
      .child(div().w(16).flex_none().flex().justify_center().child(svg(icon(key === "staged" ? "check" : "diff")).size(12)))
      .child(div().flex_1().min_w(0).truncate().child(title))
      .when(hovered && key === "staged", (e) => e.child(this.rowButton("git-unstage-all", "minus", "Unstage all", t,
        (_e, cx) => this.act({ type: "unstage", paths: files.map((f) => f.path) }, cx))))
      .when(hovered && key === "changes" && changes.length > 0, (e) => e
        .child(this.rowButton("git-discard-all", "discard", "Discard all changes", t, (_e, cx) => this.act(discardOf(changes), cx)))
        .child(this.rowButton("git-stage-all", "plus", "Stage all changes", t, (_e, cx) => this.act({ type: "stage", paths: changes.map((f) => f.path) }, cx))))
      .child(div().flex_none().text_color(t.dim).child(String(files.length)))
      .child(svg(K.ICON(collapsed ? "chevron-right" : "chevron-down")).size(12).flex_none().text_color(t.dim));
  }

  hovered(key, on, cx) {
    if (on) this.hover = key; else if (this.hover === key) this.hover = null; else return;
    cx.notify();
  }

  // A Crew row: the status letter in the 16px gutter, the name (12 medium: a long list in semibold reads as a wall), its folder (11 dim), hover actions.
  fileRow(file, group, i, t, cursor = false) {
    const g = this.g, key = `${group}-${i}`, hovered = this.hover === key, selected = false;
    // An untracked folder git won't list into (a nested repository) comes as "dir/": its name keeps the slash.
    const dir = file.path.endsWith("/"), path = dir ? file.path.slice(0, -1) : file.path;
    const slash = path.lastIndexOf("/"), name = path.slice(slash + 1) + (dir ? "/" : ""), folder = slash >= 0 ? path.slice(0, slash) : "";
    return h_flex().id(`git-file-${key}`).h(28).flex_none().px(8).gap(8).items_center().rounded(8).cursor_pointer()
      .when(selected || cursor, (e) => e.bg(t.selected)).hover((s) => s.bg(selected || cursor ? t.selected : t.hover))
      .when(cursor, (e) => e.px(7).border_1().border_color(t.accent))
      .accessibility_label(`${file.path} (${STATUS_WORD[file.status] ?? file.status})`)
      .on_hover((h, cx) => this.hovered(key, h, cx))
      // No diff here (Review shows them), and no keyboard cursor: hover buttons and the right-click menu act.
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.openFileMenu(file, group); })
      .child(div().w(16).flex_none().text_center().text_size(K.SIZE.meta).font_semibold().text_color(statusColor(t, file.status)).child(file.status))
      .child(h_flex().flex_1().min_w(0).gap(8).items_center()
        .child(div().flex_none().max_w_full().truncate().text_size(K.SIZE.body).font_medium().text_color(file.status === "D" ? t.muted : t.foreground).child(name))
        .child(div().flex_1().min_w(0).truncate().text_size(K.SIZE.meta).text_color(t.dim).child(folder)))
      .when(hovered && group === "staged", (e) => e.child(this.rowButton(`git-unstage-${key}`, "minus", "Unstage", t,
        (_e, cx) => this.act({ type: "unstage", paths: [file.path] }, cx))))
      .when(hovered && group === "changes" && file.status !== "!", (e) => e
        .child(this.rowButton(`git-discard-${key}`, "discard", file.untracked ? "Delete" : "Discard changes", t, (_e, cx) => this.act(discardOf([file]), cx)))
        .child(this.rowButton(`git-stage-${key}`, "plus", "Stage", t, (_e, cx) => this.act({ type: "stage", paths: [file.path] }, cx))))
      .when(hovered && file.status === "!", (e) => e.child(this.rowButton(`git-resolve-${key}`, "plus", "Mark as resolved", t,
        (_e, cx) => this.markResolved(file, cx))));
  }

  // Its header, rows and "and N more", each marked whether the cursor can stand on it (nav).
  group(key, title, files, t, cursor) {
    if (!files.length) return [];
    const rows = this.collapsed[key] ? [] : files.slice(0, MAX_ROWS).map((f, i) => ({ nav: true, el: this.fileRow(f, key, i, t, cursor === `f:${key}:${f.path}`) }));
    const more = !this.collapsed[key] && files.length > MAX_ROWS
      ? [{ el: div().h(24).flex_none().pl(32).flex().items_center().text_size(K.SIZE.meta).text_color(t.dim).child(`and ${files.length - MAX_ROWS} more`) }] : [];
    return [{ nav: true, el: this.groupHeader(key, title, files, t, cursor === `h:${key}`) }, ...rows, ...more];
  }

  // cursor: the item id the keyboard stands on (null when the list doesn't have it); top: the
  // items scrolled past to keep it in view, which also names the scroll area (a new one starts at its top).
  render(t, { cursor = null, top = 0 } = {}) {
    const g = this.g, { staged, changes, conflicts } = g.groups, clean = !staged.length && !changes.length && !conflicts.length;
    let skip = top;
    const rows = [];
    for (const r of [...this.group("staged", "Staged changes", staged, t, cursor), ...this.group("changes", "Changes", [...conflicts, ...changes], t, cursor)]) {
      if (skip > 0) { if (r.nav) skip--; continue; }
      rows.push(r.el);
    }
    return v_flex().size_full().min_h(0)
      .child(this.commitBox(t))
      .when(clean, (e) => e.child(K.empty(t, { glyph: svg(K.ICON("circle-check")).size(20).text_color(t.dim), title: "No changes", hint: "Edits in this repository show up here" }).min_h(0)))
      .when(!clean, (e) => e.child(v_flex().id(top ? `${g.listId}-changes-${top}` : `${g.listId}-changes`).flex_1().min_h(0).px(8).pt(4).pb(8).overflow_y_scrollbar()
        .on_size_change((size, cx) => { const h = size.height / g.unit(); if (h !== g.changesH) { g.changesH = h; cx.notify(); } })
        .children(rows)));
  }
}
