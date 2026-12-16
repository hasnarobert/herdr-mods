// Revive, as a side panel. Local copy of dmazlum/herdr-revive 0.4.1, whose dialog is
// rebuilt here for the right panel's stack in layouts/main-navigation.json (the Revive
// button in mods/tabs-run toggles it, like Files, Changes and Linear). No keys: every
// action is a button.
//
// It lists every Claude Code and Codex session remembered on a terminal, a Claude one marked
// with its profile (Personal or Work, see lib/core.js PROFILES): the focused terminal's first,
// with Fork and Resume, then the ones that need you, then the rest. The remembering and the
// automatic resume after a restart are done by revive.mjs, from Claude Code's and Codex's hooks
// and ~/.bashrc, so they work while this panel, and the app, are closed.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, run, theme, focused, appHome, home, notify, layout } from "herdr";
import { AGENTS, PROFILES, canFork, command, shortId, ago, shJoin, profileOf } from "./lib/core.js";

const ENGINE = () => `${appHome()}/mods/revive/revive.mjs`;
// Each refresh starts node (hc and ps behind it): only while the panel shows.
const REFRESH_MS = 4000;
const OWN = "mods/revive", CHROME = "mods/workspace-chrome";
const MONO = "JetBrains Mono";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

/** A folder the way a shell prompt shows it: the home folder as `~`. */
function tilde(path) {
  const h = home();
  if (!path || !h) return path;
  return path === h ? "~" : path.startsWith(h + "/") ? "~" + path.slice(h.length) : path;
}

const STATE = {
  running: { word: "Running", color: (t) => t.ansi2 },
  lost: { word: "Lost to a restart", color: (t) => t.ansi3 },
  interrupted: { word: "Interrupted", color: (t) => t.ansi3 },
  failed: { word: "Resume failed", color: (t) => t.ansi1 },
};
const NEEDS_YOU = new Set(["lost", "interrupted", "failed"]);
// Claude Code and Codex write a session down only once it has a message; until then a resume finds nothing.
const NO_MESSAGE = "This session has no message yet, so there is nothing to fork. Send it one first.";

async function engine(args) {
  let r;
  try { r = await exec("node", [ENGINE(), ...args]); }
  catch (e) { return { ok: false, error: `Couldn't run node: ${e}` }; }
  if (r.code !== 0) return { ok: false, error: (r.stderr || r.stdout).trim() || `revive.mjs exited ${r.code}` };
  return { ok: true, out: r.stdout };
}

// A press on a button inside a clickable row stops there: GPUI hands it to the row too.
function button(t, id, label, onClick, { kind = "outline", disabled = false } = {}) {
  const solid = kind === "solid";
  return h_flex().id(id).flex_none().h(26).px(10).items_center().justify_center().rounded(6).text_size(12)
    .when(kind === "outline", (el) => el.border_1().border_color(t.border))
    .when(solid && !disabled, (el) => el.bg(t.solid).text_color(t.solid_foreground))
    .when(solid && disabled, (el) => el.bg(t.raised).text_color(t.dim))
    .when(!solid, (el) => el.text_color(disabled ? t.dim : t.foreground))
    .when(disabled, (el) => el.opacity(0.5))
    .when(!disabled, (el) => el.cursor_pointer().hover((s) => (solid ? s.opacity(0.9) : s.bg(t.hover))))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((e, cx) => { cx.stop_propagation(); if (!disabled) onClick(e, cx); })
    .child(label);
}

const heading = (t, text) => div().mt(16).mb(8).px(2).text_size(10.5).font_medium().text_color(t.dim).child(text);
const quiet = (t, text) => div().px(2).text_size(12).text_color(t.dim).child(text);

function badge(t, state) {
  const s = STATE[state];
  if (!s) return div();
  return h_flex().flex_none().gap(5).items_center().text_size(11).text_color(s.color(t))
    .child(div().size(6).rounded(3).bg(s.color(t)))
    .child(s.word);
}

