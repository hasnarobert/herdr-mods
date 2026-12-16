// Usage limits: both Claude Code accounts' limit windows in the status bar (personal ~/.claude and
// work ~/.claude-<work>), and one panel on hover: the details, and behind its options button the
// choice of what the bar shows. Drawn like the other panels: ui.js is the Review panel's.
//
// First on the bar, left of the limits, the Claude session in the focused terminal: its model,
// effort and context, as its own status line was given them (helpers/save-status.sh keeps them).
// Each opens a menu that types /model, /effort or /compact into that session as a person at its
// keyboard would (helpers/type-into.py), as its own prompt box takes them: model and effort also
// while Claude works, a compaction once it stops. Only that session changes: the default Claude
// saves for new sessions is put back.
//
// A Codex session gets the same control: its status line's state comes from Codex's status-line
// provider (~/.local/state/codex-statusline/<pid>.json), its models from Codex's own list, and its
// typist (helpers/codex-type.py) works Codex's /model picker with its "session" choice, at its
// prompt only. Its compaction is the plain one.
//
// From nozikov/herdr-usage-limits (MIT); NOTES.md says what differs. Data comes from small helpers
// that run the claude CLI itself (helpers/*.sh); this mod never reads a token. Everything below
// main.js is pure and tested.
import { View, div, image, svg } from "gpui-kit";
import { HoverCard, Popover, h_flex, v_flex } from "gpui-base";
import { exec, focused, theme, props, shared, setShared, appHome, home, agents, notify, readTextFile, watchFolder } from "herdr";
import { icon, iconButton, menuHeading } from "./ui.js";
import { PROVIDERS } from "./providers/index.js";
import { barModel, cardModel, chooseDensity, panelOnEnter } from "./lib/view.js";
import { effectivePrefs, isOnBar, isShown, toggleOnBar, toggleProvider, toggleShowBars, toggleShowResetTime, toggleWindow } from "./lib/prefs.js";
import { parseSession, sessionOnBar, sessionView } from "./lib/session.js";
import { nextState } from "./lib/state.js";
import { COMMANDS, TYPIST, blockedReason, controlView, controlWidth, effortLevels, modelColor, modelLabel, modelMenu, parseModels, parseStatus, statusIds, typistArgs, typistNote, typistResult } from "./lib/claude-session.js";
import { CODEX_TYPIST, codexBlockedReason, codexEffortFor, codexPids, codexTypistArgs, parseCodexModels, parseCodexStatus } from "./lib/codex-session.js";
import { tokens } from "./lib/format.js";

const MOD = "usage-limits";
const KEY_STATE = "usage-limits.state";
const KEY_PREFS = "usage-limits.prefs";
const KEY_REFRESH = "usage-limits.refresh";
const KEY_MODELS = "usage-limits.models"; // providerId ("codex" too) → { at, models }: what /model can switch to
const FETCH_EVERY = 5 * 60;       // s, installed providers
const MISSING_EVERY = 60 * 60;    // s, not-installed providers
const REFRESH_COOLDOWN = 30;      // s
const SESSION_EVERY = 10 * 1000;  // ms, at most this often on hover
const MODELS_EVERY = 3600;        // s, each account's model list (a launch or a rollout changes it)
const MODELS_RECHECK = 30;        // s, opening the model or effort menu asks again when the list is older
const CONTROL_EVERY = 15 * 1000;  // ms, which session the focused terminal runs; a fallback, as a new
                                  // session's first status line write (0.6 s in) looks at once
const AGENTS = { "claude-code": "claude" }; // Herdr's app name → session.sh
const BAR_W = 30;
const PANEL_W = 340;
const PANEL_BAR_W = 110;
const SESSION_BAR_W = 60;
const LEFT_W = 48;                // the time-left column in the panel
const PANEL_OPEN_DELAY = 350;     // ms, so passing over the bar doesn't flash it
const PANEL_CLOSE_DELAY = 300;    // ms, lets the pointer cross from the bar to the card

// What the Codex model and effort menus say they change.
const CODEX_NOTE = "Picked in Codex's own /model, for this session only: Codex's default for new sessions stays as it is.";

const now = () => Math.floor(Date.now() / 1000);
const states = () => shared(KEY_STATE) ?? {};
/** A profile's CLAUDE_CONFIG_DIR. */
const profileDir = (p) => `${home()}/${p.configDir}`;
/** Where helpers/save-status.sh keeps what each session's status line was given. */
const statusDir = () => `${home()}/.local/state/claude-statusline`;
/** Codex: where its status-line provider keeps each Codex process's state, and its model list. */
const CODEX = "codex"; // its provider's id
const claudes = () => PROVIDERS.filter((p) => p.agent === "claude");
const codexDir = () => `${home()}/.local/state/codex-statusline`;
const codexModelsFile = () => `${home()}/.codex/models_cache.json`;

