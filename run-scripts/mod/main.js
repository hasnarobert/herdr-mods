// run-scripts: an Android Studio–style run control for JavaScript projects, for any layout.
// As a block (a bar) it shows "▾ script ▶" while the focused terminal's folder is in a
// JavaScript project or has projects below it (see findProjects), and nothing otherwise.
// ▶ runs the chosen script in its project's folder, in a new terminal tab beside the shown
// one; ▾ opens this mod as a popup listing every project's scripts, grouped by folder.
//
// Changed from cybertron288/herdr-mods' run-scripts: several projects, grouped by folder and
// foldable, each row run in its own project's folder, Open package.json per project, and a
// filter: typing narrows the list, Up/Down move the highlight, Enter runs it.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { spaces, panes, focused, theme, layout, props, closeOverlay, exec, notify, window } from "herdr";
import { MOD, findProjects, control, recentScripts, isSelected, select, runScript, commandFor, listHeight, isFolded, toggleFolded, CAPTION, ROW, HEADING, LINE } from "./scripts.js";

const ICON = (name) => `mods/${MOD}/${name}.svg`;

function where() {
  const f = focused(), space = spaces().find((s) => s.active);
  let pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  if (pane && !pane.terminal) pane = panes().find((p) => p.tab === pane.tab && p.terminal && p.cwd) ?? null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd ?? f?.cwd ?? space?.folder ?? null, on };
}