/** The profile a session ran under: Work in the accent color, Personal muted, another folder by its name. */
function profileChip(t, profile) {
  const work = profile.key === "work";
  const label = profile.key === "other" ? profile.name.split("/").pop() || profile.name : profile.name;
  return div().flex_none().px(5).rounded(4).text_size(10.5)
    .bg(work ? t.accent + "24" : t.hover).text_color(work ? t.accent : t.muted)
    .child(label);
}

export default class Revive extends View {
  init(_props, cx) {
    this.entries = [];
    this.setup = null;
    this.loading = true;
    this.note = null;
    this.busy = false;
    this.loadedAt = 0;
    this.focus = focused()?.terminal ?? null;
    this.load(cx);
    // Timers run while the panel is hidden too; only ask the engine while it shows.
    cx.timer.every(REFRESH_MS, (cx) => { if (this.shown()) this.load(cx); });
  }

  // Asking pauses only while this sits, unselected or folded away, in the right panel's
  // stack; placed anywhere else, it counts as shown.
  shown() {
    const root = layout(), body = find(root, "panel-body");
    const own = body?.children?.find((c) => c.content?.mod === "revive");
    if (!own) return true;
    return !find(root, "panel")?.hidden && body.active === own.id;
  }

  /**
   * Asks the engine for the list, and for the setup with it every time: the panel
   * lives on while hidden, so an install or uninstall run from a terminal must show
   * at the next refresh (it is three small files to read). A request made while one
   * is running (after a click) runs again when that one returns, so its answer isn't
   * stale. Errors from the list itself go away once it works again; an action's stay
   * until the next action.
   */
  load(cx) {
    if (this.fetching) { this.again = true; return; }
    this.fetching = true;
    this.again = false;
    cx.spawn(async (cx) => {
      const args = ["list", "--setup"];
      if (this.focus && !this.focus.includes("/")) args.push("--focus", this.focus);
      const r = await engine(args);
      this.fetching = false;
      this.loading = false;
      this.loadedAt = Date.now();
      let failure = r.ok ? null : r.error;
      if (r.ok) {
        try {
          const data = JSON.parse(r.out);
          this.entries = data.entries ?? [];
          if (data.setup) this.setup = data.setup;
        } catch { failure = "revive.mjs answered something that isn't JSON."; }
      }
      if (failure) this.note = { level: "error", text: failure, from: "list" };
      else if (this.note?.from === "list") this.note = null;
      cx.notify();
      if (this.again) this.load(cx);
    });
  }

  current() { return this.entries.find((e) => e.address === this.focus) ?? null; }

  /** A copy of the focused agent's conversation, under the same profile, beside it or in a tab. */
  fork(entry, place) {
    if (entry?.forkable === false) return;
    const argv = command(entry?.rec, "fork", home());
    if (!argv) return;
    run("terminal.open", { argv, folder: entry.rec.cwd ?? undefined, place });
  }