function levelColor(level, t) {
  if (level === "hot") return t.ansi1 ?? t.blocked;
  if (level === "warn") return t.ansi3 ?? t.done;
  return t.ansi2 ?? t.working;
}

const textColor = (level, text, t) => (level === "ok" ? (text === "—" ? t.dim : t.foreground) : levelColor(level, t));

// A limit's number always wears its level, green included; session numbers don't.
const limitColor = (level, text, t) => (text === "—" ? t.dim : levelColor(level, t));

function usageBar(width, fill, tick, color, t) {
  return div().relative().w(width).h(4).rounded(2).bg(t.border).flex_none()
    .child(div().absolute().left(0).top(0).h(4).rounded(2).w(Math.round(width * fill)).bg(color))
    .when(tick != null, (b) => b.child(div().absolute().top(-2).left(Math.round(width * tick)).w(1).h(8).bg(t.foreground).opacity(0.75)));
}

export default class UsageLimits extends View {
  init(_props, cx) {
    this.width = 0;
    this.panel = "limits"; // or "settings"
    this.leftAt = null;    // ms, when the pointer left the bar and the panel
    this.terminal = null;  // the focused terminal the session below belongs to
    this.session = null;   // { data: Session, title, profile } or null
    this.sessionAt = 0;    // ms, last session read
    this.sessionBusy = false;
    this.lastFetch = {};   // providerId → epoch s of last attempt
    this.busy = {};        // providerId → fetch in flight
    this.seenRefresh = shared(KEY_REFRESH) ?? 0;
    this.control = null;   // { terminal, providerId, sessionId, status|null } of the focused Claude session
    this.controlBusy = false;
    this.controlAgain = false; // asked to look again while looking
    this.statusSeen = new Set(); // sessions whose status line has written since the mod started
    this.codexSeen = new Set();  // Codex processes whose state has been written since then
    this.menu = null;      // the open menu: "ul-model", "ul-effort" or "ul-context"
    this.modelsBusy = {};  // providerId → model list being asked for
    this.tick(cx, true);
    cx.timer.every(60 * 1000, (cx) => this.tick(cx, false));
    cx.timer.every(CONTROL_EVERY, (cx) => this.resolveControl(cx));
    this.watchStatus(cx);
    this.watchCodex(cx);
  }

  // Fetch whatever is due, then redraw (countdowns and pace move every minute).
  tick(cx, force) {
    const st = states();
    for (const p of PROVIDERS) {
      const every = st[p.id]?.installed === false ? MISSING_EVERY : FETCH_EVERY;
      if (force || now() - (this.lastFetch[p.id] ?? 0) >= every) this.fetch(p, cx);
      if (st[p.id]?.installed !== false && now() - ((shared(KEY_MODELS) ?? {})[p.id]?.at ?? 0) >= MODELS_EVERY) this.fetchModels(p, cx);
    }
    this.readSession(cx);
    cx.notify();
  }

  // One account: the claude CLI started with that profile's config folder answers for it.
  fetch(p, cx) {
    if (this.busy[p.id]) return;
    this.busy[p.id] = true;
    this.lastFetch[p.id] = now();
    cx.spawn(async (cx) => {
      let next;
      const prev = states()[p.id] ?? { report: null, lastGood: null, installed: null };
      try {
        const helper = `${appHome()}/mods/${MOD}/${p.helper}`;
        const r = await exec(p.program ?? "sh", p.program === "python3" ? ["-I", helper, profileDir(p)] : [helper, profileDir(p)]);
        next = r.code === 127 ? nextState(prev, null, false) : nextState(prev, p.parse(r.stdout, now()), true);
      } catch (e) {
        next = { ...prev, report: { status: "error", message: String(e?.message ?? e), plan: null, observedAt: now(), source: p.helper, windows: [] } };
      }
      this.busy[p.id] = false;
      setShared(KEY_STATE, { ...states(), [p.id]: next });
      cx.notify();
    });
  }

  // What /model can switch to on this account (its CLI's initialize reply); Codex's from the list
  // Codex keeps itself, so no program starts for it.
  fetchModels(p, cx) {
    if (this.modelsBusy[p.id]) return;
    this.modelsBusy[p.id] = true;
    cx.spawn(async (cx) => {
      try {
        let models;
        if (p.id === CODEX) models = parseCodexModels(await readTextFile(codexModelsFile()));
        else {
          const r = await exec("sh", [`${appHome()}/mods/${MOD}/helpers/claude-request.sh`, profileDir(p), "initialize"]);
          models = r.code === 0 ? parseModels(r.stdout) : null;
        }
        if (models) setShared(KEY_MODELS, { ...(shared(KEY_MODELS) ?? {}), [p.id]: { at: now(), models } });
      } catch {
        // tried again at the next minute's tick
      }
      this.modelsBusy[p.id] = false;
      cx.notify();
    });
  }

