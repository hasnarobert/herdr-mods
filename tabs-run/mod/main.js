// Herdr's shipped `tabs` mod 0.1.12 (Apache-2.0, `mod.clone`), with two additions:
// - the run-scripts control (cybertron288/herdr-mods) drawn left of the Files button, and only
//   while the focused terminal is in a git repo with JavaScript projects: the one it is in, or
//   any below it (see findProjects). `run-scripts.js` is an unchanged copy of mods/run-scripts/scripts.js
//   (a mod can only import its own files): keep the two the same. The script list is the
//   run-scripts mod, opened as a popup: keep it installed.
// - a Linear panel button after CI (angaziz/herdr-linear): it shows the `linear` block of
//   the right panel's stack in layouts/main-navigation.json, remembered per space like the others.
// - a Revive panel button, the last one (mods/revive, from dmazlum/herdr-revive), the same way,
//   with a dot while a remembered Claude Code session needs you (see reviveNeeds).
// - every panel button and Vim an icon without text, as Revive was first (2026-12-16): a 16 px
//   icon (shipped: 14) in a 26 px square; each one's tooltip says what it is.
// - a CI panel button after PRs (mods/ci-dash, from cybertron288/herdr-mods): the `ci` block,
//   GitHub Actions for the focused repository.
// - a PRs panel button after Review (mods/pr-flow, from jjangsky/herdr-pr-flow): the `prs` block,
//   with a dot while one of your open PRs needs you (CI failed: red; merge conflict or changes
//   requested: yellow), read from shared "pr-flow.attention", which PR Flow keeps up to date.
// - the Files button shows the `files` block, which is now mods/filetree (from
//   cybertron288/herdr-mods), with its tree icon.
// - the Changes button is labelled Review, with mods/annotator/review.svg (a comment on a diff):
//   the `changes` block is mods/annotator, a local code review.
// - a Git panel button after Review and before PRs (mods/git, from h4ckm1n-dev/herdr-mods), with
//   Git's logo (mods/git/icons/git.svg); the PRs button has GitHub's mark (github.svg). The
//   `git` block, for committing and branches (stage, commit, push/pull, merge, rebase, cherry-pick,
//   rewriting commits, worktrees). No key opens it.
// - automatic tab names (tab-names.js; the idea of benjaminsicard/herdr-mods' universal-auto-tabs,
//   tabs only, spaces are never renamed): every 3 s each tab is renamed after what runs in it,
//   a program's title (Claude Code's topic), else its name, else the shell's folder. A name
//   someone types stays; clearing it hands the tab back. Names may run to 190 px (shipped: 170).
// - a Vim button, between Review and Git (nvim.js): a new tab running nvim in the focused terminal's or
//   agent's folder (while a panel holds the keyboard, the terminal last focused in that tab);
//   quitting nvim closes the tab.
// - browser-like tabs, as Herdr 0.1.20's `sheet-tabs` draws them (its `main` layout): the active
//   tab takes the panes' color (theme background) and joins the pane below on two small feet
//   (foot-left.svg, foot-right.svg: copies of sheet-tabs'); the others are plain text. "+" sits
//   right after the last tab; the run control and the panel buttons sit at the right end.
//   No line under the bar. It needs the layout's pane to start right under the bar (no gap) and
//   no visible pane border; the first tab starts where the pane's rounded corner ends. Unlike
//   sheet-tabs, a tab is as wide active as not (the feet hang outside it, one font weight, and
//   one 12 px end spot: the close button on the active tab, the agent's status on the others),
//   so the tabs stay put when another one is selected or an agent changes state.
// - dragging a tab as in a browser (drag.js, 2026-12-17): the tab follows the pointer along the
//   bar, a tab it passes slides aside to open the gap where it will land, and on release it glides
//   into that gap. The shipped bar only moved a tab onto the one it was released over, with
//   nothing moving while dragging.
// Otherwise the bar is the shipped one.
import { View, div, svg, image } from "gpui-kit";
import { h_flex, Scrollbar } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, window, shared, setShared, layout, settings, focused, terminals } from "herdr";
import { findProjects, control } from "./run-scripts.js";
import { nextState, NOTES_KEY } from "./tab-names.js";
import { nvimFolder, nvimTab } from "./nvim.js";
import { DRAG_START, dragPlan, moveArgs } from "./drag.js";