  resume(entry, cx) {
    if (this.busy) return;
    this.busy = true;
    this.note = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await engine(["resume", entry.address]);
      this.busy = false;
      if (!r.ok) this.note = { level: "error", text: r.error };
      else run("pane.focus", { terminal: entry.address });
      this.load(cx);
    });
  }

  setAuto(entry, on, cx) {
    this.note = null;
    cx.spawn(async (cx) => {
      const r = await engine(["auto", entry.address, on ? "on" : "off"]);
      if (!r.ok) this.note = { level: "error", text: r.error };
      this.load(cx);
    });
  }

  install(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await engine(["install"]);
      this.busy = false;
      this.note = r.ok ? { level: "info", text: r.out.trim() } : { level: "error", text: r.error };
      if (r.ok) notify({ title: "Revive", body: "Installed. New Claude Code and Codex sessions are remembered from now on.", level: "success" });
      this.load(cx);
    });
  }

  // ── drawing ──

  focusedCard(t) {
    if (this.focus?.includes("/")) return quiet(t, "The focused terminal is on another machine. Revive works on this computer for now.");
    if (!this.focus) return quiet(t, "Click a terminal to see its session here.");
    const entry = this.current();
    if (!entry?.rec && AGENTS[entry?.live]) return this.unrecordedCard(t, entry);
    if (!entry?.rec) return quiet(t, this.loading ? "Looking…" : "No Claude Code or Codex session in the focused terminal.");
    const { rec, state } = entry;
    const agent = AGENTS[rec.agent];
    const running = state === "running";
    const forks = canFork(rec.agent);
    const empty = running && entry.forkable === false;
    const flags = rec.flags?.length ? shJoin(rec.flags) : null;
    return v_flex().gap(10).p(12).rounded(10).bg(t.raised).border_1().border_color(t.border)
      .child(h_flex().gap(7).items_center()
        .child(div().flex_none().text_size(13.5).font_semibold().child(agent?.name ?? rec.agent))
        .when(rec.agent === "claude", (el) => el.child(profileChip(t, profileOf(rec, home()))))
        .child(div().min_w(0).truncate().text_size(11).text_color(t.dim).font_family(MONO).child(shortId(rec.session)))
        .child(div().flex_1())
        .child(badge(t, state)))
      .child(v_flex().gap(3).text_size(12).text_color(t.muted)
        .when(Boolean(rec.cwd), (el) => el.child(div().truncate().child(tilde(rec.cwd))))
        .when(Boolean(flags), (el) => el.child(div().truncate().text_color(t.dim).font_family(MONO).text_size(10.5).child(flags)))
        .when(Boolean(entry.unrecorded), (el) => el.child(div().text_color(t.dim)
          .child("Started before Revive was installed: it can be forked, but won't come back by itself until it starts again.")))
        .when(forks && empty, (el) => el.child(div().text_color(t.dim).child(NO_MESSAGE))))
      .when(running && forks, (el) => el.child(h_flex().gap(6).flex_wrap()
        .child(button(t, "fork-right", "Fork right", () => this.fork(entry, "right"), { disabled: empty }))
        .child(button(t, "fork-down", "Fork below", () => this.fork(entry, "down"), { disabled: empty }))
        .child(button(t, "fork-tab", "Fork to a tab", () => this.fork(entry, "tab"), { disabled: empty }))))
      .when(NEEDS_YOU.has(state), (el) => el.child(h_flex().gap(6)
        .child(button(t, "resume-here", this.busy ? "Resuming…" : "Resume", (_e, cx) => this.resume(entry, cx), { kind: "solid", disabled: this.busy }))
        .when(!entry.unrecorded, (el) => el.child(button(t, "auto-here", rec.auto ? "Auto on" : "Auto off", (_e, cx) => this.setAuto(entry, !rec.auto, cx), { kind: "ghost" })))));
  }

  /** Claude Code or Codex running in the focused terminal with nothing on record, and no session found from its files. */
  unrecordedCard(t, entry) {
    return v_flex().gap(8).p(12).rounded(10).bg(t.raised).border_1().border_color(t.border)
      .child(h_flex().gap(8).items_center()
        .child(div().text_size(13.5).font_semibold().child(AGENTS[entry.live].name))
        .child(div().flex_1())
        .child(badge(t, "running")))
      .child(v_flex().gap(3).text_size(12).text_color(t.muted)
        .when(Boolean(entry.folder), (el) => el.child(div().truncate().child(tilde(entry.folder))))
        .child(div().text_color(t.dim).child("Revive has no record of this session yet, so it can't be forked or brought back. It is recorded the next time it starts (resuming it counts).")));
  }

  row(t, entry, i) {
    const { rec, state } = entry;
    const needs = NEEDS_YOU.has(state);
    const where = [entry.where ?? entry.address, rec.resumed ? `resumed ${ago(rec.resumed)}` : null].filter(Boolean).join(" · ");
    return v_flex().id(`row-${i}`).px(10).py(8).gap(5).rounded(9).cursor_pointer()
      .when(needs, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => run("pane.focus", { terminal: entry.address }))
      .child(h_flex().gap(6).items_center()
        .child(div().flex_none().text_size(12.5).font_medium().child(AGENTS[rec.agent]?.name ?? rec.agent))
        .when(rec.agent === "claude", (el) => el.child(profileChip(t, profileOf(rec, home()))))
        .child(div().min_w(0).truncate().text_size(10.5).text_color(t.dim).font_family(MONO).child(shortId(rec.session)))
        .child(div().flex_1())
        .child(badge(t, state)))
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(where))
        .when(!entry.unrecorded, (el) => el.child(button(t, `auto-${i}`, rec.auto ? "Auto on" : "Auto off", (_e, cx) => this.setAuto(entry, !rec.auto, cx), { kind: "ghost" })))
        .when(Boolean(entry.unrecorded), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("not remembered")))
        .when(needs, (el) => el.child(button(t, `resume-${i}`, "Resume", (_e, cx) => this.resume(entry, cx), { kind: "solid", disabled: this.busy }))));
  }

  setupLine(t) {
    const s = this.setup;
    if (!s) return div().text_size(11).text_color(t.dim).child("Checking the setup…");
    // A profile, and Codex, is listed only when its folder is there (null otherwise).
    const there = (key) => s.hooks?.[key] !== null && s.hooks?.[key] !== undefined;
    const profiles = PROFILES.filter((p) => there(p.key));
    const codex = there("codex");
    const ok = Boolean(s.shell) && profiles.every((p) => s.hooks[p.key]) && (!codex || s.hooks.codex);
    const part = (name, on) => h_flex().flex_none().gap(4).text_color(on ? t.muted : t.ansi1)
      .child(div().text_color(on ? t.ansi2 : t.ansi1).child(on ? "✓" : "✕"))
      .child(name);
    return h_flex().gap(10).items_center().flex_wrap().text_size(11)
      .children(profiles.map((p) => part(`${p.name} hooks`, s.hooks[p.key])))
      .when(codex, (el) => el.child(part("Codex hooks", s.hooks.codex)))
      .child(part("shell", Boolean(s.shell)))
      .child(div().flex_1())
      .when(!ok, (el) => el.child(button(t, "install", this.busy ? "Installing…" : "Install", (_e, cx) => this.install(cx), { kind: "solid", disabled: this.busy })));
  }

  render(cx) {
    const t = theme();
    // The focused terminal, live: a mod pane being focused keeps the last terminal.
    const now = focused()?.terminal ?? null;
    const shown = this.shown();
    if (now && now !== this.focus) { this.focus = now; if (shown) this.load(cx); }
    else if (shown && !this.fetching && Date.now() - this.loadedAt > REFRESH_MS) this.load(cx);

    const others = this.entries.filter((e) => e.rec && e.address !== this.focus);
    const needs = others.filter((e) => NEEDS_YOU.has(e.state));
    const rest = others.filter((e) => !NEEDS_YOU.has(e.state));
    return v_flex().id("revive").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border)
      .text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Revive"))
        .when(needs.length > 0, (el) => el.child(div().px(5).py(1).rounded(4).border_1().border_color(t.ansi3).text_size(10).text_color(t.ansi3)
          .child(`${needs.length} need${needs.length === 1 ? "s" : ""} you`)))
        .child(div().flex_1())
        .child(div().id("revive-refresh").size(26).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer().text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.load(cx))
          .child(this.fetching ? svg(`${CHROME}/spinner.svg`).size(13).spin(900) : svg(`${OWN}/refresh.svg`).size(13))))
      .child(v_flex().id("revive-scroll").flex_1().min_h(0).overflow_y_scrollbar().px(12).pb(12)
        .child(heading(t, "THIS TERMINAL"))
        .child(this.focusedCard(t))
        .when(needs.length > 0, (el) => el.child(heading(t, "NEED YOU")).child(v_flex().gap(4).children(needs.map((e, i) => this.row(t, e, `n${i}`)))))
        .when(rest.length > 0, (el) => el.child(heading(t, "OTHER SESSIONS")).child(v_flex().gap(4).children(rest.map((e, i) => this.row(t, e, `r${i}`)))))
        .when(!this.loading && others.length === 0, (el) => el.child(heading(t, "OTHER SESSIONS")).child(quiet(t, "No other sessions remembered."))))
      .when(Boolean(this.note), (el) => el.child(div().flex_none().mx(12).mb(8).p(8).rounded(6).bg(t.raised).text_size(11.5)
        .text_color(this.note.level === "error" ? t.ansi1 : t.muted).child(this.note.text)))
      .child(div().flex_none().px(14).py(10).border_t_1().border_color(t.border).child(this.setupLine(t)));
  }
}