  // The focused terminal → its foreground process → the session it runs, in whichever profile →
  // what that session's status line was last given. The process's session file in a profile is what
  // says it's Claude, so a session shows before Herdr reports the agent. The session is kept even
  // before its status line has written (status null), so its first write shows at once; until then
  // the bar shows nothing. A Codex is found by its process's state file (or Herdr saying it's Codex).
  resolveControl(cx) {
    if (this.controlBusy) {
      this.controlAgain = true; // what this look finds may already be out of date
      return;
    }
    const terminal = this.terminal;
    if (!terminal) {
      this.control = null;
      return;
    }
    this.controlBusy = true;
    cx.spawn(async (cx) => {
      let next = null;
      try {
        const info = JSON.parse((await exec("hc", ["get", terminal])).stdout);
        const pid = info.foreground?.pid;
        if (pid) {
          for (const p of claudes()) {
            const own = await readTextFile(`${profileDir(p)}/sessions/${pid}.json`);
            const sessionId = own ? JSON.parse(own).sessionId : null;
            if (!sessionId) continue;
            const status = parseStatus(await readTextFile(`${statusDir()}/${sessionId}.json`));
            next = { terminal, providerId: p.id, sessionId, status };
            break;
          }
          if (!next) {
            const status = parseCodexStatus(await readTextFile(`${codexDir()}/${pid}.json`));
            if (status || info.status?.app === "codex") next = { terminal, providerId: CODEX, sessionId: `codex-${pid}`, pid, status };
          }
        }
      } catch {
        next = null;
      } finally {
        this.controlBusy = false;
      }
      if (terminal !== this.terminal || this.controlAgain) { // focus moved on, or a session started, meanwhile
        this.controlAgain = false;
        return this.resolveControl(cx);
      }
      if (next?.pid) this.codexSeen.add(next.pid);
      else if (next) this.statusSeen.add(next.sessionId); // its writes re-read it, nothing more
      this.control = next;
      cx.notify();
    });
  }

  // A status line wrote. A session's first write (a Claude started, or a /clear) looks at the
  // focused terminal again, so a new session shows at once; a known session's write re-reads the
  // focused one's (a model or effort change shows at once). Idle sessions rewrite every 10 s, and
  // those cost nothing.
  watchStatus(cx) {
    cx.spawn(async (cx) => {
      await exec("mkdir", ["-p", statusDir()]).catch(() => null);
      for (;;) {
        let ids;
        try {
          ids = statusIds(await watchFolder(statusDir()), statusDir());
        } catch {
          return; // no watching: the 15 s re-read still follows it
        }
        const fresh = ids === null || ids.some((id) => !this.statusSeen.has(id));
        for (const id of ids ?? []) this.statusSeen.add(id);
        if (fresh) {
          this.resolveControl(cx);
          continue;
        }
        const c = this.control;
        if (!c || !ids.includes(c.sessionId)) continue;
        const status = parseStatus(await readTextFile(`${statusDir()}/${c.sessionId}.json`).catch(() => null));
        if (status && this.control === c) {
          this.control = { ...c, status };
          cx.notify();
        }
      }
    });
  }

  // Codex's provider wrote a Codex process's state. A process not seen yet (a Codex started) looks at
  // the focused terminal again; the focused Codex's own write re-reads it. Codex rewrites only when
  // something changed, so a model or effort change shows at once.
  watchCodex(cx) {
    cx.spawn(async (cx) => {
      await exec("mkdir", ["-p", codexDir()]).catch(() => null);
      for (;;) {
        let pids;
        try {
          pids = codexPids(await watchFolder(codexDir()), codexDir());
        } catch {
          return; // no watching: the 15 s re-read still follows it
        }
        const fresh = pids === null || pids.some((pid) => !this.codexSeen.has(pid));
        for (const pid of pids ?? []) this.codexSeen.add(pid);
        if (fresh) {
          this.resolveControl(cx);
          continue;
        }
        const c = this.control;
        if (c?.providerId !== CODEX || !pids.includes(c.pid)) continue;
        const status = parseCodexStatus(await readTextFile(`${codexDir()}/${c.pid}.json`).catch(() => null));
        if (status && this.control === c) {
          this.control = { ...c, status };
          cx.notify();
        }
      }
    });
  }

