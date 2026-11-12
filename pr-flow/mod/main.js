// PR Flow (github.com/jjangsky/herdr-pr-flow 0.5.0, MIT), with local changes:
// - Three copies, by `props.screen`: the panel (the `prs` block of the right panel's stack in
//   layouts/main-navigation.json, opened by the PRs button in tabs-run), the viewer pane, and
//   "watch": an invisible floating block (it renders nothing) that keeps checking while the
//   panel is hidden or was never opened. Copies don't share module state, so only one checks
//   GitHub at a time (`checking`): the panel while it shows, the watcher otherwise. They share
//   the list of PRs (shared "pr-flow.tracked"), and the one checking writes what needs you
//   (shared "pr-flow.attention", local.js) for the PRs button's dot.
// - Your open PRs in every repo an agent is in (tracker.js discoverRepo), and with `mine`
//   everywhere; Refresh also looks for new PRs (tracker.force).
// - A Linear key in the PR title or branch (OPS-1684; only the team keys of the workspace the
//   `linear` CLI is logged in to) is a button that opens the Linear panel at that issue
//   (shared "linear.open", read by mods/linear).
// - The Spaces sidebar's agent cards open a PR's details here (shared "pr-flow.open", see
//   openRequested).
// - Opening the panel shows the PR of the branch the focused terminal is on, else the list; Back
//   still goes to the list. Switching to another tab or space while it shows does the same for
//   that one (noteOpen, here.js associatedPr; 2026-11-12).
// - Ctrl+Enter sends a diff comment on Linux (Super+Enter is Omarchy's terminal key).
// - Under the review step: Copilot's latest review (verdict, open issues by severity), a button
//   that asks Copilot to review again, and one that sends the PR's Claude session (the agent on
//   its branch) a prompt to address the comments (reviewExtras, local.js addressPrompt).
// - Under a failed CI step: Fix CI, which sends that session a prompt to find why and fix it
//   (ciExtras, local.js ciFixPrompt). Under Behind base: Update branch, which sends it a prompt to
//   merge the base in and resolve the conflicts (updateExtras, local.js updatePrompt; 2026-11-11).
//   In a Merge section of its own under Progress (mergeSection): GitHub's merge button, its arrow
//   choosing a merge commit, squash or rebase (those the repo allows, remembered per repo),
//   then Confirm, which merges the commit shown (mergeControl). On a PR that isn't ready but
//   has no conflicts, when you may bypass what blocks it (gh.js canBypass), GitHub's own box:
//   "Merge without waiting for requirements to be met (bypass rules)"; ticked, the button turns
//   red and Confirm merges with --admin (2026-11-11).
// It writes to GitHub only when you send a diff comment, ask Copilot for a review or confirm a
// merge (upstream's own `merge` prop stays unset), and types into a session only when you
// press Address comments, Fix CI or Update branch.
//
// PR Flow: every PR your agents opened and where it is. A side panel with a list; a PR opens
// in the same panel. It only reads: nothing here writes to GitHub or sends to an agent.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, TextView, v_virtual_list, TextareaState, Textarea, Popover } from "gpui-base";
import { agents, panes, spaces, focused, exec, run, theme, props, settings, shared, setShared, nextCommand, layout, hc, notify, window as appWindow } from "herdr";
import { MERGE_METHODS, createGh, parseRemote, runIdFromUrl } from "./gh.js";
import { createTracker } from "./tracker.js";
import { translator, relative, effectiveLang } from "./i18n.js";
import { facts, steps, openThreads, logTail, flowLine, flowRows, jobSteps, issueState, issueLabel } from "./present.js";
import { associatedPr, focusFolder, inRepo, parseHead } from "./here.js";
import { parseDiff, commentTarget, withComments } from "./diff.js";
import { parseDuration, sanitize } from "./text.js";
import { LINEAR_TEAMS, linearKey, attention, copilotReview, addressPrompt, failedChecks, withSteps, ciFixPrompt, isBehind, updatePrompt, mergeOptions, mergeChoice } from "./local.js";

const MOD = "pr-flow";
const VIEW_KEY = "pr-flow.view";
const LANG_KEY = "pr-flow.lang";
const TICK_MS = 5000;
const FILES_FOLD_AT = 10; // more changed files than this start folded
// Local changes (see the header).
const TRACKED_KEY = "pr-flow.tracked", ATTENTION_KEY = "pr-flow.attention", LINEAR_OPEN = "linear.open";
// { url, at }: an agent card's PR row in the Spaces sidebar (mods/herdr-spaces-navigation) asks
// for that PR's details (openRequested). Local addition, 2026-11-08.
const OPEN_KEY = "pr-flow.open";
const TEAMS_MS = 6 * 3_600_000; // the Linear team keys are looked up again after this
const BYPASS_MS = 30 * 60_000; // whether you may bypass a base branch's rules is read again after this
const clone = (value) => (value == null ? null : JSON.parse(JSON.stringify(value)));

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) { const hit = find(child, id); if (hit) return hit; }
  return null;
}
// The panel copy's block in the right panel's stack, and whether it's the one on screen.
const stackChild = (root) => find(root, "panel-body")?.children?.find((c) => c.content?.mod === MOD && c.content?.props?.screen !== "watch") ?? null;
function panelOpen(root) {
  const child = stackChild(root);
  return Boolean(child) && !find(root, "panel")?.hidden && find(root, "panel-body")?.active === child.id;
}

const icon = (name, size, color) => svg(`mods/${MOD}/${name}.svg`).size(size).flex_none().text_color(color);
const toneColor = (t, tone) => ({ ok: t.ansi2, bad: t.ansi1, warn: t.blocked, wait: t.foreground, run: t.working, merge: t.ansi2, merged: t.ansi5, dim: t.dim, comment: t.muted, todo: t.dim }[tone] ?? t.muted);
const mono = () => settings().font_family ?? "JetBrains Mono";

function factIcon(tone, t) {
  const c = toneColor(t, tone);
  if (tone === "ok") return icon("check", 12, c);
  if (tone === "bad") return icon("cross", 12, c);
  if (tone === "run") return icon("spinner", 11, c).spin(900);
  if (tone === "comment" || tone === "warn") return icon("comment", 12, c);
  if (tone === "merge" || tone === "merged") return icon("merge", 12, c);
  return icon("pending", 10, c);
}
const fact = (f, t) => h_flex().flex_none().gap(4).items_center().child(factIcon(f.tone, t))
  .child(div().text_size(12).text_color(f.tone === "ok" || f.tone === "comment" ? t.muted : toneColor(t, f.tone)).child(f.label));

function agentDot(status, t) {
  if (status === "working") return icon("spinner", 11, t.working).spin(900);
  const color = status === "blocked" ? t.blocked : status === "done" ? t.done : t.dim;
  return div().size(7).mx(2).flex_none().rounded(99).bg(color);
}

function stepMark(tone, t) {
  const c = toneColor(t, tone);
  const round = (el) => h_flex().size(20).flex_none().rounded(99).bg(c).items_center().justify_center().child(el);
  if (tone === "ok") return round(icon("check", 12, t.background));
  if (tone === "bad") return round(icon("cross", 12, t.background));
  if (tone === "warn") return round(icon("comment", 11, t.background));
  const box = h_flex().size(20).flex_none().items_center().justify_center();
  if (tone === "run") return box.child(icon("spinner", 15, c).spin(900));
  if (tone === "wait") return box.child(div().size(12).rounded(99).border_2().border_color(c));
  return box.child(div().size(9).rounded(99).border_1().border_color(t.dim));
}

function fileLine(path) {
  const parts = String(path).split("/"), name = parts.pop();
  return { dir: parts.length ? parts.join("/") + "/" : "", name };
}

function openExternal(url) {
  const platform = appWindow()?.platform;
  const [cmd, args] = platform === "macos" ? ["open", [url]] : platform === "windows" ? ["explorer.exe", [url]] : ["xdg-open", [url]];
  exec(cmd, args).catch(() => {});
}

// An app started from the Finder has no LANG, so ask macOS too.
const LOCALE = 'l="${LC_ALL:-${LC_MESSAGES:-$LANG}}"; case "$l" in ""|C|C.*|POSIX) l=$(defaults read -g AppleLocale 2>/dev/null);; esac; printf %s "$l"';
const systemLang = () => exec("sh", ["-c", LOCALE]).then((r) => (/^ko/i.test(r.stdout) ? "ko" : "en")).catch(() => "en");

function agentList() {
  const allPanes = panes(), allSpaces = spaces();
  return agents().map((a) => {
    const pane = allPanes.find((p) => p.terminal === a.address);
    return {
      address: a.address, status: a.status, app: a.program?.name ?? a.app ?? "Agent", name: a.space_name || a.tab_name || "",
      cwd: pane?.cwd ?? null, branch: pane?.branch ?? null, on: allSpaces.find((s) => s.id === a.space)?.machine ?? null,
    };
  });
}