// Revive's dot: the remembered Claude Code sessions that need you (lost to a restart,
// interrupted, or a resume that failed), read from the terminals' revive.* labels the way
// mods/revive/lib/core.js tells a running session: Claude Code in the foreground, by its
// command line, or by its report while something other than the shell is in front.
// Local terminals only (Revive works on this computer). No node, no polling.
const isClaude = (argv = []) => argv.slice(0, 2).some((w) => String(w).split("/").pop() === "claude");
function reviveNeeds() {
  let count = 0, failed = false;
  for (const t of terminals()) {
    const l = t.labels ?? {};
    if (t.state !== "live" || String(t.address).includes("/") || !l["revive.session"] || l["revive.agent"] !== "claude") continue;
    const fg = t.foreground;
    const running = isClaude(fg?.argv) || (Boolean(fg?.pid) && fg.pid !== t.pid && ["claude-code", "claude"].includes(t.report?.app));
    if (running) continue;
    count++;
    if (l["revive.failed"]) failed = true;
  }
  return { count, failed };
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The folder the run control looks in, found as run-scripts' own block finds it: the focused
// terminal's, a terminal in the same tab when a mod pane is focused, else the space's.
function where() {
  const f = focused(), space = spaces().find((s) => s.active);
  let pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  if (pane && !pane.terminal) pane = panes().find((p) => p.tab === pane.tab && p.terminal && p.cwd) ?? null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd ?? f?.cwd ?? space?.folder ?? null, on };
}
const runKey = () => { const { cwd, on } = where(); return JSON.stringify([cwd, on]); };

// Tabs stand on the bar's bottom edge, the pane's top: 34 of the bar's 42 px.
const TAB_HEIGHT = 34;
// main-navigation's pane starts 8 px in from the bar's left edge, with a 10 px corner radius.
const PANE_CORNER_END = 18;
// How long a dropped tab glides into its place before Herdr moves it (ms).
const SETTLE_MS = 160;

export default class Tabs extends View {
  init(_props, cx) {
    // A tab pressed ({ id, x: the pointer's window x, order }), and once it moves, dragged
    // ({ id, order, dx, phase: "drag" | "drop" | "moved" }). The tabs' widths come from layout.
    // `epoch` renames the tabs' elements after a drag, so nothing slides back from where it was.
    this.press = null; this.drag = null; this.widths = new Map(); this.epoch = 0;
    this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    // The Tree panel (`filetree` block) became the Files panel: spaces that last showed it show Files.
    for (const id in this.panels) if (this.panels[id] === "filetree") this.panels[id] = "files";
    this.project = null;
    // Again every 15 s, for edited scripts or a new repo in the same folder.
    cx.timer.every(15000, (cx) => this.detect(cx, true));
    this.syncNames();
    cx.timer.every(3000, () => this.syncNames());
  }

  // Automatic tab names (tab-names.js): renames the tabs whose name should follow what runs in
  // them, and saves its notes only when they changed (setShared redraws every mod). A failing
  // rename is logged once, not every 3 s.
  syncNames() {
    const { notes, changed, errors } = nextState({
      tabs: spaces().flatMap((s) => s.tabs ?? []),
      panes: panes(),
      notes: shared(NOTES_KEY) ?? {},
      now: Date.now(),
      rename: (id, name) => { run("tab.rename", { id, name }); return true; },
    });
    if (changed) setShared(NOTES_KEY, notes);
    const error = errors.length ? String(errors[0]?.message ?? errors[0]) : null;
    if (error && error !== this.namesError) console.log(`tabs-run: a tab rename failed: ${error}`);
    this.namesError = error;
  }