  // Types a command into the focused session as a person at its keyboard would, right away
  // (helpers/type-into.py; its docstring says how): a draft in the box is stashed first (Claude
  // brings it back), a model switch's own question is answered for that model, and the default
  // Claude saves for new sessions is put back, so only this session changes. A note says why not.
  send(text, cx, confirm = null, kind = "switch") {
    this.menu = null;
    const c = this.control;
    if (!c?.terminal || this.typing) return;
    const provider = PROVIDERS.find((p) => p.id === c.providerId);
    const settings = kind === "switch" && provider ? `${profileDir(provider)}/settings.json` : null;
    this.runTypist(typistArgs(`${appHome()}/mods/${MOD}/${TYPIST}`, { terminal: c.terminal, text, kind, confirm, settings }), "Claude", cx);
  }

  // The same for a Codex session: its own /model picker, its "session" choice, its plain /compact
  // (helpers/codex-type.py; its docstring says how).
  sendCodex(cx, kind, model = null, effort = null) {
    this.menu = null;
    const c = this.control;
    if (!c?.terminal || this.typing) return;
    this.runTypist(codexTypistArgs(`${appHome()}/mods/${MOD}/${CODEX_TYPIST}`, { terminal: c.terminal, kind, model, effort }), "Codex", cx);
  }

  runTypist(args, agent, cx) {
    this.typing = true;
    cx.spawn(async (cx) => {
      const ran = await exec("python3", args).catch((e) => ({ code: 1, stdout: "", stderr: String(e?.message ?? e) }));
      this.typing = false;
      const note = typistNote(typistResult(ran), agent);
      if (note) notify({ ...note, timeout: note.level === "error" ? 8000 : 5000 });
      cx.notify();
    });
  }

  // Terminal → its agent's process → that process's session, in whichever profile runs it. Any
  // step failing means no block at all: another session's numbers would be worse than none.
  readSession(cx) {
    if (this.sessionBusy) return; // a hung hc mustn't pile up; it re-reads below if focus moved
    const terminal = this.terminal;
    this.sessionAt = Date.now();
    if (!terminal) {
      this.session = null;
      return;
    }
    this.sessionBusy = true;
    cx.spawn(async (cx) => {
      let next = null;
      try {
        const info = JSON.parse((await exec("hc", ["get", terminal])).stdout);
        const app = AGENTS[info.status?.app];
        const pid = info.foreground?.pid;
        if (app && pid) {
          const r = await exec("sh", [`${appHome()}/mods/${MOD}/helpers/session.sh`, app, String(pid), ...claudes().map(profileDir)]);
          const data = r.code === 0 ? parseSession(r.stdout, app) : null;
          const profile = claudes().find((p) => profileDir(p) === data?.config)?.name ?? null;
          if (data) next = { data, title: (info.cwd ?? "").split("/").pop(), profile };
        }
      } catch {
        next = null;
      } finally {
        this.sessionBusy = false;
      }
      if (terminal !== this.terminal) {
        this.readSession(cx); // focus moved on while this was reading
        return;
      }
      this.session = next;
      cx.notify();
    });
  }

  cooling() {
    return now() - Math.floor((shared(KEY_REFRESH) ?? 0) / 1000) < REFRESH_COOLDOWN;
  }

  refresh(cx) {
    if (!this.cooling()) setShared(KEY_REFRESH, Date.now());
    cx.notify();
  }

  // Herdr's props come from props(), not init's first argument (shipped mods ignore it too).
  prefs() {
    return effectivePrefs(shared(KEY_PREFS), props());
  }

  hover(on, cx) {
    if (!on) {
      this.leftAt = Date.now();
      return;
    }
    this.panel = panelOnEnter(this.panel, this.leftAt, Date.now(), PANEL_CLOSE_DELAY);
    this.leftAt = null;
    if (Date.now() - this.sessionAt >= SESSION_EVERY) this.readSession(cx);
    cx.notify();
  }

  show(panel, cx) {
    this.panel = panel;
    cx.notify();
  }

  // ---------- status bar: drawn like workspace-status beside it ----------

  // A count (Codex's tokens) has no bar, and isn't a limit: a plain number, red at its cap.
  segment(s, density, t) {
    const color = levelColor(s.level, t);
    const count = s.fill == null;
    return h_flex().gap(5).items_center().flex_none()
      .when(density < 2, (e) => e.child(div().text_size(10.5).text_color(t.dim).child(s.short)))
      .when(density === 0 && !count, (e) => e.child(usageBar(BAR_W, s.fill, s.tick, color, t)))
      .child(div().whitespace_nowrap().text_color(count ? textColor(s.level, s.text, t) : limitColor(s.level, s.text, t)).child(density === 3 ? s.brief : s.text));
  }