export default class PrFlow extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.viewer = p.screen === "viewer";
    this.watcher = p.screen === "watch";
    this.system = localStorage.getItem("lang") ?? "en";
    this.useLang();
    this.handle = cx.focus_handle();
    this.scroll = null;
    cx.spawn(async (cx) => {
      const system = await systemLang();
      if (system !== this.system) { this.system = system; localStorage.setItem("lang", system); cx.notify(); }
    });
    if (this.viewer) {
      this.loaded = null; this.file = 0;
      this.threads = []; this.head = null;
      this.composing = null; // { path, line, side }: the line being commented on
      this.sending = false; this.commentError = null;
      this.commentInput = TextareaState.new({ rows: 3, placeholder: this.t("comment_placeholder") });
      // Ctrl+Enter (Cmd+Enter on macOS), if the textarea takes the key itself.
      this.commentInput.on("submit", (e, cx) => { if (e?.secondary) this.sendComment(cx); });
      return;
    }

    this.gh = createGh(exec);
    this.remoteOf = async (cwd, on) => {
      const r = await exec("git", ["--no-optional-locks", "remote", "get-url", "origin"], { cwd, on: on ?? undefined });
      return r.code === 0 ? parseRemote(r.stdout) : null;
    };
    // The focused terminal's tip and branch (local change: the panel opens at that branch's PR).
    this.headOf = async (cwd, on) => {
      const r = await exec("git", ["--no-optional-locks", "rev-parse", "HEAD", "--abbrev-ref", "HEAD"], { cwd, on: on ?? undefined });
      return r.code === 0 ? parseHead(r.stdout) : null;
    };
    this.tracker = createTracker({
      gh: this.gh,
      settings: {
        pollMs: Math.max(10_000, Number(p.poll_seconds) * 1000 || 30_000),
        ciWaitMs: parseDuration(p.ci_wait, 120_000),
        aiChecks: (Array.isArray(p.ai_checks) ? p.ai_checks : []).map((x) => String(x).toLowerCase()),
        mine: p.mine === true,
      },
      remoteOf: (cwd, on) => this.remoteOf(cwd, on),
      // Local change: shared, so the panel and the watcher follow the same PRs.
      store: {
        load: () => clone(shared(TRACKED_KEY)) ?? {},
        fresh: () => clone(shared(TRACKED_KEY)) ?? {},
        save: (data) => { if (JSON.stringify(data) !== JSON.stringify(shared(TRACKED_KEY) ?? {})) setShared(TRACKED_KEY, clone(data)); },
      },
    });
    // Local change: the list and the dot follow the focused terminal's repository (here.js).
    this.here = { key: null, repo: null, head: null, resolving: false };
    this.lastCwd = null;
    this.follow(cx);
    cx.timer.every(1000, (cx) => this.look(cx));
    // The watcher checks while the panel can't: hidden, or not opened since Herdr started.
    if (this.watcher) {
      this.tick(cx);
      cx.timer.every(TICK_MS, (cx) => this.tick(cx));
      return;
    }
    this.teams = (() => { try { return JSON.parse(localStorage.getItem("teams") ?? "{}"); } catch { return {}; } })();
    if (Date.now() - (this.teams.at ?? 0) > TEAMS_MS) this.loadTeams(cx);
    this.url = null; // the open PR; null shows the list
    this.selected = 0;
    this.logs = new Map(); // run id -> { name, runId, repo, tail, full, failed }
    this.opened = new Set(); // timeline rows showing their steps or checks
    this.filesFold = new Map(); // url -> whether the changed files are showing, once you chose
    this.issueUrl = null; // the issue open in the panel
    this.issueData = new Map(); // url -> issue, or { failed: true }
    this.ghReady = true;
    this.busy = false;
    // The merge button, only with the `merge` prop ("squash", "merge" or "rebase"). The first press
    // arms it for a few seconds, the second merges.
    this.mergeMethod = MERGE_METHODS.includes(p.merge) ? p.merge : null;
    this.mergeArmed = null; // url
    this.merging = null; // url
    this.mergeError = null; // { url, message }
    this.copilotAsked = new Map(); // url -> when Copilot was asked from here (local change)
    this.reviewBusy = null; // { url, kind: "copilot" | "address" }
    this.reviewNote = null; // { url, kind, ok, text }: what the last review or Fix CI action did
    this.mergeMenu = null; // url whose merge-method menu is open
    this.mergeConfirm = null; // url waiting for Confirm merge
    this.mergeBusy = null; // url being merged
    this.mergeFail = null; // { url, message }
    this.mergeBypass = null; // url whose "bypass rules" box is ticked
    this.bypass = new Map(); // "repo\nbase" -> { can, at, busy }: may you bypass its rules (gh.canBypass)
    this.tick(cx);
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    cx.timer.every(60_000, (cx) => { if (this.checking()) cx.notify(); }); // "5분 전" moves on, while shown
    cx.spawn(async (cx) => {
      this.ghReady = await this.gh.authOk().catch(() => false);
      cx.notify();
    });
    // "pr-flow.next" and friends, for keys.json and the command line.
    cx.spawn(async (cx) => {
      for (;;) { const c = await nextCommand(); this.command(c, cx); cx.notify(); }
    });
  }

  command(name, cx) {
    const cards = this.shown(), card = this.url ? this.current() : cards[this.selected];
    if (name === "next") this.select(Math.min(this.selected + 1, cards.length - 1));
    else if (name === "prev") this.select(this.selected - 1);
    else if (name === "open" && card) this.openPr(card.url, cx);
    else if (name === "back") this.back(cx);
    else if (name === "agent") this.goToAgent(card);
    else if (name === "github" && card) openExternal(card.url);
    else if (name === "linear" && this.linearKeyOf(card)) this.openLinear(this.linearKeyOf(card)); // local change
    // Local change: the merge button and its arrow, from keys. Only Confirm merges, and it has no command.
    else if (name === "merge" && this.url && card && (this.readyToMerge(card) || (this.canBypass(card) && this.mergeBypass === card.url))) { this.mergeConfirm = card.url; this.mergeMenu = null; }
    else if (name === "merge-menu" && this.url && card && (this.readyToMerge(card) || this.canBypass(card))) this.mergeMenu = this.mergeMenu === card.url ? null : card.url;
    else if (name === "refresh") this.refreshNow(cx);
    else if (name === "settings") this.settingsOpen = !this.settingsOpen;
    else if (name.startsWith("lang-")) setShared(LANG_KEY, name.slice(5));
    else if (name === "first-run" && card?.flow) { const r = flowRows(card, this.t, Date.now())[0]; if (r) this.toggleRun(card, r.id, cx); }
    else if (name === "last-run" && card?.flow) { const r = flowRows(card, this.t, Date.now()).at(-1); if (r) this.toggleRun(card, r.id, cx); }
    else if (name === "run-log" && card?.flow) { const r = flowRows(card, this.t, Date.now()).find((x) => x.failed); if (r) this.openViewer({ kind: "log", repo: card.repo, runId: String(r.id), name: r.label, url: r.url, title: card.pr.title, number: card.number }); }
    else if (name === "first-issue" && card?.issues?.[0]) this.openIssue(card.issues[0].url, cx);
    else if (name === "issue-back") this.issueUrl = null;
    else if (name === "checks") this.toggle("checks");
    else if (name === "first-file" && card?.pr?.files?.[0]) this.showFile(card, card.pr.files[0].path);
    else if (name === "log" && card) { const l = this.logFor(card); if (l?.tail) this.showLog(card, l); }
  }

  toggle(key) {
    if (this.opened.has(key)) this.opened.delete(key); else this.opened.add(key);
  }

  // Long lists start folded, so they don't push the description out of reach.
  filesOpen(card, count) {
    return this.filesFold.get(card.url) ?? count <= FILES_FOLD_AT;
  }

  toggleRun(card, runId, cx) {
    this.toggle(`run-${runId}`);
    if (!this.opened.has(`run-${runId}`)) return;
    cx.spawn(async (cx) => { await this.tracker.loadJobs(card.url, runId); cx.notify(); });
  }

  openIssue(url, cx) {
    this.issueUrl = url;
    this.handle.focus();
    cx.spawn(async (cx) => {
      try { this.issueData.set(url, await this.gh.fetchIssue(url)); }
      catch { if (!this.issueData.has(url)) this.issueData.set(url, { failed: true }); }
      cx.notify();
    });
  }

  showFile(card, path) {
    const { pr } = card;
    this.openViewer({ kind: "diff", url: card.url, path, title: pr.title, number: card.number, additions: pr.additions, deletions: pr.deletions });
  }

  showLog(card, log) {
    this.openViewer({ kind: "log", repo: log.repo, runId: log.runId, name: log.name, url: log.url, title: card.pr.title, number: card.number });
  }

  // Saved in shared state, so the viewer pane follows the panel. A layout's `lang` prop is the default.
  langChoice() {
    return shared(LANG_KEY) ?? props()?.lang ?? "auto";
  }

  useLang() {
    const lang = effectiveLang(this.langChoice(), this.system);
    if (lang !== this.lang) { this.lang = lang; this.t = translator(lang); }
  }

  signature() {
    return JSON.stringify(this.tracker.cards().map((c) => [c.url, c.pr?.updatedAt, c.pr?.state, c.status?.name, c.status?.review, c.status?.comments, c.status?.ci?.kind, c.status?.ci?.checks?.map((x) => x.state), c.agent?.address, c.agent?.status, c.issues?.map((i) => i.state), c.flow?.active, c.flow?.runs?.map((r) => [r.id, r.status, r.conclusion]), Object.values(c.flow?.jobs ?? {}).map((j) => j.jobs.map((x) => x.steps.map((y) => y.status)))])) + this.tracker.lastError();
  }

  // Local change: only one copy checks GitHub at a time, the panel while it shows and the
  // watcher otherwise. Without the panel in the right panel's stack, every copy checks.
  checking() {
    const root = layout();
    if (!stackChild(root)) return true;
    return this.watcher !== panelOpen(root);
  }

  tick(cx, forced = false) {
    if (this.busy) { if (forced) this.again = true; return; }
    if (!forced && !this.checking()) return;
    this.busy = true;
    this.tickedAt = Date.now();
    const before = this.signature();
    cx.spawn(async (cx) => {
      try { await this.tracker.tick(agentList(), this.here.repo ? [this.here.repo] : []); } catch { /* shown as lastError where it can be */ } finally { this.busy = false; }
      this.publish();
      // A Refresh pressed during a round gets a round of its own.
      if (this.again) { this.again = false; this.tracker.force(); this.tick(cx, true); return; }
      if (forced) {
        this.ghReady = await this.gh.authOk().catch(() => false);
        this.refreshing = false;
      }
      if (this.watcher) return;
      if (forced || this.signature() !== before) { this.syncLog(cx); cx.notify(); }
    });
  }

  // What needs you in the current repository, for the PRs button's dot in tabs-run. Written only
  // when it changes, and only by the copy that checks (the other one's PR data is stale).
  publish() {
    const next = attention(inRepo(this.tracker.cards(), this.here.repo));
    if (JSON.stringify(next) !== JSON.stringify(shared(ATTENTION_KEY) ?? null)) setShared(ATTENTION_KEY, next);
  }

  // Refresh looks for new PRs too, and reloads every listed one (upstream only reloaded).
  refreshNow(cx) {
    this.refreshing = true;
    this.ghReady = true;
    this.tracker.force();
    if (!this.teams?.keys?.length) this.loadTeams(cx);
    cx.notify();
    this.tick(cx, true);
  }

  // The Linear workspace's team keys (OPS, APP, ...) and URL name, from the `linear` CLI.
  loadTeams(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await exec("linear", ["api", "--no-input", "--variables-json", "{}", LINEAR_TEAMS]);
        const data = r.code === 0 ? JSON.parse(r.stdout).data : null;
        const keys = (data?.teams?.nodes ?? []).map((x) => x.key).filter(Boolean);
        if (!keys.length) return;
        this.teams = { keys, urlKey: data.organization?.urlKey ?? null, at: Date.now() };
        localStorage.setItem("teams", JSON.stringify(this.teams));
        cx.notify();
      } catch { /* no `linear` CLI or no login: no Linear buttons */ }
    });
  }

  linearKeyOf(card) {
    return card?.pr ? linearKey(card.pr.title, card.pr.headRefName, this.teams?.keys) : null;
  }

  // The Linear panel at that issue: mods/linear reads shared "linear.open" and opens it.
  // Without a Linear panel in the layout, the issue opens on linear.app.
  openLinear(key) {
    const child = find(layout(), "panel-body")?.children?.find((c) => c.content?.mod === "linear");
    if (!child) { if (this.teams?.urlKey) openExternal(`https://linear.app/${this.teams.urlKey}/issue/${key}`); return; }
    setShared(LINEAR_OPEN, { id: key, at: Date.now() });
    run("layout.select", { stack: "panel-body", child: child.id });
    run("layout.show", { id: "panel" });
  }

  // On a card, in place of "No issue": a press opens Linear, not the PR.
  linearChip(key, id, t) {
    const stop = (_e, cx) => cx.stop_propagation();
    return h_flex().id(id).flex_none().h(18).px(5).gap(4).items_center().rounded(5).bg(t.raised).border_1().border_color(t.border).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => { cx.stop_propagation(); this.openLinear(key); })
      .tooltip(this.t("linear_tip", key))
      .child(svg("mods/linear/linear.svg").size(11).flex_none())
      .child(div().text_size(11.5).child(key));
  }

  // In the PR, first under Linked issues.
  linearRow(key, t) {
    return div().px(8).child(h_flex().id("linear-issue").w_full().h(30).flex_none().px(6).gap(7).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click(() => this.openLinear(key))
      .child(svg("mods/linear/linear.svg").size(13).flex_none().text_color(t.muted))
      .child(div().flex_none().font_medium().child(key))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child(this.t("linear_open")))
      .child(icon("arrow", 12, t.muted)));
  }

  current() {
    return this.url ? this.tracker.cards().find((c) => c.url === this.url) ?? null : null;
  }

  openPr(url, cx) {
    this.nav = (this.nav ?? 0) + 1; // you went somewhere: a check started on opening leaves it
    this.url = url;
    this.handle.focus();
    this.syncLog(cx);
    cx.notify();
  }

  // An agent card's PR row (OPEN_KEY): that PR's details. One the list doesn't follow yet is
  // tracked and fetched first; one it won't keep (closed) opens on GitHub instead. Each request
  // once, and only while fresh: this copy may be starting because of it.
  openRequested(cx) {
    const want = shared(OPEN_KEY);
    if (!want?.url || want.at === this.openAt || Date.now() - want.at > 15000) return;
    this.openAt = want.at;
    cx.spawn(async (cx) => {
      await cx.sleep(0); // out of render before changing what it draws
      this.settingsOpen = false; this.issueUrl = null;
      const listed = () => this.tracker.cards().some((c) => c.url === want.url);
      if (!listed()) {
        this.tracker.track(want.url);
        await this.tracker.refresh(want.url);
      }
      if (listed()) this.openPr(want.url, cx);
      else { openExternal(want.url); cx.notify(); }
    });
  }

  back(cx) {
    this.nav = (this.nav ?? 0) + 1;
    this.url = null;
    this.mergeMenu = null; this.mergeConfirm = null;
    this.issueUrl = null;
    this.handle.focus();
    cx.notify();
  }

  // Fetches the failed CI log for the open PR once per run.
  syncLog(cx) {
    const card = this.current();
    const failed = card?.status?.ci?.failed?.[0];
    const runId = runIdFromUrl(failed?.url);
    if (!runId || this.logs.has(runId)) return;
    const entry = { name: failed.name, runId, repo: card.repo, url: failed.url, tail: null, failed: false };
    this.logs.set(runId, entry);
    cx.spawn(async (cx) => {
      try { entry.tail = logTail(sanitize(await this.gh.failedLog(card.repo, runId))); }
      catch { entry.failed = true; }
      cx.notify();
    });
  }

  canMerge(card) {
    const pr = card.pr;
    return Boolean(this.mergeMethod && pr && pr.state === "OPEN" && !pr.isDraft && pr.mergeable === "MERGEABLE" && card.status?.name === "ready");
  }

  pressMerge(card, cx) {
    if (this.merging || !this.canMerge(card)) return;
    if (this.mergeArmed !== card.url) {
      this.mergeArmed = card.url;
      this.mergeError = null;
      cx.timer.after(4000, (cx) => { if (this.mergeArmed === card.url) { this.mergeArmed = null; cx.notify(); } });
      return;
    }
    this.mergeArmed = null;
    this.merging = card.url;
    const sha = card.pr.headRefOid;
    cx.spawn(async (cx) => {
      try {
        await this.gh.merge(card.url, this.mergeMethod, sha);
        await this.tracker.refresh(card.url);
      } catch (error) {
        this.mergeError = { url: card.url, message: sanitize(error.message) };
      }
      this.merging = null;
      cx.notify();
    });
  }

  mergeButton(card, t) {
    const tr = this.t, armed = this.mergeArmed === card.url, busy = this.merging === card.url;
    const label = busy ? tr("merging") : armed ? tr("merge_confirm") : tr("merge_do", this.mergeMethod);
    return v_flex().px(14).pt(12).gap(6)
      .child(h_flex().id("merge").w_full().h(32).gap(6).items_center().justify_center().rounded(8)
        .bg(armed ? t.ansi2 : t.raised).text_color(armed ? t.background : t.foreground)
        .when(!busy, (e) => e.cursor_pointer().hover((s) => s.opacity(0.88)))
        .on_click((_e, cx) => { this.pressMerge(card, cx); cx.notify(); })
        .child(busy ? icon("spinner", 12, t.working).spin(900) : icon("merge", 13, armed ? t.background : t.ansi2))
        .child(div().text_size(12.5).font_medium().child(label)))
      .when(this.mergeError?.url === card.url, (e) => e.child(div().text_size(11.5).text_color(t.ansi1).child(this.mergeError.message)));
  }

  logFor(card) {
    const failed = card.status?.ci?.failed?.[0];
    if (!failed) return null;
    const runId = runIdFromUrl(failed.url);
    return runId ? this.logs.get(runId) ?? null : { name: failed.name, url: failed.url, external: true };
  }

  goToAgent(card) {
    if (card?.agent) run("agent.focus", { terminal: card.agent.address });
  }

  // One viewer pane at a time: a second file replaces what it shows.
  openViewer(target) {
    setShared(VIEW_KEY, { ...target, at: Date.now() });
    const all = panes();
    const open = all.find((p) => p.mod === MOD);
    if (open) { run("pane.focus", { pane: open.pane }); return; }
    const f = focused();
    const beside = all.find((p) => p.pane === f?.pane) ?? all.find((p) => p.tab === f?.tab && p.terminal);
    if (beside) run("pane.split", { direction: "right", pane: beside.pane, mod: MOD, props: { screen: "viewer" } });
    else run("tab.new", { name: "PR", mod: MOD, props: { screen: "viewer" } });
  }

  onKey(e, cx) {
    const cards = this.shown();
    if (this.settingsOpen) {
      if (e.key !== "escape" && e.key !== "backspace") return;
      this.settingsOpen = false;
    } else if (this.issueUrl) {
      if (e.key === "o") openExternal(this.issueUrl);
      else if (e.key === "escape" || e.key === "backspace") this.issueUrl = null;
      else return;
    } else if (this.url) {
      const card = this.current();
      if (e.key === "escape" || e.key === "backspace") this.back(cx);
      else if (e.key === "enter" || e.key === "g") this.goToAgent(card);
      else if (e.key === "o" && card) openExternal(card.url);
      else return;
    } else {
      if (e.key === "j" || e.key === "down") this.select(Math.min(this.selected + 1, cards.length - 1));
      else if (e.key === "k" || e.key === "up") this.select(Math.max(this.selected - 1, 0));
      else if (e.key === "enter" && cards[this.selected]) { this.openPr(cards[this.selected].url, cx); return; }
      else if (e.key === "g") this.goToAgent(cards[this.selected]);
      else if (e.key === "o" && cards[this.selected]) openExternal(cards[this.selected].url);
      else if (e.key === "r") { this.refreshNow(cx); return; }
      else return;
    }
    cx.stop_propagation();
    cx.notify();
  }

  select(index) {
    this.selected = Math.max(0, index);
    this.selectedUrl = this.shown()[this.selected]?.url;
  }

  // The list's cards: the current repository's PRs (local change; it was every PR, with owner
  // and repo chips to narrow it).
  shown() {
    return inRepo(this.tracker.cards(), this.here.repo);
  }

  // Which repository the focused terminal is in, checked every second (a local git call only
  // when the folder changes). A new one is shown at once and searched for your PRs.
  // Every second: whether the panel shows (render sees that too, but Herdr may not draw a hidden
  // panel, so this is what notices it closing and makes the next opening count), then the
  // focused terminal's repository.
  look(cx) {
    if (!this.watcher) this.noteOpen(panelOpen(layout()), cx);
    this.follow(cx);
  }

  follow(cx) {
    const where = focusFolder({ focus: focused(), spaceList: spaces(), paneList: panes(), last: this.lastCwd });
    if (where.found) this.lastCwd = where.cwd;
    const key = `${where.on ?? ""}|${where.cwd ?? ""}`;
    if (key === this.here.key) return;
    const token = (this.followToken ?? 0) + 1;
    this.followToken = token;
    this.here = { ...this.here, key, resolving: true };
    cx.spawn(async (cx) => {
      const [repo, head] = where.cwd ? await Promise.all([this.remoteOf(where.cwd, where.on).catch(() => null),
        this.watcher ? null : this.headOf(where.cwd, where.on).catch(() => null)]) : [null, null];
      if (this.followToken !== token) return;
      const changed = repo !== this.here.repo;
      this.here = { key, repo, head, resolving: false };
      if (changed) { this.selected = 0; this.selectedUrl = null; }
      if (this.checking()) { this.publish(); if (changed && repo) this.tick(cx); }
      if (!this.watcher) cx.notify();
    });
  }

  // Local change (the user's ask, 2026-11-12): opening the panel (it was hidden, or another panel
  // of the stack showed) shows the PR of the branch the focused terminal is on, else the list. At
  // once from the branch last seen, so the list doesn't flash; then the branch is read again and
  // decides, unless you went somewhere meanwhile. While the panel shows, what you opened stays
  // until you switch to another tab or space: then that one's PR, or the list, once its branch is
  // read (nothing focused, as when the panel is clicked, isn't a switch). An agent card's PR row
  // asking for its PR (openRequested) wins.
  noteOpen(open, cx) {
    const was = this.wasOpen;
    this.wasOpen = open;
    if (!open) return;
    const f = focused();
    const tab = f?.tab ? `${f.space}|${f.tab}` : null;
    const moved = Boolean(was && tab && this.seenTab && tab !== this.seenTab);
    if (tab) this.seenTab = tab;
    if (was && !moved) return;
    const want = shared(OPEN_KEY);
    if (want?.url && want.at !== this.openAt && Date.now() - want.at <= 15000) return;
    if (!moved) {
      this.settingsOpen = false; this.issueUrl = null; this.mergeMenu = null; this.mergeConfirm = null;
      this.url = associatedPr(this.shown(), this.here.head)?.url ?? null;
    }
    const nav = this.nav = (this.nav ?? 0) + 1;
    cx.spawn(async (cx) => {
      await cx.sleep(0); // out of render
      const where = focusFolder({ focus: focused(), spaceList: spaces(), paneList: panes(), last: this.lastCwd });
      if (!where.cwd) return;
      const [repo, head] = await Promise.all([this.remoteOf(where.cwd, where.on).catch(() => null), this.headOf(where.cwd, where.on).catch(() => null)]);
      if (this.here.key === `${where.on ?? ""}|${where.cwd}` && repo === this.here.repo) this.here = { ...this.here, head };
      if (this.nav !== nav || !this.wasOpen) return;
      this.settingsOpen = false; this.issueUrl = null; this.mergeMenu = null; this.mergeConfirm = null;
      this.url = associatedPr(inRepo(this.tracker.cards(), repo), head)?.url ?? null;
      if (this.url) this.syncLog(cx);
      cx.notify();
    });
  }

  header(count, t) {
    const tr = this.t;
    return h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .child(div().flex_none().font_semibold().child(tr("title")))
      .when(Boolean(this.here.repo), (e) => e.child(div().min_w(0).truncate().text_size(12).text_color(t.dim).child(this.here.repo.split("/")[1])))
      .when(count > 0, (e) => e.child(div().px(6).rounded(5).bg(t.raised).text_size(11).text_color(t.muted).child(String(count))))
      .child(div().flex_1())
      // Linear's icon buttons: dim, the text colour on hover; the refresh icon is Linear's too.
      .child(h_flex().id("settings").size(26).items_center().justify_center().rounded(6).cursor_pointer().text_color(t.dim)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { this.settingsOpen = true; cx.notify(); })
        .child(svg(`mods/${MOD}/settings.svg`).size(14)))
      .child(h_flex().id("refresh").size(26).items_center().justify_center().rounded(6).cursor_pointer().text_color(t.dim)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => this.refreshNow(cx))
        .child(this.refreshing ? svg(`mods/${MOD}/spinner.svg`).size(13).spin(900) : svg(`mods/${MOD}/refresh.svg`).size(13)));
  }

  row(card, index, t) {
    const tr = this.t, now = Date.now();
    const done = card.pr?.state === "MERGED" && !card.flow?.active;
    const selected = index === this.selected;
    const short = card.repo.split("/")[1];
    const body = v_flex().id(`pr-${index}`).w_full().flex_none().px(10).py(10).gap(5).rounded(8).cursor_pointer().when(selected, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.selected = index; this.selectedUrl = card.url; this.openPr(card.url, cx); });
    if (!card.pr) {
      return body
        .child(div().w_full().truncate().text_color(t.muted).child(`${short} #${card.number}`))
        .child(div().w_full().truncate().text_size(12).text_color(card.error ? t.ansi1 : t.dim).child(card.error ? sanitize(card.error) : tr("loading")));
    }
    return body
      .child(div().w_full().truncate().font_medium().text_color(done ? t.muted : t.foreground).child(card.pr.title))
      .child(h_flex().w_full().gap(6).items_center().text_size(11.5).text_color(t.dim)
        .child(div().min_w(0).truncate().child(`${short} #${card.number}`))
        .child(div().flex_none().child("·"))
        .child(this.linearKeyOf(card) ? this.linearChip(this.linearKeyOf(card), `lin-${index}`, t) : div().flex_none().child(issueLabel(card, tr)))
        .child(div().flex_1())
        .child(div().flex_none().child(relative(now - Date.parse(card.pr.updatedAt), tr))))
      .child(h_flex().w_full().gap(10).items_center().overflow_hidden().children(facts(card, tr).map((f) => fact(f, t))))
      .when(Boolean(flowLine(card, tr)), (e) => { const line = flowLine(card, tr); return e.child(h_flex().w_full().gap(5).items_center()
        .child(factIcon(line.tone, t))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(line.tone === "ok" ? t.muted : toneColor(t, line.tone)).child(sanitize(line.label)))
        .when(Boolean(line.more), (x) => x.child(div().flex_none().text_size(11.5).text_color(t.dim).child(line.more)))); })
      .when(Boolean(card.agent), (e) => e.child(h_flex().w_full().gap(6).items_center().pt(1)
        .child(agentDot(card.agent.status, t))
        .child(div().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(`${card.agent.app} · ${card.agent.name}`))));
  }

  list(t) {
    const tr = this.t, cards = this.shown();
    if (!cards.length) {
      const repo = this.here.repo, why = !this.ghReady ? "gh" : this.here.resolving && !repo ? "loading" : !repo ? "no_repo" : "empty";
      const title = { gh: tr("gh_title"), loading: tr("loading"), no_repo: tr("no_repo_title"), empty: tr("empty_in", repo?.split("/")[1]) }[why];
      const body = { gh: tr("gh_body"), loading: "", no_repo: tr("no_repo_body"), empty: tr("empty_body") }[why];
      return v_flex().size_full().child(this.header(0, t))
        .child(v_flex().flex_1().items_center().justify_center().gap(6).px(24)
          .child(icon("merge", 22, t.dim))
          .child(div().pt(4).font_medium().child(title))
          .when(Boolean(body), (e) => e.child(div().text_center().text_size(12).text_color(t.dim).child(body))));
    }
    // The selection stays on its PR when a new one pushes the rows down.
    const kept = cards.findIndex((c) => c.url === this.selectedUrl);
    this.selected = kept >= 0 ? kept : Math.min(this.selected, cards.length - 1);
    this.selectedUrl = cards[this.selected].url;
    const error = this.tracker.lastError();
    return v_flex().size_full().child(this.header(cards.length, t))
      .child(v_flex().id("pr-list").flex_1().min_h(0).overflow_y_scrollbar().p(6).gap(2).children(cards.map((c, i) => this.row(c, i, t))))
      .when(Boolean(error), (e) => e.child(div().flex_none().px(14).py(6).border_t(1).border_color(t.border).truncate().text_size(11).text_color(t.ansi1).child(sanitize(error))));
  }

  settingsScreen(t) {
    const tr = this.t, choice = this.langChoice();
    const options = [["auto", tr("lang_auto")], ["ko", "한국어"], ["en", "English"]];
    return v_flex().size_full()
      .child(h_flex().h(42).flex_none().px(8).gap(4).items_center().border_b(1).border_color(t.border)
        .child(h_flex().id("settings-back").px(6).h(26).gap(2).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { this.settingsOpen = false; cx.notify(); })
          .child(icon("back", 14, t.muted)).child(div().text_color(t.muted).child(tr("back"))))
        .child(div().flex_1())
        .child(div().pr(6).font_semibold().child(tr("settings"))))
      .child(this.section(tr("language"), t))
      .child(v_flex().px(8).gap(1).children(options.map(([value, label]) =>
        h_flex().id(`lang-${value}`).w_full().h(32).flex_none().px(6).gap(8).items_center().rounded(6).cursor_pointer().when(choice === value, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
          .on_click(() => setShared(LANG_KEY, value))
          .child(div().flex_1().child(label))
          .when(choice === value, (e) => e.child(icon("check", 13, t.ansi2))))));
  }

  section(title, t) {
    return div().px(14).pt(16).pb(8).text_size(11.5).font_medium().text_color(t.dim).child(title);
  }

  logBlock(card, t) {
    const tr = this.t, log = this.logFor(card);
    if (!log) return null;
    const box = v_flex().id("log").w_full().p(10).rounded(8).bg(t.background).border_1().border_color(t.border).font_family(mono()).text_size(11).text_color(t.muted).cursor_pointer().hover((s) => s.border_color(t.input));
    if (log.external || log.failed) {
      return div().px(14).child(box.on_click(() => openExternal(log.url)).child(div().font_family(settings().ui_font_family ?? mono()).child(log.external ? tr("open_github") : tr("log_failed"))));
    }
    if (!log.tail) return div().px(14).child(box.child(div().child(tr("loading"))));
    return div().px(14).child(box
      .on_click(() => this.showLog(card, log))
      .children(log.tail.map((l) => div().w_full().truncate().child(l || " "))));
  }

  detail(card, t) {
    const tr = this.t, now = Date.now();
    const top = h_flex().h(42).flex_none().px(8).gap(4).items_center().border_b(1).border_color(t.border)
      .child(h_flex().id("back").px(6).h(26).gap(2).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.back(cx))
        .child(icon("back", 14, t.muted)).child(div().text_color(t.muted).child(tr("back"))))
      .child(div().flex_1())
      .child(h_flex().id("gh").px(8).h(26).gap(5).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => openExternal(card.url))
        .child(div().text_size(12).text_color(t.muted).child("GitHub")).child(icon("external", 12, t.muted)));
    if (!card.pr) {
      return v_flex().size_full().child(top).child(div().p(14).text_color(card.error ? t.ansi1 : t.dim).child(card.error ? sanitize(card.error) : tr("loading")));
    }
    const { pr, agent } = card;
    const all = [...steps(card, tr, now).map((r, i, rows) => ({ ...r, ci: i === rows.length - 3, review: i === rows.length - 2, end: i === rows.length - 1 })), ...flowRows(card, tr, now).map((r) => ({ ...r, run: true }))], threads = openThreads(card), files = pr.files ?? [], log = this.logBlock(card, t);
    const filesOpen = this.filesOpen(card, pr.changedFiles ?? files.length);
    const logName = this.logFor(card)?.name;
    const lin = this.linearKeyOf(card), issueCount = (card.issues ?? []).length + (lin ? 1 : 0);
    const merge = this.mergeSection(card, t);
    return v_flex().size_full().child(top)
      .child(v_flex().id("detail").flex_1().min_h(0).overflow_y_scrollbar()
        .child(v_flex().px(14).pt(14).gap(6)
          .child(div().text_size(15).font_semibold().child(pr.title))
          .child(div().text_size(11.5).text_color(t.dim).child(`${card.repo} #${card.number}`))
          .child(h_flex().gap(5).items_center().text_size(11.5).text_color(t.muted).child(icon("branch", 12, t.dim)).child(div().min_w(0).truncate().child(`${pr.headRefName} → ${pr.baseRefName}`))))
        .when(this.canMerge(card) || this.merging === card.url || this.mergeError?.url === card.url, (e) => e.child(this.mergeButton(card, t)))
        .when(Boolean(agent), (e) => e.child(div().px(14).pt(12).child(
          h_flex().id("agent").w_full().px(10).h(38).gap(8).items_center().rounded(8).bg(t.raised).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => this.goToAgent(card))
            .child(agentDot(agent.status, t))
            .child(v_flex().flex_1().min_w(0)
              .child(div().truncate().text_size(12.5).child(agent.name))
              .child(div().truncate().text_size(11).text_color(t.dim).child(`${agent.app} · ${tr(`a_${agent.status}`)}`)))
            .child(div().flex_none().text_size(11.5).text_color(t.muted).child(tr("agent_go"))).child(icon("arrow", 12, t.muted)))))
        .child(this.section(tr("progress"), t))
        .child(v_flex().px(14).children(all.map((row, i) => this.timelineRow(card, row, i === all.length - 1, t))))
        .when(Boolean(merge), (e) => e.child(merge))
        .when(Boolean(log), (e) => e.child(this.section(tr("failed_log", logName), t)).child(log))
        .when(!issueCount, (e) => e.child(this.section(tr("issues_none"), t)))
        .when(issueCount > 0, (e) => e.child(this.section(tr("issues", issueCount), t)).when(Boolean(lin), (x) => x.child(this.linearRow(lin, t))).child(v_flex().px(8).children((card.issues ?? []).map((issue, i) => {
          const state = issueState(issue, tr);
          return h_flex().id(`issue-${i}`).w_full().h(30).flex_none().px(6).gap(7).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.openIssue(issue.url, cx))
            .child(div().size(8).flex_none().rounded(99).bg(toneColor(t, state.tone)))
            .child(div().flex_none().text_size(12).text_color(t.dim).child(`#${issue.number}`))
            .child(div().flex_1().min_w(0).truncate().child(issue.title))
            .child(div().flex_none().text_size(11.5).text_color(t.muted).child(state.label));
        }))))
        .when(threads.length > 0, (e) => e.child(this.section(tr("comments_open", threads.length), t)).child(v_flex().px(14).gap(8).children(threads.map((x) =>
          v_flex().w_full().p(10).gap(4).rounded(8).bg(t.raised)
            .child(h_flex().w_full().gap(6).text_size(11).text_color(t.dim).child(div().min_w(0).truncate().child(sanitize(x.where))).child(div().flex_1()).child(div().flex_none().child(sanitize(x.who))))
            .child(div().text_size(12.5).child(sanitize(x.body).slice(0, 400)))))))
        .child(h_flex().id("files-head").px(14).pt(16).pb(8).gap(6).items_center().text_size(11.5).font_medium().text_color(t.dim).cursor_pointer()
          .on_click((_e, cx) => { this.filesFold.set(card.url, !filesOpen); cx.notify(); })
          .child(div().child(tr("files", pr.changedFiles ?? files.length))).child(icon(filesOpen ? "down" : "arrow", 11, t.dim)).child(div().flex_1())
          .child(div().text_color(t.ansi2).child(`+${pr.additions ?? 0}`)).child(div().text_color(t.ansi1).child(`−${pr.deletions ?? 0}`)))
        .when(filesOpen, (e) => e.child(v_flex().px(8).children(files.map((f, i) => {
          const { dir, name } = fileLine(f.path);
          return h_flex().id(`f-${i}`).w_full().h(28).flex_none().px(6).gap(6).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
            .on_click(() => this.showFile(card, f.path))
            .child(h_flex().flex_1().min_w(0).child(div().min_w(0).truncate().text_color(t.dim).child(dir)).child(div().flex_none().max_w(220).truncate().child(name)))
            .child(div().flex_none().text_size(11).text_color(t.ansi2).child(`+${f.additions}`)).child(div().flex_none().text_size(11).text_color(t.ansi1).child(`−${f.deletions}`));
        }))))
        .when(Boolean(pr.body?.trim()), (e) => e.child(this.section(tr("description"), t)).child(div().px(14).pb(16).text_size(12.5).child(TextView.markdown(`body-${card.number}`, pr.body))))
        .child(div().h(14).flex_none()));
  }

  miniIcon(tone, t) {
    const c = toneColor(t, tone);
    if (tone === "ok") return icon("check", 11, c);
    if (tone === "bad") return icon("cross", 11, c);
    if (tone === "run") return icon("spinner", 10, c).spin(900);
    return icon("pending", 9, tone === "wait" ? t.foreground : t.dim);
  }

  // A workflow's steps, or the PR's checks, under their timeline row.
  subRows(card, row, t) {
    if (row.checks) {
      if (!this.opened.has("checks")) return null;
      const checks = [...card.status.ci.checks, ...card.status.ci.ai];
      return v_flex().w_full().pt(5).gap(3).children(checks.map((c) => h_flex().w_full().gap(6).items_center()
        .child(this.miniIcon(c.state === "passed" ? "ok" : c.state === "failed" ? "bad" : "run", t))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(sanitize(c.name)))));
    }
    if (!row.run || !this.opened.has(`run-${row.id}`)) return null;
    const jobs = jobSteps(card.flow.jobs?.[row.id]?.jobs);
    if (!jobs.length) return div().pt(5).text_size(11.5).text_color(t.dim).child(this.t("loading"));
    return v_flex().w_full().pt(5).gap(3).children(jobs.flatMap((job) => [
      ...(jobs.length > 1 ? [h_flex().w_full().pt(2).gap(6).items_center().child(this.miniIcon(job.tone, t)).child(div().min_w(0).truncate().text_size(11.5).font_medium().child(sanitize(job.name)))] : []),
      ...job.steps.map((x) => h_flex().w_full().gap(6).items_center().when(jobs.length > 1, (e) => e.pl(10))
        .child(this.miniIcon(x.tone, t))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(x.tone === "todo" ? t.dim : t.muted).child(sanitize(x.name)))),
    ]));
  }

  // Local change: under the review step, Copilot's latest review (its verdict, open issues by
  // severity, how many were resolved since) and two actions: ask Copilot to review again, and
  // send the PR's Claude session a prompt to address the comments (local.js addressPrompt).
  reviewExtras(card, t) {
    const tr = this.t, pr = card.pr, open = String(pr.state).toUpperCase() === "OPEN";
    const cp = copilotReview(card, { askedAt: this.copilotAsked.get(card.url) ?? null });
    const busy = this.reviewBusy?.url === card.url ? this.reviewBusy.kind : null;
    const note = this.reviewNote?.url === card.url && !["fix", "update"].includes(this.reviewNote.kind) ? this.reviewNote : null;
    const agent = card.agent, who = agent ? `${agent.app} · ${agent.name}` : "";
    const threads = (card.threads ?? []).filter((x) => !x.isResolved && !x.isOutdated).length;
    const sev = (level) => ({ Critical: t.ansi1, High: t.ansi1, Medium: t.ansi3, Low: t.ansi4 }[level] ?? t.muted);
    const tone = cp && ({ bad: t.ansi1, warn: t.ansi3, info: t.ansi4, ok: t.ansi2 }[cp.verdict?.tone] ?? (cp.open > 0 ? t.ansi3 : cp.open === 0 ? t.ansi2 : t.dim));
    const spinner = () => icon("spinner", 12, t.working).spin(900);
    const button = (id, glyph, label, enabled, tip, onClick) => h_flex().id(id).h(26).px(8).gap(6).flex_none().items_center().rounded(6).text_size(12)
      .bg(t.raised).border_1().border_color(t.border).text_color(enabled ? t.foreground : t.dim)
      .when(enabled, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(onClick))
      .tooltip(tip).child(glyph).child(label);
    const canAddress = Boolean(agent) && agent.status !== "blocked" && !busy;
    const addressTip = !agent ? tr("address_none") : agent.status === "blocked" ? tr("address_blocked") : tr("address_tip", who);
    return v_flex().w_full().pt(6).gap(6)
      .when(Boolean(cp), (e) => e.child(v_flex().w_full().p(8).gap(5).rounded(8).bg(t.raised)
        .child(h_flex().w_full().gap(6).items_center()
          .child(cp.pending && !cp.at ? spinner() : div().size(8).flex_none().rounded(99).bg(tone))
          .child(div().flex_none().text_size(12).font_medium().child("Copilot"))
          .child(div().min_w(0).truncate().text_size(12).text_color(t.muted).child(cp.verdict?.text ?? (cp.at ? tr("r_reviewed") : "")))
          .child(div().flex_1())
          .when(Boolean(cp.at), (x) => x.child(div().flex_none().text_size(11).text_color(t.dim).child(relative(Date.now() - Date.parse(cp.at), tr)))))
        .when(Boolean(cp.summary), (x) => x.child(div().w_full().text_size(11.5).text_color(t.dim).child(cp.summary)))
        .when(cp.open !== null, (x) => x.child(h_flex().w_full().flex_wrap().gap(4).items_center()
          .when(cp.open === 0, (y) => y.child(div().text_size(11.5).text_color(t.ansi2).child(tr("cp_none"))))
          .when(cp.open > 0, (y) => y.child(div().pr(2).text_size(11.5).text_color(t.foreground).child(tr("cp_open", cp.open))))
          .children(cp.levels.map(({ level, count }) => h_flex().h(18).px(6).flex_none().items_center().rounded(5).border_1().border_color(sev(level)).text_size(11).text_color(sev(level)).child(`${count} ${level}`)))
          .when(cp.resolved > 0, (y) => y.child(div().pl(2).text_size(11).text_color(t.dim).child(tr("cp_resolved", cp.resolved))))))
        .when(cp.stale, (x) => x.child(div().text_size(11).text_color(t.ansi3).child(tr("cp_stale"))))
        .when(cp.pending, (x) => x.child(h_flex().gap(6).items_center().when(Boolean(cp.at), (y) => y.child(spinner()))
          .child(div().text_size(11.5).text_color(t.working).child(tr("cp_pending")))))))
      .when(open, (e) => e.child(h_flex().w_full().flex_wrap().gap(6)
        .child(button("cp-request", busy === "copilot" ? spinner() : icon("refresh", 12, t.muted), tr(cp?.at ? "cp_rerequest" : "cp_request"),
          !busy && !cp?.pending, cp?.pending ? tr("cp_pending") : tr("cp_request_tip"), (_e, cx) => this.requestCopilot(card, cx)))
        .child(button("address", busy === "address" ? spinner() : image("icons/claude.svg").size(13).flex_none(), tr("address", threads),
          canAddress, addressTip, (_e, cx) => this.addressComments(card, cp, cx)))))
      .when(Boolean(note), (e) => e.child(div().w_full().text_size(11.5).text_color(note.ok ? t.muted : t.ansi1).child(note.text)));
  }

  requestCopilot(card, cx) {
    if (this.reviewBusy) return;
    this.reviewBusy = { url: card.url, kind: "copilot" };
    this.reviewNote = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.gh.requestCopilot(card.url);
        this.copilotAsked.set(card.url, Date.now());
        this.reviewNote = { url: card.url, ok: true, text: this.t("cp_requested") };
        await this.tracker.refresh(card.url);
      } catch (error) {
        this.reviewNote = { url: card.url, ok: false, text: sanitize(error.message) };
      }
      this.reviewBusy = null;
      cx.notify();
    });
  }

  // Sends the PR's Claude session (the agent on its branch) a prompt: pasted, then Enter
  // (`hc send`). hc won't type while the session waits on a question, so it can't answer one by
  // accident. `build` may fetch first (Fix CI reads the steps that failed).
  sendPrompt(card, kind, build, cx) {
    const agent = card.agent;
    if (this.reviewBusy || !agent) return;
    const who = `${agent.app} · ${agent.name}`;
    this.reviewBusy = { url: card.url, kind };
    this.reviewNote = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["send", agent.address, await build()]);
        if (r.code !== 0) throw new Error(String(r.stderr || r.stdout).trim() || `hc send exited with ${r.code}`);
        this.reviewNote = { url: card.url, kind, ok: true, text: this.t("address_sent", who) };
        notify({ title: this.t("address_sent", who), body: `#${card.number} ${card.pr.title}`, level: "success", timeout: 4000, action: { name: "agent.focus", args: { terminal: agent.address } } });
      } catch (error) {
        this.reviewNote = { url: card.url, kind, ok: false, text: sanitize(error.message) };
      }
      this.reviewBusy = null;
      cx.notify();
    });
  }

  addressComments(card, cp, cx) {
    this.sendPrompt(card, "address", async () => addressPrompt(card, cp), cx);
  }

  // Fix CI: the failed checks with the steps they failed at (one jobs call per failed run, at most three).
  fixCi(card, cx) {
    this.sendPrompt(card, "fix", async () => {
      const checks = failedChecks(card);
      const runs = [...new Set(checks.map((c) => c.runId).filter(Boolean))].slice(0, 3);
      const jobs = Object.fromEntries(await Promise.all(runs.map(async (id) => [id, await this.gh.fetchJobs(card.repo, id).catch(() => [])])));
      return ciFixPrompt(card, withSteps(checks, jobs));
    }, cx);
  }

  ciFailed(card) {
    return String(card.pr?.state).toUpperCase() === "OPEN" && card.status?.ci?.kind === "failed";
  }

  // Local change: under a failed CI step, a button that sends the PR's Claude session a prompt to
  // find why and fix it (local.js ciFixPrompt).
  ciExtras(card, t) {
    const tr = this.t, agent = card.agent, failed = card.status?.ci?.failed?.length ?? 0;
    const busy = this.reviewBusy?.url === card.url ? this.reviewBusy.kind : null;
    const note = this.reviewNote?.url === card.url && this.reviewNote.kind === "fix" ? this.reviewNote : null;
    const enabled = Boolean(agent) && agent.status !== "blocked" && !busy;
    const tip = !agent ? tr("address_none") : agent.status === "blocked" ? tr("address_blocked") : tr("fix_tip", `${agent.app} · ${agent.name}`);
    return v_flex().w_full().pt(6).gap(6)
      .child(h_flex().w_full().child(h_flex().id("fix-ci").h(26).px(8).gap(6).flex_none().items_center().rounded(6).text_size(12)
        .bg(t.raised).border_1().border_color(t.border).text_color(enabled ? t.foreground : t.dim)
        .when(enabled, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.fixCi(card, cx)))
        .tooltip(tip)
        .child(busy === "fix" ? icon("spinner", 12, t.working).spin(900) : image("icons/claude.svg").size(13).flex_none())
        .child(tr("fix_ci", failed))))
      .when(Boolean(note), (e) => e.child(div().w_full().text_size(11.5).text_color(note.ok ? t.muted : t.ansi1).child(note.text)));
  }

  // Local change: under Behind base, a button that sends the PR's Claude session a prompt to merge
  // the base in and resolve the conflicts (local.js updatePrompt), drawn like Fix CI.
  updateExtras(card, t) {
    const tr = this.t, agent = card.agent;
    const busy = this.reviewBusy?.url === card.url ? this.reviewBusy.kind : null;
    const note = this.reviewNote?.url === card.url && this.reviewNote.kind === "update" ? this.reviewNote : null;
    const enabled = Boolean(agent) && agent.status !== "blocked" && !busy;
    const tip = !agent ? tr("address_none") : agent.status === "blocked" ? tr("address_blocked") : tr("update_tip", `${agent.app} · ${agent.name}`, card.pr.baseRefName);
    return v_flex().w_full().pt(6).gap(6)
      .child(h_flex().w_full().child(h_flex().id("update-branch").h(26).px(8).gap(6).flex_none().items_center().rounded(6).text_size(12)
        .bg(t.raised).border_1().border_color(t.border).text_color(enabled ? t.foreground : t.dim)
        .when(enabled, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.updateBranch(card, cx)))
        .tooltip(tip)
        .child(busy === "update" ? icon("spinner", 12, t.working).spin(900) : image("icons/claude.svg").size(13).flex_none())
        .child(tr("update_branch"))))
      .when(Boolean(note), (e) => e.child(div().w_full().text_size(11.5).text_color(note.ok ? t.muted : t.ansi1).child(note.text)));
  }

  updateBranch(card, cx) {
    this.sendPrompt(card, "update", async () => updatePrompt(card), cx);
  }

  readyToMerge(card) {
    const pr = card.pr;
    return Boolean(pr && String(pr.state).toUpperCase() === "OPEN" && !pr.isDraft && pr.mergeable === "MERGEABLE" && card.status?.name === "ready");
  }

  // Local change: the merge button's own section under Progress (the user's call, 2026-11-11: not
  // crammed under Behind base with Update branch). There whenever it can merge: green when the PR
  // is ready, GitHub's bypass box and the button when you'd bypass its rules; else nothing.
  mergeSection(card, t) {
    if (!(this.readyToMerge(card) || this.canBypass(card))) return null;
    return v_flex().w_full().child(this.section(this.t("merge"), t)).child(div().px(14).child(this.mergeControl(card, t)));
  }

  // Local change: GitHub's merge button (in mergeSection). The arrow picks the way (merge commit,
  // squash, rebase: those the repo allows; the pick is remembered per repo, else GitHub's default
  // for you); the button asks to confirm, and Confirm merges exactly the commit shown
  // (gh pr merge --match-head-commit), never with --delete-branch, and with --admin only when you
  // ticked "bypass rules" on a blocked PR you may bypass (canBypass; the button turns red).
  // A PR that could merge but for its requirements (checks, reviews, up to date): open, not a draft,
  // no conflicts, not ready.
  mergeBlocked(card) {
    const pr = card.pr;
    return Boolean(pr && String(pr.state).toUpperCase() === "OPEN" && !pr.isDraft && pr.mergeable === "MERGEABLE" && !this.readyToMerge(card));
  }

  // You may merge it anyway, as GitHub's UI offers: its own viewerCanMergeAsAdmin, or the base
  // branch's rules read with gh.canBypass (ensureBypass).
  canBypass(card) {
    return this.mergeBlocked(card) && (card.pr.viewerCanMergeAsAdmin === true || this.bypass.get(`${card.repo}\n${card.pr.baseRefName}`)?.can === true);
  }

  // Reads whether you may bypass the open PR's base branch rules, once per repo and base every
  // BYPASS_MS, and only for a PR that's blocked (render calls it for the open PR).
  ensureBypass(card, cx) {
    if (!this.mergeBlocked(card) || card.pr.viewerCanMergeAsAdmin === true) return;
    const key = `${card.repo}\n${card.pr.baseRefName}`, known = this.bypass.get(key);
    if (known && (known.busy || Date.now() - known.at < BYPASS_MS)) return;
    this.bypass.set(key, { can: known?.can ?? false, at: known?.at ?? 0, busy: true });
    cx.spawn(async (cx) => {
      let can = false;
      try { can = await this.gh.canBypass(card.repo, card.pr.baseRefName); } catch { can = false; }
      this.bypass.set(key, { can, at: Date.now(), busy: false });
      cx.notify();
    });
  }

  mergeControl(card, t) {
    const tr = this.t, options = mergeOptions(card.repoMeta);
    const chosen = mergeChoice(options, localStorage.getItem(`merge:${card.repo}`), card.repoMeta?.default);
    const way = options.find((o) => o.key === chosen);
    if (!way) return div();
    const busy = this.mergeBusy === card.url, confirming = this.mergeConfirm === card.url && !busy;
    const fail = this.mergeFail?.url === card.url ? this.mergeFail.message : null;
    // Not ready: drawn only when you may bypass (canBypass); the button waits for GitHub's box.
    const bypass = !this.readyToMerge(card), ticked = bypass && this.mergeBypass === card.url, live = !bypass || ticked;
    const commits = card.repoMeta?.commits ?? null, green = ticked ? t.ansi1 : t.ansi2, ink = live ? t.background : t.dim;
    const menu = v_flex().w(290).p(4).gap(1).rounded(8).bg(t.popover).border_1().border_color(t.border).shadow_lg()
      .children(options.map((o) => h_flex().id(`merge-${o.key}`).w_full().px(8).py(7).gap(8).items_start().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { localStorage.setItem(`merge:${card.repo}`, o.key); this.mergeMenu = null; this.mergeConfirm = null; cx.notify(); })
        .child(div().w(14).flex_none().pt(2).child(o.key === chosen ? icon("check", 13, t.ansi2) : div()))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().text_size(12.5).font_medium().text_color(t.foreground).child(o.label))
          .child(div().text_size(11.5).text_color(t.dim).child(o.desc(commits))))));
    const split = h_flex().h(30).flex_none().items_center().rounded(6).bg(live ? green : t.raised).text_color(ink).when(!live, (e) => e.border_1().border_color(t.border))
      .child(h_flex().id("merge-main").h_full().px(12).gap(6).items_center().rounded_l(6)
        .when(!busy && live, (e) => e.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => { this.mergeConfirm = card.url; this.mergeMenu = null; this.mergeFail = null; cx.notify(); }))
        .child(busy ? icon("spinner", 12, ink).spin(900) : icon("merge", 13, ink))
        .child(div().text_size(12.5).font_medium().child(busy ? tr("merging") : ticked ? tr("bypass_action", way.key) : way.action)))
      .child(div().w(1).h(18).bg(ink).opacity(0.35))
      .child(Popover.new("merge-way").anchor("top_right")
        .open(this.mergeMenu === card.url && !busy)
        .on_open_change((open, cx) => { this.mergeMenu = open && !this.mergeBusy ? card.url : null; cx.notify(); })
        .trigger(h_flex().id("merge-arrow").h(30).px(8).items_center().rounded_r(6).cursor_pointer().hover((s) => s.opacity(0.88)).child(icon("down", 11, ink)))
        .content(menu));
    // GitHub's box for admins, above the button as there.
    const box = h_flex().id("merge-bypass").w_full().gap(8).items_start().cursor_pointer()
      .on_click((_e, cx) => { this.mergeBypass = ticked ? null : card.url; this.mergeConfirm = null; this.mergeFail = null; cx.notify(); })
      .child(h_flex().size(14).mt(1).flex_none().items_center().justify_center().rounded(3).border_1()
        .border_color(ticked ? t.ansi1 : t.dim).when(ticked, (e) => e.bg(t.ansi1)).when(ticked, (e) => e.child(icon("check", 10, t.background))))
      .child(div().flex_1().min_w(0).text_size(12).text_color(ticked ? t.foreground : t.muted).child(tr("bypass_label")));
    return v_flex().w_full().pt(6).gap(6)
      .when(bypass, (e) => e.child(box))
      .child(h_flex().w_full().child(split))
      .when(confirming, (e) => e.child(v_flex().w_full().p(8).gap(8).rounded(8).bg(t.raised)
        .child(div().text_size(11.5).text_color(t.muted).child(`${way.label} ${tr("merge_into", card.pr.baseRefName)}${ticked ? ` ${tr("bypass_note")}` : ""}. ${way.desc(commits)}`))
        .child(h_flex().gap(6)
          .child(h_flex().id("merge-confirm").h(28).px(12).items_center().rounded(6).bg(green).text_color(t.background).text_size(12.5).font_medium().cursor_pointer().hover((s) => s.opacity(0.88))
            .on_click((_e, cx) => this.mergeNow(card, way.key, cx, ticked)).child(ticked ? tr("bypass_confirm", way.key) : way.confirm))
          .child(h_flex().id("merge-cancel").h(28).px(12).items_center().rounded(6).bg(t.background).border_1().border_color(t.border).text_size(12.5).cursor_pointer().hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => { this.mergeConfirm = null; cx.notify(); }).child(tr("comment_cancel"))))))
      .when(Boolean(fail), (e) => e.child(div().w_full().text_size(11.5).text_color(t.ansi1).child(fail)));
  }

  // `admin`: the "bypass rules" box was ticked (gh pr merge --admin).
  mergeNow(card, method, cx, admin = false) {
    if (this.mergeBusy) return;
    this.mergeBusy = card.url; this.mergeConfirm = null; this.mergeMenu = null; this.mergeFail = null;
    cx.notify();
    const sha = card.pr.headRefOid, base = card.pr.baseRefName;
    cx.spawn(async (cx) => {
      try {
        await this.gh.merge(card.url, method, sha, { admin });
        if (this.mergeBypass === card.url) this.mergeBypass = null;
        notify({ title: this.t(admin ? "merged_bypass_note" : "merged_note", card.number, base), body: card.pr.title, level: "success", timeout: 4000 });
        await this.tracker.refresh(card.url);
      } catch (error) {
        this.mergeFail = { url: card.url, message: sanitize(error.message) };
        notify({ title: `Couldn't merge #${card.number}`, body: sanitize(error.message), level: "error" });
      }
      this.mergeBusy = null;
      cx.notify();
    });
  }

  timelineRow(card, row, last, t) {
    const tr = this.t, sub = this.subRows(card, row, t);
    const key = row.run ? `run-${row.id}` : "checks", openable = row.run || row.checks;
    const toggle = (_e, cx) => { if (row.run) this.toggleRun(card, row.id, cx); else this.toggle(key); cx.notify(); };
    const link = (id, label, onClick) => div().id(id).text_size(11.5).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click(onClick).child(label);
    return h_flex().w_full().gap(10).items_start()
      .child(v_flex().w(20).flex_none().items_center().h_full().child(stepMark(row.tone, t)).when(!last, (e) => e.child(div().w(1).flex_1().min_h(14).bg(t.border))))
      .child(v_flex().flex_1().min_w(0).pb(last ? 0 : 12).gap(1)
        .child(h_flex().id(`row-${row.run ? row.id : row.label}`).w_full().gap(4).items_center().when(openable, (e) => e.cursor_pointer().on_click(toggle))
          .child(div().min_w(0).truncate().pt(1).font_medium().text_color(row.tone === "todo" ? t.dim : t.foreground).child(sanitize(row.label)))
          .when(openable, (e) => e.child(icon(this.opened.has(key) ? "down" : "arrow", 11, t.dim))))
        .when(Boolean(row.note), (e) => e.child(div().w_full().truncate().text_size(11.5).text_color(t.dim).child(sanitize(row.note))))
        .when(Boolean(row.review) && Boolean(card.pr), (e) => e.child(this.reviewExtras(card, t)))
        .when(Boolean(row.ci) && Boolean(card.pr) && this.ciFailed(card), (e) => e.child(this.ciExtras(card, t)))
        .when(Boolean(row.end) && isBehind(card), (e) => e.child(this.updateExtras(card, t)))
        .when(row.run, (e) => e.child(h_flex().pt(2).gap(10)
          .when(row.failed, (x) => x.child(link(`log-${row.id}`, tr("run_log"), () => this.openViewer({ kind: "log", repo: card.repo, runId: String(row.id), name: row.label, url: row.url, title: card.pr.title, number: card.number }))))
          .child(link(`web-${row.id}`, "GitHub", () => openExternal(row.url)))))
        .when(Boolean(sub), (e) => e.child(sub)));
  }

  issueScreen(url, t) {
    const tr = this.t, card = this.current(), issue = this.issueData.get(url);
    const top = h_flex().h(42).flex_none().px(8).gap(4).items_center().border_b(1).border_color(t.border)
      .child(h_flex().id("issue-back").px(6).h(26).gap(2).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.issueUrl = null; cx.notify(); })
        .child(icon("back", 14, t.muted)).child(div().text_color(t.muted).child(`PR #${card?.number ?? ""}`)))
      .child(div().flex_1())
      .child(h_flex().id("issue-gh").px(8).h(26).gap(5).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => openExternal(url))
        .child(div().text_size(12).text_color(t.muted).child("GitHub")).child(icon("external", 12, t.muted)));
    if (!issue || issue.failed) return v_flex().size_full().child(top).child(div().p(14).text_color(issue ? t.ansi1 : t.dim).child(issue ? tr("issue_failed") : tr("loading")));
    const state = issueState(issue, tr), comments = issue.comments ?? [], now = Date.now();
    return v_flex().size_full().child(top)
      .child(v_flex().id("issue").flex_1().min_h(0).overflow_y_scrollbar()
        .child(v_flex().px(14).pt(14).gap(6)
          .child(div().text_size(15).font_semibold().child(sanitize(issue.title)))
          .child(h_flex().gap(6).items_center().text_size(11.5).text_color(t.dim)
            .child(div().size(8).flex_none().rounded(99).bg(toneColor(t, state.tone)))
            .child(div().text_color(t.muted).child(state.label))
            .child(div().min_w(0).truncate().child(`#${issue.number} · ${sanitize(issue.author?.login ?? "")} · ${relative(now - Date.parse(issue.createdAt), tr)}`)))
          .when((issue.labels ?? []).length > 0, (e) => e.child(h_flex().flex_wrap().gap(4).pt(2).children(issue.labels.map((l) => div().px(6).rounded(5).bg(t.raised).text_size(11).text_color(t.muted).child(sanitize(l.name)))))))
        .when(Boolean(issue.body?.trim()), (e) => e.child(div().px(14).pt(14).text_size(12.5).child(TextView.markdown(`issue-${issue.number}`, sanitize(issue.body)))))
        .when(comments.length > 0, (e) => e.child(this.section(tr("issue_comments", comments.length), t)).child(v_flex().px(14).gap(8).children(comments.slice(-20).map((c, i) =>
          v_flex().w_full().p(10).gap(4).rounded(8).bg(t.raised)
            .child(h_flex().w_full().gap(6).text_size(11).text_color(t.dim).child(div().min_w(0).truncate().child(sanitize(c.author?.login ?? ""))).child(div().flex_1()).child(div().flex_none().child(relative(now - Date.parse(c.createdAt), tr))))
            .child(div().text_size(12.5).child(TextView.markdown(`issue-${issue.number}-c${i}`, sanitize(c.body))))))))
        .child(div().h(16).flex_none()));
  }

  // The viewer pane: a PR's diff or a CI log, wide enough to read.
  loadViewer(target, cx) {
    this.loaded = target.at;
    this.target = target;
    this.files = null; this.lines = null; this.viewError = false; this.file = 0;
    this.threads = []; this.cancelComment();
    const gh = createGh(exec);
    cx.spawn(async (cx) => {
      try {
        if (target.kind === "log") this.lines = sanitize(await gh.failedLog(target.repo, target.runId)).split("\n");
        else {
          this.gh = gh;
          const [diff, head] = await Promise.all([gh.fetchDiff(target.url), gh.fetchHead(target.url)]);
          this.head = head;
          this.files = parseDiff(diff).map((f) => ({ ...f, lines: f.lines.map((l) => ({ ...l, text: sanitize(l.text) })) }));
          this.file = Math.max(0, this.files.findIndex((f) => f.path === target.path));
          await this.loadThreads(target, cx);
        }
      } catch { this.viewError = true; }
      if (this.target === target) cx.notify();
    });
  }

  // Comments are extra: the diff still shows when they can't load.
  async loadThreads(target, cx) {
    try {
      const { threads } = await this.gh.fetchThreads(target.url);
      if (this.target !== target) return;
      this.threads = threads.map((x) => ({ ...x, comments: { nodes: (x.comments?.nodes ?? []).map((c) => ({ author: { login: sanitize(c.author?.login ?? "") }, body: sanitize(c.body) })) } }));
      cx.notify();
    } catch {}
  }

  startComment(row, cx) {
    const at = commentTarget(row);
    if (!at || this.sending) return;
    this.composing = { path: this.files[this.file].path, ...at };
    this.commentError = null;
    this.commentInput.focus();
    cx.notify();
  }

  cancelComment() {
    if (this.sending) return;
    this.composing = null;
    this.commentError = null;
    this.commentInput?.set_value("");
  }

  sendComment(cx) {
    const body = this.commentInput.value().trim(), at = this.composing, target = this.target;
    if (!body || !at || this.sending) return;
    this.sending = true;
    this.commentError = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.gh.comment(target.url, { commitId: this.head, body, ...at });
        this.sending = false;
        this.cancelComment();
        await this.loadThreads(target, cx);
      } catch (error) {
        this.sending = false;
        this.commentError = sanitize(error.message);
      }
      cx.notify();
    });
  }

  composer(t) {
    const tr = this.t, at = this.composing;
    const button = (id, label, primary, action) => h_flex().id(id).h(28).px(12).flex_none().items_center().rounded(6).text_size(12).cursor_pointer()
      .bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground).hover((s) => s.opacity(0.88)).on_click(action).child(label);
    return v_flex().id("composer").w_full().flex_none().p(10).gap(8).border_t(1).border_color(t.border).text_size(12.5)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { this.cancelComment(); cx.notify(); cx.stop_propagation(); }
        else if (e.key === "enter" && (e.modifiers?.platform || e.modifiers?.control)) { this.sendComment(cx); cx.stop_propagation(); }
      })
      .child(div().truncate().text_size(11.5).text_color(t.dim).child(tr("comment_on", `${at.path}:${at.line}`)))
      .child(Textarea.new(this.commentInput).w_full().px(8).py(6).rounded(6).border_1().border_color(t.accent).bg(t.raised).text_color(t.foreground))
      .when(Boolean(this.commentError), (e) => e.child(div().text_size(11.5).text_color(t.ansi1).child(this.commentError)))
      .child(h_flex().w_full().gap(6).items_center().child(div().flex_1().text_size(11).text_color(t.dim).child(appWindow()?.platform === "macos" ? "⌘↵" : "Ctrl+↵"))
        .child(button("comment-cancel", tr("comment_cancel"), false, (_e, cx) => { this.cancelComment(); cx.notify(); }))
        .child(button("comment-send", tr(this.sending ? "comment_sending" : "comment_send"), true, (_e, cx) => this.sendComment(cx))));
  }

  closeViewer() {
    const mine = panes().find((p) => p.mod === MOD);
    if (mine) run("pane.close", { pane: mine.pane });
  }

  viewerRow(l, t) {
    if (l.kind === "comment-head" || l.kind === "comment") {
      return h_flex().w_full().h(20).flex_none().pl(98).items_center().bg(t.raised)
        .text_color(l.kind === "comment" ? t.foreground : t.dim).child(div().whitespace_nowrap().child(l.text || " "));
    }
    if (l.kind === "hunk" || l.kind === "meta") return h_flex().w_full().h(20).flex_none().px(12).items_center().bg(t.raised).text_color(t.dim).child(div().truncate().child(l.text || "⋯"));
    const add = l.kind === "add", del = l.kind === "del";
    const at = commentTarget(l), mine = this.composing;
    const chosen = mine && at && mine.path === this.files[this.file]?.path && mine.line === at.line && mine.side === at.side;
    return h_flex().w_full().h(20).flex_none().items_center().cursor_pointer().when(chosen, (e) => e.bg(t.selected)).when(!chosen && add, (e) => e.bg(t.ansi2 + "18")).when(!chosen && del, (e) => e.bg(t.ansi1 + "18"))
      .child(div().w(38).flex_none().text_right().text_color(t.dim).child(l.oldNo === undefined ? "" : String(l.oldNo)))
      .child(div().w(38).flex_none().text_right().text_color(t.dim).child(l.newNo === undefined ? "" : String(l.newNo)))
      .child(div().w(22).flex_none().text_center().text_color(add ? t.ansi2 : del ? t.ansi1 : t.dim).child(add ? "+" : del ? "-" : ""))
      .child(div().flex_1().whitespace_nowrap().child(l.text));
  }

  viewerBody(t) {
    const tr = this.t, target = this.target;
    if (this.viewError) {
      return v_flex().flex_1().items_center().justify_center().gap(10).px(24)
        .child(div().text_center().text_color(t.muted).child(tr(target.kind === "log" ? "log_failed" : "diff_failed")))
        .child(div().id("gh").px(10).py(5).rounded(6).bg(t.raised).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => openExternal(target.url)).child(tr("open_github")));
    }
    if (target.kind === "log") {
      if (!this.lines) return div().p(14).text_color(t.dim).child(tr("loading"));
      const lines = this.lines;
      return div().flex_1().min_h(0).relative().font_family(mono()).text_size(11.5).child(div().id("log-x").size_full().overflow_x_scrollbar().child(div().min_w(Math.max(600, ...lines.map((l) => l.length * 7 + 40))).h_full().child(
        v_virtual_list("log", lines.length, 20, (i) => String(i), (r) => lines.slice(r.start, r.end).map((l) => div().h(20).flex_none().px(12).whitespace_nowrap().text_color(t.muted).child(l || " "))).size_full())))
        .child(Scrollbar.vertical("log").viewport_from_layout().absolute().inset_0());
    }
    if (!this.files) return div().p(14).text_color(t.dim).child(tr("loading"));
    if (!this.files.length) return div().p(14).text_color(t.dim).child(tr("no_diff"));
    const narrow = (this.size?.width ?? 800) < 620;
    const path = this.files[this.file]?.path;
    const rows = withComments(this.files[this.file]?.lines ?? [], this.threads, path);
    return h_flex().flex_1().min_h(0).items_start()
      .child(v_flex().id("files").w(narrow ? 150 : 220).flex_none().h_full().p(6).gap(1).border_r(1).border_color(t.border).overflow_y_scrollbar().children(this.files.map((f, i) => {
        const { dir, name } = fileLine(f.path);
        return v_flex().id(`vf-${i}`).w_full().flex_none().px(8).py(5).rounded(6).cursor_pointer().when(i === this.file, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { this.file = i; cx.notify(); })
          .child(div().w_full().truncate().text_size(12.5).child(name))
          .child(h_flex().w_full().gap(6).text_size(11).child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(dir)).child(div().flex_none().text_color(t.ansi2).child(`+${f.added}`)).child(div().flex_none().text_color(t.ansi1).child(`−${f.removed}`)));
      })))
      .child(v_flex().flex_1().min_w(0).h_full().child(div().flex_1().min_h(0).w_full().relative().font_family(mono()).text_size(11.5)
        .child(div().id("diff-x").size_full().overflow_x_scrollbar().child(div().w_full().min_w(Math.max(400, ...rows.map((l) => (l.text?.length ?? 0) * 7 + 130))).h_full().child(
          v_virtual_list(`diff-${this.file}`, rows.length, 20, (i) => String(i), (r) => rows.slice(r.start, r.end).map((l) => this.viewerRow(l, t))).on_item_click((key, cx) => this.startComment(rows[Number(key)], cx)).size_full())))
        .child(Scrollbar.vertical(`diff-${this.file}`).viewport_from_layout().absolute().inset_0()))
        .child(this.composing ? this.composer(t) : div().w_full().flex_none().px(12).py(5).border_t(1).border_color(t.border).text_size(11).text_color(t.dim).child(tr("comment_hint"))));
  }

  renderViewer(t, cx) {
    const want = shared(VIEW_KEY);
    if (want && want.at !== this.loaded) this.loadViewer(want, cx);
    const target = this.target;
    return v_flex().id("viewer").size_full().on_size_change((size, cx) => { this.size = size; cx.notify(); })
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .when(Boolean(target), (e) => e
          .child(div().flex_none().font_semibold().child(`#${target.number}`))
          .child(div().min_w(0).truncate().text_color(t.muted).child(target.kind === "log" ? `${target.name} · ${target.title}` : target.title)))
        .child(div().flex_1())
        .when(target?.kind === "diff", (e) => e.child(div().flex_none().text_size(11).text_color(t.ansi2).child(`+${target.additions ?? 0}`)).child(div().flex_none().text_size(11).text_color(t.ansi1).child(`−${target.deletions ?? 0}`)))
        .child(h_flex().id("close").size(26).flex_none().items_center().justify_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => this.closeViewer()).child(icon("cross", 13, t.muted))))
      .when(Boolean(target), (e) => e.child(this.viewerBody(t)));
  }

  render(cx) {
    if (this.watcher) return div(); // a floating block that renders nothing is hidden
    if (!this.viewer) this.noteOpen(panelOpen(layout()), cx);
    this.useLang();
    const t = theme();
    // Opened: catch up at once instead of on the next timer.
    if (!this.viewer && !this.busy && Date.now() - (this.tickedAt ?? 0) > TICK_MS && this.checking()) this.tick(cx);
    const shell = v_flex().size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13);
    // A pane already has Herdr's own frame around it.
    if (this.viewer) return v_flex().size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13).child(this.renderViewer(t, cx));
    this.openRequested(cx);
    const card = this.url ? this.current() : null;
    if (this.url && !card) this.url = null; // it closed while open
    if (card?.pr) this.ensureBypass(card, cx); // local change: may you bypass its rules (merge button)
    return shell.id("pr-flow").track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx)).on_mouse_down("left", () => this.handle.focus())
      .child(this.settingsOpen ? this.settingsScreen(t) : card && this.issueUrl ? this.issueScreen(this.issueUrl, t) : card ? this.detail(card, t) : this.list(t));
  }
}