  // The run control's project: looked for when the focused folder changes. Redraws only
  // when what it shows changes, or when the folder moved on while it was looking.
  detect(cx, force = false) {
    const { cwd, on } = where(), key = JSON.stringify([cwd, on]);
    if ((key === this.runKey && !force) || this.detecting) return;
    this.runKey = key; this.detecting = true;
    cx.spawn(async (cx) => {
      let p = null;
      // Only in a git repo (`top`).
      try { const set = await findProjects(cwd, on); if (set?.top) p = set; } catch {}
      this.detecting = false;
      const moved = runKey() !== key;
      if (!moved && JSON.stringify(p) === JSON.stringify(this.project)) return;
      if (!moved) this.project = p;
      cx.notify();
    });
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  // A pressed tab is dragged once the pointer has moved DRAG_START px along the bar.
  dragMove(e, cx) {
    const p = this.press;
    if (!p) return;
    // Let go outside the window, where no release reaches us: the tab goes back.
    if (e.pressed_button !== "left") { this.press = null; this.settle(cx, 0); return; }
    const dx = Math.round((e.position.x - p.x) / (settings()?.zoom ?? 1));
    if (!this.drag) {
      if (Math.abs(dx) < DRAG_START) return;
      this.drag = { id: p.id, order: p.order, dx, phase: "drag" };
    } else if (this.drag.phase !== "drag" || this.drag.dx === dx) return;
    else this.drag.dx = dx;
    cx.notify();
  }

  // Let go: a press that never became a drag is a click, which selects the tab.
  release(cx) {
    const p = this.press;
    if (!p) return;
    this.press = null;
    if (this.drag) this.settle(cx, this.drag.dx);
    else run("tab.select", { id: p.id });
  }

  // The dragged tab glides into the place it was dragged to (dx 0: back to its own), then Herdr
  // moves it. The drag ends when Herdr's order changes (render), or after a second if it never does.
  settle(cx, dx) {
    const d = this.drag;
    if (!d || d.phase !== "drag") return;
    d.phase = "drop"; d.dx = dx;
    cx.notify();
    cx.timer.after(SETTLE_MS, (cx) => {
      if (this.drag !== d) return;
      const from = d.order.indexOf(d.id);
      const move = moveArgs(d.order, from, dragPlan(d.order.map((id) => this.widths.get(id)), from, d.dx).target);
      if (!move) { this.drag = null; this.epoch++; cx.notify(); return; }
      d.phase = "moved";
      run("tab.move", move);
      cx.timer.after(1000, (cx) => { if (this.drag === d) { this.drag = null; this.epoch++; cx.notify(); } });
    });
  }

  render(cx) {
    this.detect(cx);
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const ps = panes();
    // A drag ends once the tabs aren't the ones it started with: Herdr moved the dropped tab, or a
    // tab opened or closed meanwhile.
    const order = shown.map(c => c.id);
    if (this.drag && this.drag.order.join(" ") !== order.join(" ")) { this.drag = null; this.press = null; this.epoch++; }
    const drag = this.drag, from = drag ? order.indexOf(drag.id) : -1;
    const plan = drag ? dragPlan(order.map(id => this.widths.get(id)), from, drag.dx) : null;
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    // A foot fills the corner between the active tab's side and the pane's top edge.
    const foot = side => svg(`mods/tabs-run/foot-${side}.svg`).size(9).absolute().bottom(0).text_color(t.background);
    // `carried`: the copy of a dragged tab that follows the pointer, drawn over the others, with
    // nothing to press on it.
    const item = (c, carried = false) => {
      const program = ps.find(p => p.tab === c.id && p.program?.agent)?.program ?? ps.find(p => p.tab === c.id)?.program;
      const name = /^tb\d+$/.test(c.name) ? program?.name ?? "Terminal" : c.name;
      const ink = c.active ? t.foreground : t.muted;
      const tab = h_flex().id(`tab-${c.id}`).h(TAB_HEIGHT).px(13).gap(7).rounded_t(9).items_center().flex_none().text_size(12.8)
        .text_color(ink)
        // The active tab never changes color, so it stays one piece with the pane. Same weight as
        // the others: a bolder name would be wider, and the tabs after it would move.
        .when(c.active, el => el.bg(t.background))
        // A carried tab other than the active one has the hover color, so it reads as one piece.
        .when(!c.active && carried, el => el.bg(t.hover))
        .when(!c.active && !drag, el => el.hover(s => s.bg(t.hover)))
        // A press selects on release (root's on_window_mouse_up), or drags the tab (dragMove).
        .when(!carried, el => el.on_mouse_down("left", (e, cx) => {
          cx.stop_propagation();
          if (this.drag) return;
          this.press = { id: c.id, x: e.position.x, order };
          if (e.click_count === 2) run("tab.rename", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); }))
        .when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)
          .child(program.tint ? svg(program.icon).size(14).text_color(ink) : image(program.icon).size(14))))
        .child(div().min_w(0).max_w(190).truncate().child(c.zoomed ? `${name} Z` : name))
        // One 12 px spot ends every tab: the close button on the active tab (its agent's status
        // shows in the pane header right below), the agent's status on the others, else nothing.
        // A tab's width then depends on its name alone: selecting a tab (which also turns a "done"
        // agent idle) or an agent starting or finishing moves no tab.
        .child(c.active && carried ? div().flex_none().text_color(t.dim).child(svg("mods/pane/close.svg").size(12))
          : c.active
          ? div().id(`close-${c.id}`).flex_none().text_color(t.dim).hover(s => s.text_color(t.foreground)).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))
          : c.status === "working" ? svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)
          : div().size(12).flex_none().flex().items_center().justify_center()
            .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status]))));
      // The feet hang outside the tab, over the neighbours' empty padding: they take no room in
      // the row, so tabs stay where they are when the active one changes.
      return h_flex().id(`tab-${carried ? "carried" : "slot"}-${c.id}-${this.epoch}`).relative().h(TAB_HEIGHT).items_start().flex_none()
        .child(tab)
        .when(c.active, el => el.child(foot("left").left(-9)).child(foot("right").right(-9)));
    };
    // While a tab is dragged (drag.js) its own place stays empty, the tabs it passed slide aside,
    // and its carried copy, drawn last so it is over them, follows the pointer; dropped, it glides
    // into the gap. The row's 9 px padding is where the carried copy's 0 is.
    const slot = (c, i) => item(c)
      .on_size_change(size => { this.widths.set(c.id, size.width); })
      .left(plan?.shifts[i] ?? 0).spring("left", { response: 160, damping: 1 })
      .when(i === from, el => el.opacity(0));
    const carried = () => item(shown[from], true).absolute().bottom(0)
      .left(9 + (drag.phase === "drag" ? plan.x : plan.slot))
      .spring("left", { response: drag.phase === "drag" ? 40 : 140, damping: 1 });
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    // The first active tab's left foot lands on the pane's straight top edge, past its corner.
    const left = Math.max(PANE_CORNER_END, lightsPadding);
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const enabled = [...new Set([...(shared("workspace.panels") ?? ["files", "changes"]), "git", "linear", "revive", "ci", "prs"])];
    this.syncPanel(space, panel, body, enabled);
    // The nvim button's folder: the last terminal focus counts while a panel holds the keyboard.
    const f = focused();
    if (f?.terminal && f.cwd) this.lastFocus = f;
    const openNvim = () => run("tab.new", nvimTab(nvimFolder({ focus: focused(), last: this.lastFocus, panes: panes(), space: spaces().find((s) => s.active) })));
    // The icon alone (16 px), in a 26 px square like the panels' own icon buttons; the tooltip names it.
    const panelButton = (id, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(26).px(5).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        }).child(svg(icon).size(16));
    };
    // Tabs on the bar's bottom edge, then "+" right after the last one (the row shrinks and
    // scrolls before "+" is pushed out), empty bar (it drags the window), and the run control and
    // the panel buttons at the right end, centred on the tabs.
    const strip = () => h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center().gap(3);
    return h_flex().size_full().min_w(0).pl(left).pr(10).bg(t.chrome)
      // A drag keeps following the pointer off the bar, until the button is let go anywhere.
      .on_window_mouse_move((e, cx) => this.dragMove(e, cx))
      .on_window_mouse_up("left", (_e, cx) => this.release(cx))
      .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
      .child(div().relative().flex_initial().min_w(0).h_full()
        // 9 px each side: room for the first and last tab's feet inside the scrolled area.
        .child(h_flex().id("tab-scroll").h_full().px(9).items_end().overflow_x_scroll().children(shown.map(slot))
          .when(from >= 0, el => el.child(carried())))
        // Over the 8 px above the tabs, so it never covers where a tab meets the pane.
        .when(shown.length > 0, el => el.child(Scrollbar.horizontal("tab-scroll").viewport_from_layout().absolute().top(0).left(0).right(0).h(7))))
      .child(strip()
        .child(button("tab-new", svg("mods/workspace-chrome/plus.svg").size(15), () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }))))
      .child(div().flex_1())
      .child(strip()
        // Left of Files, as tall and as round as the bar's buttons; a press on it never drags the window.
        .when(Boolean(this.project), el => el.child(control(t, 6, this.project, { height: 26, stop }).mr(6)))
        .when(enabled.includes("files"), el => el.child(panelButton("files", "mods/filetree/folder-tree.svg").tooltip("Files: git status, search, previews and what Claude reads and writes")))
        .when(enabled.includes("changes"), el => el.child(panelButton("changes", "mods/annotator/review.svg").tooltip("Review: comment on your local changes and send them to the agent")))
        .child(h_flex().id("open-nvim").h(26).px(5).flex_none().items_center().rounded(6).bg(t.chrome).text_color(t.muted)
          .hover(s => s.bg(t.hover)).on_mouse_down("left", stop).on_click(openNvim)
          .child(svg("mods/tabs-run/vim.svg").size(16)).tooltip("Vim: nvim in a new tab, in the focused terminal's folder"))
        .when(enabled.includes("git"), el => el.child(panelButton("git", "mods/git/icons/git.svg").tooltip("Git: commit, branches, push and pull, merge, rebase, cherry-pick, worktrees")))
        .when(enabled.includes("prs"), el => {
          const need = shared("pr-flow.attention"), count = need?.count ?? 0;
          return el.child(panelButton("prs", "mods/tabs-run/github.svg")
            .when(count > 0, b => b.child(div().size(6).flex_none().rounded(3).bg(need.failed ? t.ansi1 : t.ansi3)))
            .tooltip(count > 0 ? `Pull requests: ${count} need${count === 1 ? "s" : ""} you · ${(need.items ?? []).join(" · ")}` : "Pull requests: yours and your agents', from CI to after the merge"));
        })
        .when(enabled.includes("ci"), el => el.child(panelButton("ci", "mods/ci-dash/ci.svg").tooltip("CI runs: GitHub Actions for the focused repository")))
        .when(enabled.includes("linear"), el => el.child(panelButton("linear", "mods/linear/linear.svg").tooltip("Linear: your issues, with ▶ to run an agent on one")))
        .when(enabled.includes("revive"), el => {
          const { count, failed } = reviveNeeds();
          return el.child(panelButton("revive", "mods/revive/revive.svg")
            .when(count > 0, b => b.child(div().size(6).flex_none().rounded(3).bg(failed ? t.ansi1 : t.ansi3)))
            .tooltip(count > 0 ? `Revive: ${count} Claude Code session${count === 1 ? " needs" : "s need"} you` : "Revive: Claude Code sessions, brought back after a restart"));
        })
        .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/tabs-run/win-min.svg").size(16) : "−", () => run("window.minimize")))
          .child(button("maximize", w.platform === "windows" ? svg(`mods/tabs-run/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
          .child(button("close-window", w.platform === "windows" ? svg("mods/tabs-run/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close")))));
  }
}
