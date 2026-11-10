// The Worktrees view, in the panel's bottom half: the repository's worktrees, main checkout first.
// Each row: its branch, its folder, uncommitted changes, whether its branch is merged, and the Herdr
// space showing it (a click goes there). The one thing it changes: Delete worktree… (and, ticked,
// its branch), plus Clean up when git lists worktrees whose folders are gone. Kept simple on purpose:
// Herdr's + menu creates worktrees.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, spaces, panes, run, home } from "herdr";
import { readWorktrees, spaceFor, removeAction } from "./worktrees.js";
import { perform, openDialog } from "./act.js";
import { icon } from "./menu.js";
import * as K from "./kit.js";

const tilde = (path, on) => (!on && path?.startsWith(home()) ? "~" + path.slice(home().length) : path);

export class WorktreesView {
  // host: the Graph (ctx, listId).
  constructor(host) { this.g = host; }

  init() { this.list = []; this.loaded = false; this.error = null; this.hover = null; this.pruning = false; }

  /** Reads the worktrees again (on showing the view, and after every refresh while it shows). */
  load(cx) {
    const ctx = this.g.ctx;
    if (!ctx) return;
    const seq = this.seq = (this.seq ?? 0) + 1;
    cx.spawn(async (cx) => {
      try {
        const list = await readWorktrees(ctx.root, ctx.on, exec);
        if (seq !== this.seq) return;
        this.list = list; this.error = null;
      } catch (e) { if (seq === this.seq) this.error = String(e?.message ?? e); }
      this.loaded = true;
      cx.notify();
    });
  }

  /** How many worktrees besides the main checkout, for the switch's label. */
  count() { return Math.max(0, this.list.length - 1); }

  hovered(key, on, cx) {
    if (on) this.hover = key; else if (this.hover === key) this.hover = null; else return;
    cx.notify();
  }

  remove(w, space) {
    const ctx = this.g.ctx;
    if (ctx && this.list[0]) openDialog(removeAction(w, this.list[0], space), ctx);
  }

  prune(cx) {
    const ctx = this.g.ctx;
    if (!ctx || this.pruning) return;
    this.pruning = true;
    cx.spawn(async (cx) => { await perform({ type: "pruneWorktrees" }, {}, ctx); this.pruning = false; this.load(cx); cx.notify(); });
    cx.notify();
  }

  // Two quiet lines, no tags or fills: the branch with what stands out about it on the right; under
  // it the folder, and the space it's open in as a link. The delete button has its own slot, so
  // nothing moves when it shows on hover.
  row(w, i, t, all) {
    const on = this.g.ctx?.on ?? null, space = w.prunable ? null : spaceFor(w.path, all.spaces, all.panes, on), here = w.path === this.g.root;
    const key = `w-${i}`, hovered = this.hover === key, deletable = !w.main && !w.prunable;
    const name = w.branch ?? (w.detached ? `detached at ${(w.head ?? "").slice(0, 8)}` : w.bare ? "bare" : "?");
    const into = all.mainBranch ?? "the main checkout";
    // At most two facts, worst first: a missing folder, uncommitted changes, then merged or not.
    const facts = [
      w.prunable && div().text_color(t.blocked).child("folder missing"),
      w.dirty > 0 && div().text_color(t.ansi3).tooltip(K.plural(w.dirty, "uncommitted change")).child(`${w.dirty} uncommitted`),
      !w.main && w.branch && !w.prunable && (w.merged
        ? div().text_color(t.ansi2).tooltip(`Every commit is in ${into}`).child("merged")
        : div().text_color(t.dim).tooltip(`${K.plural(w.unmerged, "commit")} not in ${into}`).child(`${w.unmerged} unmerged`)),
      w.locked && h_flex().gap(3).items_center().text_color(t.dim).tooltip(w.lockReason || "Locked").child(svg(icon("lock")).size(11)).child("locked"),
    ].filter(Boolean).slice(0, 2);
    const go = space ? () => run("space.select", { id: space.id }) : null;
    return h_flex().id(`git-worktree-${i}`).h(52).flex_none().pl(10).pr(6).gap(10).items_center().rounded(8)
      .hover((s) => s.bg(t.hover)).when(Boolean(go), (e) => e.cursor_pointer().on_click(go))
      .on_hover((h, cx) => this.hovered(key, h, cx))
      .child(svg(icon(w.main ? "folder" : "worktree")).size(14).flex_none().text_color(here ? t.accent : t.dim))
      .child(v_flex().flex_1().min_w(0).gap(4)
        .child(h_flex().min_w(0).gap(10).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(K.SIZE.body).font_medium().text_color(w.prunable ? t.muted : here ? t.accent : t.foreground).child(name))
          .child(h_flex().flex_none().gap(8).items_center().text_size(K.SIZE.meta).children(facts)))
        .child(h_flex().min_w(0).gap(10).items_center().text_size(K.SIZE.meta)
          .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(tilde(w.path, on)))
          .when(Boolean(space), (e) => e.child(h_flex().id(`git-worktree-space-${i}`).flex_none().max_w(140).gap(4).items_center().text_color(t.muted)
            .tooltip(`Open in the space ${space.name}: click to go there`)
            .child(div().min_w(0).truncate().child(space.name)).child(svg(K.ICON("chevron-right")).size(11).flex_none())))))
      .child(div().w(22).flex_none().when(hovered && deletable, (e) => e.child(K.iconButton(t, `git-worktree-delete-${i}`, icon("trash"),
        (_e, cx) => { cx.stop_propagation(); this.remove(w, space); }, { tip: "Delete worktree…", size: 13 }).size(22))));
  }

  render(t) {
    const all = { spaces: spaces(), panes: panes(), mainBranch: this.list[0]?.branch };
    const [main, ...others] = this.list, missing = others.filter((w) => w.prunable).length;
    return v_flex().size_full().min_h(0)
      .when(Boolean(this.error), (e) => e.child(div().px(16).py(8).text_size(K.SIZE.meta).text_color(t.blocked).child(this.error)))
      .child(v_flex().id(`${this.g.listId}-worktrees`).flex_1().min_h(0).px(8).pt(4).pb(8).gap(2).overflow_y_scrollbar()
        .when(Boolean(main), (e) => e.child(K.section(t, "git-worktrees-main", "Main checkout").flex_none()).child(this.row(main, 0, t, all)))
        .when(this.loaded, (e) => e.child(K.section(t, "git-worktrees-others", "Worktrees", others.length || null).flex_none().mt(6)))
        .children(others.map((w, i) => this.row(w, i + 1, t, all)))
        .when(this.loaded && !others.length, (e) => e.child(v_flex().px(10).py(10).gap(4)
          .child(div().text_size(K.SIZE.body).text_color(t.muted).child("No other worktrees"))
          .child(div().text_size(K.SIZE.meta).text_color(t.dim).child("Herdr's + menu makes one: New worktree.")))))
      .when(missing > 0, (e) => e.child(h_flex().flex_none().px(12).py(8).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(K.SIZE.meta).text_color(t.muted)
          .child(`${K.plural(missing, "worktree")} whose folder is gone`))
        .child(K.button(t, "git-worktrees-prune", this.pruning ? "Cleaning up…" : "Clean up", (_e, cx) => this.prune(cx), { small: true, disabled: this.pruning,
          tip: "git worktree prune: forget worktrees whose folders were deleted" }))));
  }
}