  renderBar(cx) {
    const t = theme();
    const st = states();
    const prefs = this.prefs();
    const model = barModel(st, prefs, now());
    const numbers = sessionOnBar(this.session?.data, prefs);
    const numbersWidth = numbers.reduce((w, n) => w + 7 * n.text.length + 14, numbers.length ? 14 : 0);
    const control = controlView(this.control?.status);
    const density = chooseDensity(model, this.width ? this.width - 28 - numbersWidth - controlWidth(control) : Infinity, prefs.showBars);
    const root = h_flex().id("root").size_full().px(14).gap(14).items_center().justify_start().overflow_hidden()
      .bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .on_size_change((size, cx) => { this.width = size.width; cx.notify(); });
    // Only the limits themselves open the panel, not the empty rest of the block.
    const content = h_flex().id("ul-content").gap(14).items_center().flex_none().on_hover((on, cx) => this.hover(on, cx));
    if (numbers.length) {
      content.child(h_flex().gap(10).items_center().flex_none()
        .children(numbers.map((n) => div().whitespace_nowrap().text_color(textColor(n.level, n.text, t)).child(n.text))));
      if (!model.empty) content.child(div().w(1).h(14).bg(t.border).flex_none());
    }
    if (model.empty) content.child(div().id("ul-empty").child(svg(icon("gauge")).size(14)));
    model.groups.forEach((g, i) => {
      if (i > 0) content.child(div().w(1).h(14).bg(t.border).flex_none());
      // Both accounts are Claude, so each says whose it is after the icon.
      content.child(
        h_flex().id(`ul-${g.providerId}`).gap(density === 0 ? 10 : 8).items_center().flex_none()
          .opacity(g.dim ? 0.55 : 1)
          .child(h_flex().gap(5).items_center().flex_none()
            .child(image(g.icon).size(13))
            .child(div().whitespace_nowrap().child(g.name)))
          .when(g.mark != null, (e) => e.child(div().text_color(t.dim).child(g.mark)))
          .children(g.segments.map((s) => this.segment(s, density, t))));
    });
    const panel = cardModel(st, now());
    // With no CLI installed there are no limits to show, so settings are all there is.
    const body = this.panel === "settings" || panel.empty ? this.settings(!panel.empty, t) : this.limits(panel, t);
    // The focused session first (the bar's far left), apart from the limits: hovering it doesn't
    // open their panel.
    if (control) root.child(this.renderControl(control, t)).child(div().w(1).h(14).bg(t.border).flex_none());
    return root.child(HoverCard.new("ul-panel").anchor("bottom_left").open_delay(PANEL_OPEN_DELAY).close_delay(PANEL_CLOSE_DELAY)
      .trigger(content)
      .content(body));
  }

  // ---------- the panel: a card like the other panels, with Linear's title row ----------

  card(t) {
    return v_flex().id("ul-panel-body").w(PANEL_W).rounded(10).overflow_hidden().bg(t.popover).border_1().border_color(t.border).shadow_lg()
      .text_size(13).text_color(t.foreground)
      .on_hover((on, cx) => this.hover(on, cx));
  }

  titleRow(t) {
    return h_flex().id("ul-title").h(42).flex_none().gap(6).items_center().border_b(1).border_color(t.border);
  }

  // ---------- panel: limits ----------

