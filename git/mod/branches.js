// The Branches view, in the panel's bottom half: a filter, "New branch…", every local branch (the
// current one first, then by newest commit) with how it stands against its upstream, then remote
// branches with no local twin. Double-click or the hover button checks one out; right-click opens
// the same menu a branch label in the graph has (merge, rebase onto, rename, delete, push, copy).
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { exec } from "herdr";
import { BRANCH_LIST, parseBranchList } from "./git.js";
import { perform, openDialog } from "./act.js";
import { icon } from "./menu.js";
import * as K from "./kit.js";

export class BranchesView {
  // host: the Graph (ctx, menu(target, at), listId).
  constructor(host) { this.g = host; }

  init(cx) {
    this.rows = []; this.loaded = false; this.error = null; this.busy = null; this.hover = null; this.focused = false;
    this.filter = InputState.new({ value: "", placeholder: "Filter branches" });
    this.filter.on("change", (_e, cx) => cx.notify());
    this.filter.on("focus", (_e, cx) => { this.focused = true; cx.notify(); });
    this.filter.on("blur", (_e, cx) => { this.focused = false; cx.notify(); });
    // Enter checks out the only branch the filter leaves.
    this.filter.on("submit", (_e, cx) => { const shown = this.shown(); if (shown.length === 1) this.checkout(shown[0], cx); });
  }

  /** Reads the branches again (on showing the view, and after every refresh while it shows). */
  load(cx) {
    const ctx = this.g.ctx;
    if (!ctx) return;
    const seq = this.seq = (this.seq ?? 0) + 1;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("git", BRANCH_LIST, { cwd: ctx.root, on: ctx.on });
        if (seq !== this.seq) return;
        if (r.code === 0) { this.rows = parseBranchList(r.stdout, ctx.remotes ?? [], ctx.current); this.error = null; }
        else this.error = (r.stderr || "Couldn't read the branches").trim();
      } catch (e) { if (seq === this.seq) this.error = String(e?.message ?? e); }
      this.loaded = true;
      cx.notify();
    });
  }

  focus() { this.filter.focus(); }

  shown() {
    const q = this.filter.value().trim().toLowerCase();
    return q ? this.rows.filter((b) => b.name.toLowerCase().includes(q)) : this.rows;
  }

  checkout(b, cx) {
    const ctx = this.g.ctx;
    if (!ctx || b.current || this.busy) return;
    if (b.remote) {
      // A remote branch without a local one asks for the local name first.
      openDialog({ type: "checkoutRemote", name: b.name, remote: b.remote, branch: b.branch }, ctx);
      return;
    }
    this.busy = b.name;
    cx.spawn(async (cx) => { await perform({ type: "checkout", name: b.name }, {}, ctx); this.busy = null; cx.notify(); });
    cx.notify();
  }

  create() {
    const ctx = this.g.ctx;
    if (ctx?.head) openDialog({ type: "createBranch", hash: ctx.head, short: ctx.head.slice(0, 8), checkout: true }, ctx);
  }

  hovered(key, on, cx) {
    if (on) this.hover = key; else if (this.hover === key) this.hover = null; else return;
    cx.notify();
  }

  // ↑ and ↓ as Herdr's Spaces list draws them; "gone" when the upstream was deleted; "local" with none.
  standing(b, t) {
    if (b.remote) return [];
    if (b.gone) return [div().text_color(t.ansi1).child("gone")];
    if (!b.upstream) return [div().text_color(t.dim).child("local")];
    return [...(b.ahead ? [div().text_color(t.ansi2).child(`↑${b.ahead}`)] : []), ...(b.behind ? [div().text_color(t.ansi1).child(`↓${b.behind}`)] : [])];
  }

  row(b, i, t) {
    const key = `b-${i}`, hovered = this.hover === key, busy = this.busy === b.name;
    const tip = `${b.name}${b.upstream ? ` → ${b.upstream}` : ""}\n${b.subject}`;
    return h_flex().id(`git-branch-${i}`).h(30).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer()
      .when(b.current, (e) => e.bg(t.selected)).hover((s) => s.bg(b.current ? t.selected : t.hover))
      .tooltip(tip)
      .on_hover((h, cx) => this.hovered(key, h, cx))
      .on_click((e, cx) => { if (e.click_count >= 2) this.checkout(b, cx); })
      .on_mouse_down("right", (_e, cx) => {
        cx.stop_propagation();
        if (this.g.ctx) this.g.menu(b.remote ? { kind: "remote", name: b.name } : { kind: "branch", name: b.name }, "pointer");
      })
      .child(div().w(16).flex_none().flex().justify_center()
        .child(busy ? K.spinner(t.dim, 12) : svg(icon(b.current ? "check" : b.remote ? "cloud" : "branch")).size(12).text_color(b.current ? t.accent : t.dim)))
      .child(div().flex_1().min_w(0).truncate().text_size(K.SIZE.body).when(b.current, (e) => e.font_semibold()).when(!b.current, (e) => e.font_medium())
        .text_color(b.remote ? t.muted : t.foreground).child(b.name))
      .when(!hovered || b.current, (e) => e.child(h_flex().flex_none().gap(4).items_center().text_size(K.SIZE.meta).children(this.standing(b, t)))
        .child(div().flex_none().w(32).text_right().text_size(K.SIZE.meta).text_color(t.dim).child(K.ago(b.time))))
      .when(hovered && !b.current, (e) => e.child(K.iconButton(t, `git-branch-checkout-${i}`, icon("check"),
        (_e, cx) => { cx.stop_propagation(); this.checkout(b, cx); }, { tip: b.remote ? `Check out ${b.branch}` : `Check out ${b.name}`, size: 13 }).size(22)));
  }

  render(t) {
    const shown = this.shown(), local = shown.filter((b) => !b.remote), remote = shown.filter((b) => b.remote), canCreate = Boolean(this.g.ctx?.head);
    return v_flex().size_full().min_h(0)
      .child(h_flex().flex_none().px(8).pt(8).pb(4)
        .child(K.field(t, Input.new(this.filter), this.focused).w_full()))
      .when(Boolean(this.error), (e) => e.child(div().px(16).py(4).text_size(K.SIZE.meta).text_color(t.blocked).child(this.error)))
      .child(v_flex().id(`${this.g.listId}-branches`).flex_1().min_h(0).px(8).pb(8).gap(1).overflow_y_scrollbar()
        .when(canCreate, (e) => e.child(h_flex().id("git-branch-new").h(30).flex_none().px(8).gap(8).items_center().rounded(7).cursor_pointer()
          .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => this.create())
          .child(div().w(16).flex_none().flex().justify_center().child(svg(icon("plus")).size(12)))
          .child(div().text_size(K.SIZE.body).child("New branch…"))))
        .children(local.map((b) => this.row(b, this.rows.indexOf(b), t)))
        .when(remote.length > 0, (e) => e.child(K.section(t, "git-branches-remote", "Remote", remote.length, { icon: icon("cloud") }).flex_none()))
        .children(remote.map((b) => this.row(b, this.rows.indexOf(b), t)))
        .when(this.loaded && !shown.length, (e) => e.child(div().px(8).py(8).text_size(K.SIZE.meta).text_color(t.dim)
          .child(this.filter.value().trim() ? "No matching branches" : "No branches yet"))));
  }
}