// package.json in the system's default app (this machine only).
function openFile(path, on) {
  if (on) { notify({ title: "package.json is on another machine", body: path, level: "info", timeout: 3000 }); return; }
  const platform = window()?.platform;
  const [cmd, args] = platform === "macos" ? ["open", ["--", path]] : platform === "windows" ? ["explorer.exe", [path.replace(/\//g, "\\")]] : ["xdg-open", [path]];
  exec(cmd, args).catch(() => notify({ title: "Could not open package.json", body: path, level: "error", timeout: 3000 }));
}

// Corners follow the shown layout's pane frame: square in a flush layout, rounded in a card one.
function frameRadius() {
  let pane = null;
  const walk = (n) => { if (!n || pane) return; if (n.content?.tab && n.content.pane) pane = n.content.pane; for (const c of n.children ?? []) walk(c); };
  try { walk(layout()); } catch {}
  const r = Number(pane?.radius ?? 6);
  return Math.max(0, Math.min(6, Number.isFinite(r) ? r : 6));
}

// A script matches when every word typed is in its folder, package name, script name or command.
function matches(query, g, s) {
  const hay = `${g.label} ${g.name} ${s.name} ${s.cmd}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

export default class RunScripts extends View {
  init(_props, cx) {
    this.popup = props()?.popup ?? null;
    if (this.popup) {
      // The list: typing filters it, Up/Down move the highlight (`at`, among the script rows),
      // Enter runs the highlighted script. The keys reach the list's on_key_down while the
      // filter holds the keyboard, as in Herdr's picker.
      this.query = ""; this.at = null; this.scroll = 0; this.follow = false; this.done = false;
      this.handle = cx.focus_handle();
      this.input = InputState.new({ placeholder: "Filter scripts  ·  ↑↓ to pick  ·  Enter to run" });
      this.input.on("change", (_e, cx) => { this.query = this.input.value().trim(); this.at = 0; this.scroll = 0; this.follow = true; cx.notify(); });
      this.input.on("submit", (_e, cx) => this.runPicked(cx));
      this.input.focus();
      cx.timer.after(300, () => this.input.focus());
      return;
    }
    this.project = null;
    cx.timer.every(15000, (cx) => this.detect(cx, true));
  }

  // Looks again when the focused folder changes, and every 15 s for edited scripts.
  detect(cx, force = false) {
    const { cwd, on } = where(), key = JSON.stringify([cwd, on]);
    if ((key === this.key && !force) || this.detecting) return;
    this.key = key; this.detecting = true;
    cx.spawn(async (cx) => {
      try { const p = await findProjects(cwd, on); if (this.key === key) this.project = p; }
      catch { if (this.key === key) this.project = null; }
      finally { this.detecting = false; cx.notify(); }
    });
  }

  close() { closeOverlay(props().overlay); }

  // Enter: the highlighted script, in a new tab in its project's folder. Once.
  runPicked(cx) {
    const p = this.picked;
    if (!p || this.done) return;
    this.done = true;
    this.close();
    runScript(this.popup.set, p.group, p.script.name, cx);
  }

  // What the list shows, top to bottom, each with its height. Typing shows only the matching
  // scripts, under every project that has one (open, whatever its fold), and no Recent;
  // otherwise Recent, then each project, its scripts unless it is folded.
  items(set) {
    const out = [], q = this.query;
    if (q) {
      const hits = set.groups.map((g) => ({ g, scripts: g.scripts.filter((s) => matches(q, g, s)) })).filter((x) => x.scripts.length);
      hits.forEach(({ g, scripts }, n) => {
        if (n) out.push({ kind: "line", h: LINE });
        out.push({ kind: "heading", h: HEADING, group: g, hits: scripts.length });
        for (const s of scripts) out.push({ kind: "script", h: ROW, group: g, script: s, key: "all" });
      });
      if (!hits.length) out.push({ kind: "empty", h: ROW });
      return out;
    }
    const recent = recentScripts(set);
    if (recent.length) {
      out.push({ kind: "caption", h: CAPTION });
      for (const r of recent) out.push({ kind: "script", h: ROW, group: r.group, script: r.script, key: "recent" });
    }
    set.groups.forEach((g, n) => {
      if (n || recent.length) out.push({ kind: "line", h: LINE });
      out.push({ kind: "heading", h: HEADING, group: g });
      if (!isFolded(set, g)) for (const s of g.scripts) out.push({ kind: "script", h: ROW, group: g, script: s, key: "all" });
    });
    return out;
  }

  renderPopup() {
    const t = theme(), R = frameRadius(), set = this.popup.set, many = set.groups.length > 1;
    const items = this.items(set), listH = listHeight(set);
    let y = 0;
    const tops = items.map((it) => { const top = y; y += it.h; return top; });
    const maxScroll = Math.max(0, y - listH);

    // The highlight: on the chosen script when the list opens, else where the keys put it.
    this.picks = items.map((_, i) => i).filter((i) => items[i].kind === "script");
    if (this.at === null) { this.at = Math.max(0, this.picks.findIndex((i) => isSelected(set, items[i].group, items[i].script.name))); this.follow = true; }
    this.at = Math.max(0, Math.min(this.at, this.picks.length - 1));
    const hi = this.picks.length ? this.picks[this.at] : -1;
    this.picked = hi >= 0 ? { group: items[hi].group, script: items[hi].script } : null;
    // Keep it in view; a project's first script brings its heading along.
    if (this.follow && hi >= 0) {
      const top = items[hi - 1]?.kind === "heading" ? tops[hi - 1] : tops[hi];
      if (top < this.scroll) this.scroll = top;
      else if (tops[hi] + ROW > this.scroll + listH) this.scroll = tops[hi] + ROW - listH;
    }
    this.follow = false;
    this.scroll = Math.max(0, Math.min(this.scroll, maxScroll));

    const small = (id, icon, color, tip, action) => div().id(id).size(24).flex_none().flex().items_center().justify_center().rounded(R).tooltip(tip)
      .hover((st) => st.bg(t.raised)).on_click((_e, cx) => { cx.stop_propagation(); this.close(); action(cx); })
      .child(svg(ICON(icon)).size(13).text_color(color));
    // A project's heading: a fold chevron, a folder icon in the accent color, its folder in
    // bright semibold text, its package's name when that says more, then how many scripts it
    // hides (folded) or matches (filtering), its command and a button that opens its
    // package.json. A click anywhere on it but that button folds or unfolds its scripts; this
    // repo remembers which are folded. While filtering, folds don't apply.
    const heading = (g, hits) => {
      const filtering = hits !== undefined, folded = !filtering && isFolded(set, g);
      return h_flex().id(`rs-group-${g.root}`).h(HEADING).flex_none().pl(6).pr(4).gap(6).items_center().rounded(R)
        .when(!filtering, (el) => el.cursor_pointer().hover((st) => st.bg(t.hover)).tooltip(folded ? "Show its scripts" : "Fold its scripts")
          .on_click(() => toggleFolded(set, g)))
        .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(12).flex_none().text_color(t.dim))
        .child(svg("mods/workspace-chrome/folder.svg").size(13).flex_none().text_color(t.accent))
        .child(div().flex_none().max_w(150).truncate().text_size(12).font_semibold().text_color(t.foreground).child(g.label))
        .when(g.name !== g.label, (el) => el.child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(g.name)))
        .child(div().flex_1())
        .child(div().flex_none().text_size(10.5).text_color(t.dim).child(
          filtering ? `${hits} of ${g.scripts.length}` : folded ? `${g.scripts.length} ${g.scripts.length === 1 ? "script" : "scripts"}` : commandFor(g.pm, "…").slice(0, -1).join(" ")))
        .child(small(`rs-open-${g.root}`, "file-json", t.dim, `Open ${g.label}/package.json`, () => openFile(`${g.root}/package.json`, set.on)).size(20));
    };
    // A script: the highlighted one on `selected`; the chosen one's name in the accent color.
    // Under a heading, a row starts where the folder's name does (6px + 12px chevron + 6px gap
    // + 13px icon + 6px gap). A click chooses it; its buttons run it.
    const row = (g, s, key, lit) => {
      const chosen = isSelected(set, g, s.name);
      return h_flex().id(`rs-${key}-${g.root}-${s.name}`).h(ROW).flex_none().pl(key === "all" ? 43 : 10).pr(4).gap(8).items_center().rounded(R).cursor_pointer()
        .when(lit, (el) => el.bg(t.selected)).when(!lit, (el) => el.hover((st) => st.bg(t.hover)))
        .on_click(() => { select(set, g, s.name); this.close(); })
        .child(div().flex_none().max_w(130).truncate().text_size(12.5).text_color(chosen ? t.accent : t.foreground).when(chosen, (el) => el.font_medium()).child(s.name))
        // In Recent, say which project it is from.
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(key === "recent" && many ? `${g.label} · ${s.cmd}` : s.cmd))
        .child(small(`rs-run-${key}-${g.root}-${s.name}`, "play", t.ansi2, `Run in a new tab, in ${g.label}`, (cx) => runScript(set, g, s.name, cx)))
        .child(small(`rs-split-${key}-${g.root}-${s.name}`, "columns-2", t.dim, `Run beside the focused pane, in ${g.label}`, (cx) => runScript(set, g, s.name, cx, "split")));
    };
    const draw = (it, i) => it.kind === "caption" ? div().h(CAPTION).flex_none().px(10).pt(8).text_size(10.5).font_semibold().text_color(t.dim).child("RECENT")
      : it.kind === "line" ? div().h(1).mx(6).my(4).flex_none().bg(t.border) // LINE: 1px and 4px either side
      : it.kind === "heading" ? heading(it.group, it.hits)
      : it.kind === "script" ? row(it.group, it.script, it.key, i === hi)
      : h_flex().h(ROW).flex_none().px(10).items_center().text_size(12).text_color(t.dim).child(`No scripts match “${this.query}”`);
    // The list scrolls by hand, as Herdr's picker does, so the keys can bring the highlight
    // into view: the rows sit in one column moved up by `scroll` inside a clipped box.
    const thumb = Math.max(24, (listH * listH) / Math.max(y, 1));
    return v_flex().id("rs-menu").track_focus(this.handle).size_full().p(5).bg(t.popover ?? t.surface).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { this.close(); cx.stop_propagation(); return; }
        const n = this.picks?.length ?? 0;
        if ((e.key !== "down" && e.key !== "up") || !n) return;
        this.at = ((this.at ?? 0) + (e.key === "down" ? 1 : n - 1)) % n;
        this.follow = true;
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().px(10).pt(4).pb(2).gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium().child(set.base.split(/[\\/]/).pop() || set.base))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(many ? `${set.groups.length} projects` : commandFor(set.groups[0].pm, "…").slice(0, -1).join(" "))))
      .child(h_flex().h(32).flex_none().mx(2).my(4).px(10).gap(8).items_center().rounded(R).border_1().border_color(t.accent).bg(t.background)
        .child(svg("mods/workspace-chrome/search.svg").size(14).flex_none().text_color(t.dim))
        .child(Input.new(this.input).flex_1().h_full().text_size(12.5).text_color(t.foreground)))
      // The popup sizes to its content, so the list states its own height: that of every
      // project unfolded (listHeight), whatever is folded or filtered away.
      .child(div().id("rs-scroll").relative().flex_none().h(listH).overflow_hidden()
        .on_scroll_wheel((e, cx) => { this.scroll = Math.max(0, Math.min(this.scroll - e.delta.y, maxScroll)); cx.notify(); })
        .child(v_flex().absolute().left(0).right(0).top(-this.scroll).children(items.map(draw)))
        .when(maxScroll > 0, (el) => el.child(div().absolute().right(1).w(4).rounded(2).bg(t.border).h(thumb).top((this.scroll / maxScroll) * (listH - thumb)))));
  }

  render(cx) {
    if (this.popup) return this.renderPopup();
    this.detect(cx);
    const t = theme();
    return h_flex().id(MOD).size_full().items_center().justify_center()
      .when(Boolean(this.project), (el) => el.child(control(t, frameRadius(), this.project)));
  }
}