  cardRow(r, providerId, t) {
    return v_flex().gap(3)
      .child(h_flex().id(`ul-row-${providerId}-${r.id}`).gap(8).items_center().text_size(12)
        .when(r.hint != null, (e) => e.tooltip(r.hint))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(r.long))
        .when(r.fill != null, (e) => e.child(usageBar(PANEL_BAR_W, r.fill, r.tick, levelColor(r.level, t), t)))
        .child(div().w(36).flex_none().flex().justify_end().whitespace_nowrap().text_color(r.fill == null ? textColor(r.level, r.percent, t) : limitColor(r.level, r.percent, t)).child(r.percent))
        .child(div().w(LEFT_W).flex_none().flex().justify_end().whitespace_nowrap().text_size(11).text_color(t.dim).child(r.left)))
      .when(r.detail !== "", (e) => e.child(div().text_size(11).text_color(t.dim).truncate().child(r.detail)));
  }

  cardGroup(g, last, t) {
    return v_flex().id(`ul-group-${g.providerId}`).px(14).py(10).gap(8)
      .when(!last, (e) => e.border_b(1).border_color(t.border))
      .child(h_flex().gap(6).items_center().text_size(12)
        .child(image(g.icon).size(13).flex_none())
        .child(div().flex_none().font_semibold().child(g.name))
        .when(g.plan != null, (e) => e.child(div().h(16).px(6).flex_none().flex().items_center().rounded(8).bg(t.selected).text_size(10).text_color(t.muted).child(g.plan)))
        .child(div().flex_1())
        .child(div().min_w(0).truncate().text_size(11).text_color(g.failed ? levelColor("hot", t) : t.dim).child(g.status)))
      .when(g.age != null, (e) => e.child(div().text_size(11).text_color(t.dim).child(g.age)))
      .child(v_flex().gap(6).opacity(g.dim ? 0.55 : 1).children(g.rows.map((r) => this.cardRow(r, g.providerId, t))));
  }

  sessionBlock(v, t) {
    const stats = [v.context.detail, v.calls, v.compactions, v.last].filter(Boolean).join(" · ");
    const where = [v.profile, v.title].filter(Boolean).join(" · ");
    return v_flex().id("ul-session").px(14).py(10).gap(4).border_b(1).border_color(t.border)
      .child(h_flex().gap(6).items_center().text_size(12)
        .child(div().flex_none().font_semibold().child("This session"))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(where))
        .when(v.context.fill != null, (r) => r.child(usageBar(SESSION_BAR_W, v.context.fill, null, levelColor(v.context.level, t), t)))
        .child(div().flex_none().whitespace_nowrap().text_color(textColor(v.context.level, v.context.text, t)).child(`ctx ${v.context.text}`)))
      .child(div().text_size(11).text_color(t.dim).child(stats));
  }

  limits(model, t) {
    const loading = PROVIDERS.some((p) => this.busy[p.id]);
    const cooling = this.cooling();
    const body = this.card(t)
      .child(this.titleRow(t).pl(14).pr(8)
        .child(div().flex_none().font_semibold().child("Usage limits"))
        .child(div().flex_1())
        .child(iconButton("ul-refresh", loading ? "spinner" : "refresh", t, (_e, cx) => this.refresh(cx),
          { enabled: loading || !cooling, spin: loading, tooltip: loading ? "Reading…" : cooling ? "Read a moment ago" : "Read now" }))
        .child(iconButton("ul-settings", "sliders", t, (_e, cx) => this.show("settings", cx), { tooltip: "What the bar shows", size: 14 })));
    const session = sessionView(this.session?.data, this.session?.title, this.session?.profile);
    if (session) body.child(this.sessionBlock(session, t));
    model.groups.forEach((g, i) => body.child(this.cardGroup(g, i === model.groups.length - 1, t)));
    return body;
  }

  // ---------- panel: what the bar shows (the Files panel's view-options rows) ----------

  option(id, label, on, act, t, { enabled = true, indent = 0, extra = null } = {}) {
    return h_flex().id(id).h(28).flex_none().pl(8 + indent).pr(8).gap(8).items_center().rounded(6).text_size(12.5)
      .text_color(enabled ? t.foreground : t.dim)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { act(cx); cx.notify(); }))
      .children(label)
      .when(extra != null, (el) => el.child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(extra)))
      .child(div().flex_1())
      .when(on, (el) => el.child(svg(icon("check")).size(12).flex_none().text_color(t.accent)));
  }

  settings(canGoBack, t) {
    const prefs = this.prefs();
    const st = states();
    const save = (p) => setShared(KEY_PREFS, p);
    const list = v_flex().p(4).gap(1).child(menuHeading("Limits", t));
    for (const p of PROVIDERS) {
      const s = st[p.id] ?? {};
      const on = isShown(prefs, p.id);
      const reason = s.installed === false ? p.missing : s.report && s.report.status !== "ok" ? s.report.message : null;
      list.child(this.option(`p-${p.id}`, [image(p.icon).size(13).flex_none(), div().flex_none().child(p.name)], on,
        () => save(toggleProvider(this.prefs(), p.id)), t, { extra: reason }));
      const windows = (s.report?.status === "ok" ? s.report : s.lastGood)?.windows ?? [];
      for (const w of windows) {
        list.child(this.option(`w-${p.id}-${w.id}`, [div().min_w(0).truncate().child(w.long)], on && isShown(prefs, p.id, w.id),
          () => save(toggleWindow(this.prefs(), p.id, w.id)), t, { enabled: on, indent: 21 }));
      }
    }
    list.child(menuHeading("Display", t))
      .child(this.option("opt-reset-time", ["Always show time to reset"], prefs.showResetTime, () => save(toggleShowResetTime(this.prefs())), t))
      .child(this.option("opt-bars", ["Show bars"], prefs.showBars, () => save(toggleShowBars(this.prefs())), t))
      .child(menuHeading("This session", t))
      .children(["Context", "Calls", "Compactions"].map((name) => {
        const row = name.toLowerCase();
        return this.option(`s-${row}`, [name], isOnBar(prefs, row), () => save(toggleOnBar(this.prefs(), row)), t);
      }))
      .child(div().px(8).pt(8).pb(6).text_size(11).text_color(t.dim)
        .child("Only the bar changes: this panel always shows everything. Read every 5 minutes with each profile's claude CLI, Codex's tokens from its session logs on this machine; session numbers from Claude's log."));
    return this.card(t)
      .child(this.titleRow(t).pl(canGoBack ? 8 : 14).pr(14)
        .when(canGoBack, (e) => e.child(iconButton("ul-back", "chevron-left", t, (_e, cx) => this.show("limits", cx), { tooltip: "Back to the limits", size: 14 })))
        .child(div().flex_none().font_semibold().child("What the bar shows")))
      .child(list);
  }

  // ---------- the focused Claude session: model, effort, context, each a menu ----------

  renderControl(c, t) {
    const account = PROVIDERS.find((p) => p.id === this.control?.providerId)?.name;
    const who = this.codex() ? "The Codex session in the focused terminal" : `The Claude session in the focused terminal${account ? ` · ${account} account` : ""}`;
    const dot = (n) => div().id(`ul-sep-${n}`).size(3).rounded(2).bg(t.dim).flex_none();
    return h_flex().id("ul-control").gap(3).items_center().flex_none()
      .child(div().id("ul-session-icon").h(20).pr(3).flex().items_center().flex_none()
        .tooltip(who)
        .child(svg(icon("square-terminal")).size(13).text_color(t.muted)))
      .child(this.menuButton("ul-model", c.model, c.modelColor ?? t.muted, () => this.modelMenu(t), t))
      .when(c.effort != null, (e) => e.child(dot(1)).child(this.menuButton("ul-effort", c.effort, t.muted, () => this.effortMenu(t), t)))
      .child(dot(c.effort != null ? 2 : 1))
      .child(this.menuButton("ul-context", this.contextLabel(c, t), c.context === "ctx —" ? t.dim : levelColor(c.level, t), () => this.contextMenu(t), t));
  }

  // "ctx" quiet, as the limits' "5h" label (the user's call); the percent takes the button's colour.
  contextLabel(c, t) {
    return h_flex().gap(5).items_center()
      .child(div().text_size(10.5).text_color(t.dim).child("ctx"))
      .child(div().child(c.context.replace(/^ctx /, "")));
  }

  // A part of the control: a quiet button on the bar that opens its menu above it.
  menuButton(id, label, color, menu, t) {
    const open = this.menu === id;
    const face = div().id(`${id}-face`).h(20).px(6).flex().items_center().rounded(5).whitespace_nowrap().cursor_pointer()
      .text_color(open ? t.foreground : color).when(open, (el) => el.bg(t.hover))
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .child(label);
    return Popover.new(id).anchor("bottom_left").open(open)
      .on_open_change((o, cx) => {
        this.menu = o ? id : this.menu === id ? null : this.menu;
        if (o && id !== "ul-context") this.recheckModels(cx);
        cx.notify();
      })
      .trigger(face)
      .content(open ? menu() : div());
  }

  // The model and effort menus come from the session's account's model list: opening one asks the
  // account again when the list is over 30 s old, and the open menu follows the answer. A launch or
  // a rollout shows on the next opening, not up to an hour later.
  recheckModels(cx) {
    const p = PROVIDERS.find((x) => x.id === this.control?.providerId);
    if (p && now() - ((shared(KEY_MODELS) ?? {})[p.id]?.at ?? 0) >= MODELS_RECHECK) this.fetchModels(p, cx);
  }

  // Why this menu can't type now (null: it can), from the session's agent status.
  why(kind) {
    const status = agents().find((a) => a.address === this.control?.terminal)?.status;
    return this.codex() ? codexBlockedReason(status, kind) : blockedReason(status, kind);
  }

  codex() {
    return this.control?.providerId === CODEX;
  }

  // ---- the menus: cards like the limits panel, a title row, sections between lines ----

  menuCard(id, width, t) {
    return v_flex().id(id).w(width).rounded(10).overflow_hidden().bg(t.popover).border_1().border_color(t.border).shadow_lg()
      .text_size(13).text_color(t.foreground);
  }

  menuTitle(id, title, detail, t) {
    return h_flex().id(id).h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .child(div().flex_none().font_semibold().child(title))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(detail));
  }

  menuSection(id, t, line = false) {
    return v_flex().id(id).p(4).gap(1).when(line, (e) => e.border_t(1).border_color(t.border));
  }

  menuNote(id, note, t) {
    return div().id(id).px(14).py(10).border_t(1).border_color(t.border).text_size(11).text_color(t.dim).child(note);
  }

  // A choice with what it does on a line of its own (the two compactions).
  choice(id, title, detail, act, t, enabled) {
    return v_flex().id(id).px(10).py(7).gap(2).rounded(6)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { act(cx); cx.notify(); }))
      .child(div().text_size(12.5).text_color(enabled ? t.foreground : t.dim).child(title))
      .child(div().text_size(11).text_color(t.dim).child(detail));
  }

  modelMenu(t) {
    const c = this.control, why = this.why("switch"), codex = this.codex();
    const account = codex ? "Codex" : `${PROVIDERS.find((p) => p.id === c.providerId)?.name ?? "Claude"} account`;
    const models = (shared(KEY_MODELS) ?? {})[c.providerId]?.models ?? null;
    const { main, older } = modelMenu(models, c.status.modelId);
    // Each name in its family's colour, as on the bar and the Spaces cards; dim with the rest while
    // nothing can be picked.
    const name = (m) => div().flex_none().when(!why && modelColor(m.name) != null, (el) => el.text_color(modelColor(m.name))).child(modelLabel(m.name));
    const row = (m) => this.option(`m-${m.value}`, [name(m)], m.current,
      (cx) => (m.current ? this.close(cx) : codex ? this.sendCodex(cx, "switch", m.name, codexEffortFor(models, m.name, c.status.effort))
        : this.send(COMMANDS.model(m.value), cx, m.name, "switch")), t, { enabled: !why, extra: m.description });
    return this.menuCard("ul-model-menu", 340, t)
      .child(this.menuTitle("ul-model-title", "Model", account, t))
      .child(this.menuSection("ul-model-current", t)
        .when(!models, (e) => e.child(div().px(8).py(6).text_size(11).text_color(t.dim).child(codex ? "Reading Codex's model list…" : "Asking Claude which models it offers…")))
        .children(main.map(row)))
      .when(older.length > 0, (e) => e.child(this.menuSection("ul-model-older", t, true).child(menuHeading("Older", t)).children(older.map(row))))
      .child(this.menuNote("ul-model-note", why ?? (codex ? CODEX_NOTE : "Switching re-reads the conversation with the new model, from Claude's next response. Only this session changes: the default Claude saves for new sessions is put back."), t));
  }

  effortMenu(t) {
    const c = this.control, why = this.why("switch"), codex = this.codex();
    const models = (shared(KEY_MODELS) ?? {})[c.providerId]?.models ?? null;
    return this.menuCard("ul-effort-menu", 240, t)
      .child(this.menuTitle("ul-effort-title", "Effort", modelLabel(c.status.model), t))
      .child(this.menuSection("ul-effort-levels", t)
        .children(effortLevels(models, c.status.modelId, c.status.effort).map((e) => this.option(`e-${e.level}`, [e.level], e.current,
          (cx) => (e.current ? this.close(cx) : codex ? this.sendCodex(cx, "switch", c.status.model, e.level)
            : this.send(COMMANDS.effort(e.level), cx, null, "switch")), t, { enabled: !why }))))
      .child(this.menuNote("ul-effort-note", why ?? (codex ? CODEX_NOTE : "From Claude's next request. Only this session changes: this model's default for new sessions stays as it was."), t));
  }

  contextMenu(t) {
    const c = this.control, why = this.why("compact"), st = c.status;
    const known = st.context != null;
    const size = st.contextTokens != null && st.contextSize ? `${tokens(st.contextTokens)} of ${tokens(st.contextSize)}` : "";
    const color = known ? levelColor(controlView(st).level, t) : t.dim;
    return this.menuCard("ul-context-menu", 340, t)
      .child(this.menuTitle("ul-context-title", "Context", size, t)
        .when(known, (e) => e.child(usageBar(SESSION_BAR_W, Math.min(1, st.context / 100), null, color, t)))
        .child(div().flex_none().text_size(12).text_color(color).child(known ? `${st.context}%` : "not known yet")))
      .child(this.codex()
        ? this.menuSection("ul-context-actions", t)
          .child(this.choice("c-compact", "Compact", "Summarize the whole conversation (/compact)", (cx) => this.sendCodex(cx, "compact"), t, !why))
        : this.menuSection("ul-context-actions", t)
          .child(this.choice("c-compact", "Compact", "Summarize the whole conversation (/compact)", (cx) => this.send(COMMANDS.compact(), cx, null, "compact"), t, !why))
          .child(this.choice("c-keep", "Compact, keep the work", "Keep the goal, decisions, the problem and its fix; drop tool calls and dead ends", (cx) => this.send(COMMANDS.compactKeep(), cx, null, "compact"), t, !why)))
      .when(Boolean(why), (e) => e.child(this.menuNote("ul-context-note", why, t)));
  }

  close(cx) {
    this.menu = null;
    cx.notify();
  }

  render(cx) {
    const terminal = focused()?.terminal ?? null;
    if (terminal !== this.terminal) {
      this.terminal = terminal;
      this.session = null;
      this.control = null;
      this.menu = null;
      this.readSession(cx);
      this.resolveControl(cx);
    }
    const asked = shared(KEY_REFRESH) ?? 0;
    if (asked !== this.seenRefresh) {
      this.seenRefresh = asked;
      for (const p of PROVIDERS) this.fetch(p, cx);
    }
    return this.renderBar(cx);
  }
}
