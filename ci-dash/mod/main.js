// CI Dash for the Herdr app: GitHub Actions runs, dispatch and artifacts of the
// focused repository. Port of the ci-dash TUI plugin.
//
// Local copy of cybertron288/herdr-mods' ci-dash, in the right panel's stack of
// layouts/main-navigation.json (the CI button in mods/tabs-run toggles it). Two changes:
// - It asks GitHub only while it shows: hidden in the panel's stack (another panel picked,
//   or the panel closed), its timer and the focused-folder lookup do nothing, and it catches
//   up once when shown again (see shown()). So no notifications while it is hidden.
// - Cancel and Rerun ask first: one click shows "Cancel run #N?" with Yes and No.
// - The Runs tab filters by Branch (or Follow my branch: the focused terminal's), Workflow,
//   Status and More (trigger, who started it, Hide bots), each a multi-select dropdown,
//   asked of GitHub rather than picked from the latest 30 (filters.js), and kept per
//   repository in shared state `ci-dash.filters`. The text box searches titles and #numbers.
// - The Spaces sidebar's agent cards open it filtered to an agent's branch (shared "ci-dash.open",
//   see openRequested).
// - Investigate, on a failed run: a new git worktree on a new branch fix/<workflow>-<run>
//   (fixworktree.js), opened as a new space with Claude Code asked to find the root cause and
//   fix it there (investigate.js); claude-<work> for <WorkGitHubOrg>'s repositories, claude else.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState } from "gpui-base";
import { spaces, panes, focused, exec, home, theme, notify, props, layout, shared, setShared, knownAgents, run as runCommand } from "herdr";
import { Gh, resolveRepo, errorHint, safeName } from "./gh.js";
import { relTime, duration, bytes, stateOf, mapLimit, fileType, GLYPH } from "./format.js";
import { Dispatch } from "./dispatch.js";
import {
  EMPTY, STATUSES, TRIGGERS, statusOf, triggerOf, isBot, normalize, branchesOf, isActive, matches, counts, plan, merge,
  branchOptions, workflowOptions, actorOptions, summary,
} from "./filters.js";
import { agentFor, canInvestigate, investigatePrompt } from "./investigate.js";
import { createFixWorktree } from "./fixworktree.js";
import { icon, pill, section, searchBox, filterChip, busy, tint } from "./ui.js";

const POLL_MS = 5000;

// The Runs filters, kept per repository: { "<host>/<owner>/<name>": filter (filters.js) }.
const FILTERS_KEY = "ci-dash.filters";
// { cwd, on, branch, at }: an agent card's CI row in the Spaces sidebar (mods/herdr-spaces-navigation)
// asks for that folder's runs on that branch. Local addition, 2026-11-08.
const OPEN_KEY = "ci-dash.open";
const CHROME = "mods/workspace-chrome";
const MONO_FONT = "JetBrains Mono";
const STATUS_COLOR = { running: (t) => t.working, queued: (t) => t.blocked, failed: (t) => t.ansi1, approval: (t) => t.ansi3, passed: (t) => t.ansi2, cancelled: (t) => t.dim, skipped: (t) => t.dim };

const ART_GROUPS = [
  { id: "available", filter: "Available", color: (t) => t.accent },
  { id: "downloaded", filter: "Downloaded", color: (t) => t.ansi2 },
  { id: "expired", filter: "Expired", color: (t) => t.ansi1 },
];

const isWin = () => /^[A-Za-z]:[\\/]/.test(home());
const sep = (root) => (root.includes("\\") ? "\\" : "/");
const join = (root, ...parts) => [root.replace(/[\\/]+$/, ""), ...parts].join(sep(root));

let lastCwd = null;

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

// A mod pane has no folder of its own, so look at the terminals around it:
// the focused pane, then its tab, then the rest of its space. The last folder
// found stays as a fallback so clicking this panel never loses the repository.
function location() {
  const f = focused();
  const space = spaces().find((s) => s.id === f?.space) || spaces().find((s) => s.active);
  const all = panes();
  const pane = f?.pane ? all.find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  const inTab = all.find((p) => p.tab === f?.tab && p.cwd)?.cwd;
  const spaceTabs = new Set((space?.tabs ?? []).map((tab) => tab.id));
  const inSpace = all.find((p) => spaceTabs.has(p.tab) && p.cwd)?.cwd;
  const cwd = pane?.cwd || f?.cwd || inTab || inSpace || lastCwd || space?.folder;
  if (pane?.cwd || f?.cwd || inTab || inSpace) lastCwd = cwd;
  // The branch is the one shown next to the folder that was chosen.
  const branch = (pane?.cwd ? pane : all.find((p) => p.cwd === cwd && p.branch))?.branch || null;
  return { cwd, on, branch };
}

// gh's and git's own wording for the common "nothing to show here" cases, said plainly.
function friendlyError(text) {
  if (/not a git repository/i.test(text)) return { title: "This folder is not a git repository.", hint: "Focus a terminal inside a repository that has a GitHub remote, and CI runs follows it." };
  if (/no git remotes|none of the git remotes|could not determine.*repo/i.test(text)) return { title: "This repository has no GitHub remote.", hint: "Add one with git remote add origin <url>, or focus a terminal in another repository." };
  if (/Could not resolve to a Repository/i.test(text)) return { title: "None of your GitHub logins can see this repository.", hint: "Log in with an account that has access: gh auth login, then press ⟳." };
  if (/not logged in|gh auth login/i.test(text) && !/Could not start gh/.test(text)) return { title: "GitHub CLI is not logged in.", hint: "Run gh auth login in a terminal, then press ⟳." };
  return null;
}

async function dirExists(dir, on) {
  try {
    const r = isWin()
      ? await exec("pwsh", ["-NoProfile", "-Command", `Test-Path -LiteralPath '${dir.replace(/'/g, "''")}' -PathType Container`], { on })
      : await exec("test", ["-d", dir], { on });
    return isWin() ? r.stdout.trim() === "True" : r.code === 0;
  } catch { return false; }
}

async function openFolder(dir) {
  const [cmd, args] = isWin() ? ["explorer.exe", [dir]] : home().startsWith("/Users/") ? ["open", [dir]] : ["xdg-open", [dir]];
  await exec(cmd, args);
}

export default class CiDash extends View {
  init(given, cx) {
    // Read props once, here, and keep them: props() inside a later callback can
    // answer for another copy. Fall back to props() when the argument is empty.
    this.props = (given && Object.keys(given).length ? given : props()) || {};
    const first = this.props.tab;
    this.tab = ["runs", "dispatch", "artifacts"].includes(first) ? first : "runs";
    this.key = null; this.branch = null;
    this.resolving = false;
    this.repo = null; this.gh = null; this.root = null; this.error = null;
    this.dsp = new Dispatch(this);
    this.runFilter = this.makeFilter("Filter runs…");
    this.artFilter = this.makeFilter("Filter artifacts…");
    // The Runs filters' dropdowns: which one is open, and the search boxes of the long ones.
    this.menu = null; this.runsToken = 0; this.lastRunsAt = 0; this.runsRequests = 1;
    this.branchSearch = this.makeFilter("Filter branches…");
    this.workflowSearch = this.makeFilter("Filter workflows…");
    this.reset();
    cx.timer.every(POLL_MS, (cx) => this.tick(cx));
  }

  makeFilter(placeholder) {
    const state = InputState.new({ placeholder });
    state.on("change", (_e, cx) => cx.notify());
    return state;
  }

  reset() {
    this.runs = []; this.runsLoading = false; this.runsError = null; this.runsLoaded = false;
    this.detail = null;
    this.art = { groups: [], failed: 0, loaded: false, loading: false, error: null };
    this.dl = {}; this.lastDir = ""; this.note = "";
    this.f = { ...EMPTY }; this.menu = null; this.opts = {}; this.runsLocal = false;
    this.artStatus = "all"; this.artType = "all";
    this.runFilter.set_value(""); this.artFilter.set_value("");
    this.branchSearch.set_value(""); this.workflowSearch.set_value("");
    this.dsp.reset();
  }

  /** Props `filter` and `status` pre-fill the filter box and chip of the Runs and Artifacts tabs, once. */
  applyFilterProps() {
    if (this.filterPropsApplied) return;
    this.filterPropsApplied = true;
    const { filter, status, type } = this.props;
    if (filter) { this.runFilter.set_value(String(filter)); this.artFilter.set_value(String(filter)); }
    // The upstream status groups, and this copy's statuses.
    const groups = { live: ["running", "queued"], attention: ["failed", "approval"], passed: ["passed"], other: ["cancelled", "skipped"] };
    if (groups[status]) this.f = { ...this.f, statuses: groups[status] };
    else if (STATUSES.some((s) => s.id === status)) this.f = { ...this.f, statuses: [status] };
    if (ART_GROUPS.some((g) => g.id === status)) this.artStatus = status;
    if (type) this.artType = String(type).toLowerCase().replace(/^\./, "");
  }

  /**
   * Whether this copy shows: in the right panel's stack, only while the panel is open on it;
   * anywhere else (a tab, a pane, a layout without that stack), always.
   */
  shown() {
    const root = layout(), body = findNode(root, "panel-body");
    const own = body?.children?.find((c) => c.content?.mod === "ci-dash");
    if (!own) return true;
    return !findNode(root, "panel")?.hidden && body.active === own.id;
  }

  /** Shown again after being hidden: catch up once on what changed meanwhile. */
  catchUp(cx) {
    if (!this.gh) return;
    if (this.detail) this.pollDetail(cx);
    else if (this.tab === "runs") this.loadRuns(cx, true);
  }

  /** Loads what a tab needs the first time it is shown. */
  enterTab(cx) {
    if (this.tab === "dispatch") this.dsp.load(cx);
    else if (this.tab === "artifacts" && !this.art.loaded && !this.art.loading) this.loadArtifactTab(cx);
  }

  // ---- repository --------------------------------------------------------

  ensureContext(cx) {
    const { cwd, on, branch } = location();
    const key = `${on ?? ""}|${cwd ?? ""}`;
    if (key === this.key) {
      // Follow my branch: a new branch in the focused terminal asks for its runs.
      if (branch && branch !== this.branch) { this.branch = branch; if (this.f?.follow && this.gh) this.loadRuns(cx); }
      return;
    }
    this.key = key;
    this.branch = branch;
    this.resolve(cx, cwd, on);
  }

  resolve(cx, cwd, on) {
    if (this.resolving) { this.pending = { cwd, on }; return; }
    this.resolving = true;
    const override = this.props.repo;
    cx.spawn(async (cx) => {
      try {
        if (!cwd && !override) throw new Error("No folder to look for a repository in.");
        const repo = await resolveRepo({ cwd, on, override });
        const changed = !this.repo || this.repo.slug !== repo.slug || this.repo.host !== repo.host;
        if (changed) {
          this.repo = repo; this.gh = new Gh({ repo, cwd, on }); this.reset(); this.f = this.savedFilter(); this.error = null;
          this.applyFilterProps();
          const top = cwd ? await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null) : null;
          this.root = top && top.code === 0 ? top.stdout.trim() : cwd;
          this.loadRuns(cx);
          this.enterTab(cx);
        } else {
          this.gh.cwd = cwd; this.gh.on = on;
        }
      } catch (e) {
        // The focused folder has no GitHub repository: say so for this folder rather than
        // keep showing the last repository's runs (which read as this tab's CI). A newer
        // context waiting in pending replaces this at once.
        if (!this.pending) {
          this.repo = null; this.gh = null; this.root = null;
          this.reset();
          this.error = e;
        }
      } finally {
        this.resolving = false;
        const next = this.pending; this.pending = null;
        if (next) this.resolve(cx, next.cwd, next.on);
        cx.notify();
      }
    });
  }

  // ---- polling -----------------------------------------------------------

  tick(cx) {
    // Hidden: no GitHub calls (catchUp runs when it shows again).
    if (!this.gh || !this.shown()) return;
    if (this.dsp.locate) this.dsp.tryLocate(cx);
    const d = this.detail;
    if (d) {
      const holding = d.hold && Date.now() < d.hold;
      const live = !stateOf(d.run).done || holding;
      // Back off like the TUI: every 5 s at first, then 10 s, then 30 s.
      const due = d.tick <= 12 || (d.tick <= 60 ? d.tick % 2 === 0 : d.tick % 6 === 0);
      if (live && due) this.pollDetail(cx);
      else cx.notify(); // keeps "3m ago" and running durations fresh
      return;
    }
    // A filter that takes several requests (branches × workflows) refreshes less often, so the
    // list never asks GitHub more than about once per 5 s on average.
    const every = POLL_MS * Math.max(1, this.runsRequests);
    if (this.tab === "runs" && this.runs.some((r) => !stateOf(r).done) && Date.now() - this.lastRunsAt >= every - 500) this.loadRuns(cx, true);
  }

  // ---- runs --------------------------------------------------------------

  /**
   * Fetches the runs the filters ask for (filters.js plan: one GitHub request per branch ×
   * workflow, merged newest first). A newer load (a filter changed) wins over one still
   * running; a silent refresh waits for the one in flight.
   */
  loadRuns(cx, silent = false) {
    const gh = this.gh;
    if (!gh || (silent && this.runsLoading)) return;
    const token = ++this.runsToken;
    const p = plan(gh.rp(), this.f, this.runBranches());
    this.runsLoading = true;
    if (!silent) this.runsError = null;
    cx.spawn(async (cx) => {
      try {
        const lists = await Promise.all(p.requests.map((path) => gh.json(path).then((d) => d?.workflow_runs ?? [])));
        if (this.gh !== gh || token !== this.runsToken) return;
        const runs = merge(lists);
        if (this.runsLoaded) {
          const before = new Map(this.runs.map((r) => [r.id, stateOf(r).done]));
          for (const r of runs) if (before.get(r.id) === false && stateOf(r).done) this.announce(r);
        }
        this.runs = runs; this.runsLoaded = true; this.runsError = null;
        this.runsLocal = p.local; this.runsRequests = p.requests.length;
      } catch (e) {
        if (this.gh === gh && token === this.runsToken && (!silent || !this.runs.length)) this.runsError = e;
      } finally {
        if (token === this.runsToken) { this.runsLoading = false; this.lastRunsAt = Date.now(); }
        cx.notify();
      }
    });
    cx.notify();
  }

  // ---- Runs filters ------------------------------------------------------

  runBranches() { return branchesOf(this.f, this.branch); }

  repoKey() { return this.repo ? `${this.repo.host}/${this.repo.slug}` : null; }

  savedFilter() { return normalize(shared(FILTERS_KEY)?.[this.repoKey()]); }

  /** A filter changed: keep it for this repository and ask GitHub again. */
  setFilter(change, cx) {
    this.f = { ...this.f, ...change };
    const key = this.repoKey();
    if (key) setShared(FILTERS_KEY, { ...(shared(FILTERS_KEY) ?? {}), [key]: this.f });
    this.loadRuns(cx);
    cx.notify();
  }

  /** Ticks or unticks one choice. Picking a branch by hand stops following the terminal's. */
  toggleIn(key, value, cx, same = (a, b) => a === b) {
    const list = this.f[key];
    const next = list.some((x) => same(x, value)) ? list.filter((x) => !same(x, value)) : [...list, value];
    this.setFilter(key === "branches" ? { branches: next, follow: false } : { [key]: next }, cx);
  }

  clearAllFilters(cx) {
    this.runFilter.set_value("");
    this.menu = null;
    this.setFilter({ ...EMPTY }, cx);
  }

  /**
   * A press anywhere outside the open dropdown closes it: in this panel, in a terminal,
   * anywhere in the window. It arrives before the press reaches anything, so openMenu knows
   * when the press that closed a dropdown was on that dropdown's own button.
   */
  dismissMenu(cx) {
    if (!this.menu) return;
    this.dismissed = { id: this.menu, at: Date.now() };
    this.menu = null;
    cx.notify();
  }

  /** Opens a filter's dropdown, or closes it, loading its choices the first time. */
  openMenu(id, cx) {
    // The press on this dropdown's own button already closed it (dismissMenu): leave it closed.
    const justClosed = !this.menu && this.dismissed?.id === id && Date.now() - this.dismissed.at < 1000;
    this.dismissed = null;
    if (justClosed) { cx.notify(); return; }
    this.menu = this.menu === id ? null : id;
    const gh = this.gh;
    const load = (field, fetch) => {
      const v = this.opts[field];
      if (!gh || v === "loading" || (v !== undefined && !v?.error)) return;
      this.opts[field] = "loading";
      cx.spawn(async (cx) => {
        let value;
        try { value = await fetch(); } catch (e) { value = { error: String(e?.message || e) }; }
        if (this.gh === gh) this.opts[field] = value;
        cx.notify();
      });
    };
    if (this.menu === "branch") load("branches", async () => (await gh.listBranches()).map((b) => b.name));
    if (this.menu === "workflow") load("workflows", async () => (await gh.listWorkflows()).filter((w) => w.state === "active"));
    if (this.menu === "more") load("login", () => gh.getLogin());
    cx.notify();
  }

  announce(run) {
    const st = stateOf(run);
    notify({
      title: `CI ${st.label}: ${run.name || "workflow"}`,
      body: `#${run.run_number ?? "?"} · ${run.head_branch || ""} · ${duration(run.run_started_at || run.created_at, run.updated_at)}`,
      level: st.kind === "success" ? "success" : st.kind === "failure" ? "error" : "info",
    });
  }

  openRun(id, cx) {
    this.detail = { id, run: this.runs.find((r) => r.id === id) || null, jobs: [], artifacts: [], artLoaded: false, artError: null, error: null, tick: 0, inFlight: false, live: false, hold: 0, attempt: 0 };
    this.tab = "runs";
    this.note = "";
    this.pollDetail(cx);
    cx.notify();
  }

  pollDetail(cx) {
    const d = this.detail, gh = this.gh;
    if (!d || !gh || d.inFlight) return;
    d.inFlight = true;
    cx.spawn(async (cx) => {
      try {
        const [run, jobs] = await Promise.all([gh.getRun(d.id), gh.listJobs(d.id)]);
        if (this.detail !== d) return;
        // Right after a rerun GitHub can still answer with the old attempt.
        const stale = d.hold && Date.now() < d.hold && run.run_attempt === d.attempt;
        d.run = stale ? { ...run, status: "queued", conclusion: null } : run;
        d.jobs = stale ? [] : jobs;
        d.error = null; d.tick += 1;
        const st = stateOf(d.run);
        if (!st.done) d.live = true;
        if (st.done) {
          if (!d.artLoaded) {
            d.artifacts = await gh.listArtifacts(d.id).catch((e) => { d.artError = e; return []; });
            d.artLoaded = true;
          }
          if (d.live) { d.live = false; this.announce(run); }
        }
      } catch (e) {
        if (this.detail === d) d.error = e;
      } finally {
        d.inFlight = false;
        cx.notify();
      }
    });
  }

  act(label, fn, cx) {
    this.note = `${label}…`;
    cx.notify();
    cx.spawn(async (cx) => {
      try { await fn(); this.note = ""; } catch (e) { this.note = `${label} failed: ${e.message || e}`; }
      cx.notify();
    });
  }

  /** The first click on Cancel or Rerun: ask, for this run only. */
  ask(kind, cx) {
    this.confirming = { kind, id: this.detail?.id };
    cx.notify();
  }

  /** "Cancel run #N?" / "Rerun #N on GitHub?", with Yes and No, under the run's buttons. */
  confirmBar(kind, run, t) {
    const what = kind === "cancel" ? `Cancel run #${run.run_number} on GitHub?` : `Rerun #${run.run_number} on GitHub?`;
    return h_flex().flex_none().px(12).py(8).gap(8).items_center().border_b(1).border_color(t.border).bg(tint(t.blocked, "14"))
      .child(div().flex_1().min_w(0).text_size(12).text_color(t.blocked).child(what))
      .child(this.button(`${kind}-yes`, kind === "cancel" ? "Yes, cancel" : "Yes, rerun", (cx) => {
        this.confirming = null;
        if (kind === "cancel") this.cancel(cx); else this.rerun(cx);
      }, t, { primary: true }))
      .child(this.button(`${kind}-no`, "No", (cx) => { this.confirming = null; cx.notify(); }, t));
  }

  cancel(cx) {
    const d = this.detail;
    if (d) this.act("Cancel", async () => { await this.gh.cancelRun(d.id); this.pollDetail(cx); }, cx);
  }

  rerun(cx) {
    const d = this.detail;
    if (!d) return;
    this.act("Rerun", async () => {
      await this.gh.rerunRun(d.id);
      Object.assign(d, { artLoaded: false, artifacts: [], tick: 0, live: false, hold: Date.now() + 20000, attempt: d.run?.run_attempt ?? 0 });
      this.pollDetail(cx);
    }, cx);
  }

  /**
   * A new worktree on a new branch for the fix (fixworktree.js), opened as a new space with
   * Claude Code asked for the failed run's root cause and a fix (investigate.js).
   */
  investigate(cx) {
    const d = this.detail, wf = d?.run, repo = this.repo, gh = this.gh;
    if (!wf || !repo || !gh || this.investigating) return;
    if (!this.root) { this.note = "Investigate needs the repository's folder: focus a terminal in it."; cx.notify(); return; }
    const key = agentFor(repo), root = this.root, on = gh.on ?? null, jobs = d.jobs;
    this.investigating = wf.id;
    this.note = `Making a worktree for #${wf.run_number}…`;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const agent = (await knownAgents().catch(() => [])).find((a) => a.key === key && a.installed);
        if (!agent) throw new Error(`Herdr doesn't find ${key} installed.`);
        const userHome = on ? (await exec("sh", ["-c", 'printf %s "$HOME"'], { on })).stdout.trim() : home();
        const wt = await createFixWorktree(exec, { root, on, home: userHome, run: wf });
        runCommand("space.new", { folder: wt.path, tab: `RCA #${wf.run_number}`, argv: agent.run, task: investigatePrompt(repo, wf, jobs, wt), ...(on ? { machine: on } : {}) });
        this.note = "";
        notify({ title: `Investigating #${wf.run_number}`, body: `${agent.name} in a new worktree on ${wt.branch}.`, level: "success", timeout: 3000 });
      } catch (e) {
        this.note = `Investigate: nothing was started. ${e?.message || e}`;
        notify({ title: `Couldn't investigate #${wf.run_number}`, body: String(e?.message || e), level: "error" });
      } finally {
        this.investigating = null;
        cx.notify();
      }
    });
  }

  openWeb(cx) {
    const d = this.detail;
    if (d) this.act("Open run", () => this.gh.openRunWeb(d.id), cx);
  }

  // ---- artifacts ---------------------------------------------------------

  loadArtifactTab(cx) {
    const gh = this.gh, art = this.art;
    if (!gh || art.loading) return;
    art.loading = true; art.error = null;
    cx.spawn(async (cx) => {
      let failed = 0, firstError = null;
      try {
        const list = await gh.listWorkflows();
        const workflows = list.filter((w) => w.path?.startsWith(".github/workflows/") && w.state !== "deleted");
        const groups = await mapLimit(workflows, 6, async (workflow) => {
          try {
            for (const run of await gh.latestRuns(workflow.id, 5)) {
              const artifacts = await gh.listArtifacts(run.id);
              if (artifacts.length) return { workflow, run, artifacts };
            }
            return null;
          } catch (e) { failed += 1; firstError = firstError || e; return null; }
        });
        const found = groups.filter(Boolean);
        if (!found.length && firstError) throw firstError;
        const newest = (g) => Math.max(0, ...g.artifacts.map((a) => Date.parse(a.created_at || "") || 0));
        if (this.gh !== gh) return;
        art.groups = found.sort((a, b) => newest(b) - newest(a));
        art.failed = failed; art.loaded = true;
      } catch (e) {
        if (this.gh === gh) art.error = e;
      } finally {
        art.loading = false;
        cx.notify();
      }
    });
    cx.notify();
  }

  download(runId, artifact, cx) {
    const key = `${runId}:${artifact.id}`;
    if (!this.gh || !this.root || this.dl[key]?.state === "busy") return;
    if (artifact.expired) { this.note = `Artifact "${artifact.name}" has expired.`; cx.notify(); return; }
    const dir = join(this.root, ".ci-dash", "artifacts", String(runId), safeName(artifact.name));
    const gh = this.gh;
    this.dl[key] = { state: "busy" };
    cx.spawn(async (cx) => {
      try {
        await gh.downloadArtifact(runId, artifact.name, dir);
        this.dl[key] = { state: "done", dir };
        this.lastDir = dir;
      } catch (e) {
        this.dl[key] = { state: "error", msg: String(e.message || e) };
      }
      cx.notify();
    });
    cx.notify();
  }

  openArtifactsFolder(cx) {
    if (!this.root) return;
    const candidates = [this.lastDir, join(this.root, ".ci-dash", "artifacts")].filter(Boolean);
    cx.spawn(async (cx) => {
      for (const dir of candidates) {
        if (await dirExists(dir)) {
          try { await openFolder(dir); this.note = `Opened ${dir}`; } catch (e) { this.note = `Could not open ${dir}: ${e}`; }
          cx.notify();
          return;
        }
      }
      this.note = `No artifacts downloaded yet. They go to ${candidates[candidates.length - 1]}`;
      cx.notify();
    });
  }

  // ---- UI pieces ---------------------------------------------------------

  color(kind, t) {
    return { success: t.ansi2, failure: t.ansi1, warning: t.ansi3, running: t.working, queued: t.blocked, neutral: t.dim }[kind] ?? t.dim;
  }

  // Spinning icons paint above everything, a dropdown too: while one is open, running is a still dot.
  icon(state, t) {
    if (state.kind === "running" && !this.menu) return svg(icon("spinner")).size(14).flex_none().text_color(t.working).spin(900);
    return div().w(14).flex_none().text_center().text_size(13).text_color(this.color(state.kind, t)).child(GLYPH[state.kind] ?? "•");
  }

  /** The tinted status pill: `passed`, `failed`, `running`… */
  statePill(state, t) {
    const label = state.label === "success" ? "passed" : state.label;
    const spin = state.kind === "running" && !this.menu;
    return pill(t, { label, color: this.color(state.kind, t), glyph: spin ? undefined : GLYPH[state.kind], spin });
  }

  /** Refreshes the tab shown: the Revive panel's button (refresh.svg, a spinner while it loads). */
  refreshButton(t) {
    const enabled = Boolean(this.gh);
    const loading = enabled && (this.tab === "artifacts" ? this.art.loading : this.tab === "dispatch" ? this.dsp.loading
      : this.detail ? this.detail.inFlight : this.runsLoading);
    return div().id("refresh").size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim)
      .when(enabled, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => this.refresh(cx)))
      .child(loading ? svg(icon("spinner")).size(13).spin(900) : svg(icon("refresh")).size(13));
  }

  refresh(cx) {
    if (this.tab === "artifacts") this.loadArtifactTab(cx);
    else if (this.tab === "dispatch") { this.dsp.loaded = false; this.dsp.reset(); this.dsp.load(cx); }
    else if (this.detail) { this.detail.artLoaded = false; this.pollDetail(cx); }
    else this.loadRuns(cx);
  }

  button(id, label, onClick, t, { primary = false, active = false, disabled = false } = {}) {
    return div().id(id).h(26).px(10).flex_none().flex().items_center().rounded(6).text_size(12)
      .when(primary, (e) => e.bg(disabled ? t.raised : t.solid).text_color(disabled ? t.dim : t.solid_foreground))
      .when(!primary, (e) => e.bg(t.background).border_1().border_color(active ? t.accent : t.border).text_color(disabled ? t.dim : active ? t.accent : t.foreground))
      .when(!disabled, (e) => e.cursor_pointer().hover((s) => primary ? s.opacity(0.9) : s.bg(t.hover)).on_click((_e, cx) => onClick(cx)))
      .child(label);
  }

  header(t, cx) {
    const onArtifacts = this.tab === "artifacts";
    const tab = (id, label, count) => {
      const active = this.tab === id;
      return h_flex().id(`tab-${id}`).h(28).px(10).gap(6).flex_none().items_center().rounded(8).text_size(12)
        .bg(active ? t.raised : t.background).border_1().border_color(active ? t.border : t.background)
        .text_color(active ? t.foreground : t.muted).cursor_pointer().hover((s) => s.bg(active ? t.raised : t.hover))
        .on_click((_e, cx) => {
          this.tab = id; this.note = ""; this.menu = null;
          if (id === "runs") this.detail = null;
          this.enterTab(cx);
          cx.notify();
        })
        .child(label)
        .when(count != null, (e) => e.child(div().h(16).px(6).rounded(8).flex().items_center().text_size(10)
          .bg(active ? t.hover : t.raised).text_color(t.dim).child(String(count))));
    };
    const artifactCount = this.art.groups.reduce((sum, g) => sum + g.artifacts.length, 0);
    const inRun = this.tab === "runs" && Boolean(this.detail);
    return v_flex().flex_none()
      .child(h_flex().h(42).flex_none().px(14).gap(4).items_center().border_b(1).border_color(t.border)
        .when(inRun, (e) => e.pl(8))
        .child(inRun ? this.backButton(t) : div().font_semibold().flex_none().child("CI runs"))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(this.repo ? this.repo.slug : ""))
        .when(onArtifacts, (e) => e.child(div().id("folder").size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(this.root ? t.dim : t.border)
          .when(Boolean(this.root), (e) => e.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => this.openArtifactsFolder(cx)))
          .tooltip("Open the artifacts folder").child(svg(icon("external")).size(14))))
        .child(this.refreshButton(t)))
      .child(h_flex().h(40).flex_none().px(10).gap(4).items_center().border_b(1).border_color(t.border)
        .child(tab("runs", "Runs", this.runsLoaded ? this.shownRuns().length : null))
        .child(tab("dispatch", "Dispatch", this.dsp.loaded ? this.dsp.workflows.length : null))
        .child(tab("artifacts", "Artifacts", this.art.loaded ? artifactCount : null)));
  }

  // Inside a run: back to the list, at the top where the title is, drawn like the PRs panel's
  // back button, a borderless chevron and a dim label (the user's ask, 2026-11-10).
  backButton(t) {
    return h_flex().id("back").px(6).h(26).gap(2).flex_none().items_center().rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.detail = null; this.confirming = null; cx.notify(); })
      .child(svg(icon("back")).size(14).flex_none().text_color(t.muted))
      .child(div().text_color(t.muted).child("Runs"));
  }

  message(t, title, detail) {
    return v_flex().flex_1().min_h(0).p(16).gap(6).child(div().text_color(t.foreground).child(title)).when(Boolean(detail), (e) => e.child(div().text_size(12).text_color(t.dim).child(detail)));
  }

  errorView(t, error) {
    const text = error?.message || String(error);
    const friendly = friendlyError(text);
    return friendly ? this.message(t, friendly.title, friendly.hint) : this.message(t, text, errorHint(error));
  }

  /** Title and #number on top, then pills: branch, status, duration, trigger. */
  runRow(r, t) {
    const st = stateOf(r), now = Date.now();
    const dur = duration(r.run_started_at || r.created_at, st.done ? r.updated_at : now);
    const by = [r.name, r.actor?.login].filter(Boolean).join(" · ");
    return v_flex().id(`run-${r.id}`).w_full().flex_none().px(14).py(8).gap(6).cursor_pointer().when(!this.menu, (e) => e.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => this.openRun(r.id, cx))
      .child(h_flex().gap(10).items_center()
        .child(this.icon(st, t))
        .child(div().flex_1().min_w(0).truncate().text_size(14).child(r.display_title || r.name || `Run ${r.id}`))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(`#${r.run_number}`))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(relTime(r.created_at, now))))
      .child(h_flex().pl(24).flex_wrap().gap(6).items_center()
        .when(Boolean(r.head_branch), (e) => e.child(pill(t, { label: r.head_branch, symbol: "branch", code: true })))
        .child(this.statePill(st, t))
        .when(Boolean(dur), (e) => e.child(pill(t, { label: dur })))
        .when(Boolean(r.event) && r.event !== "push", (e) => e.child(pill(t, { label: r.event.replace(/_/g, " "), color: t.accent })))
        .when((r.run_attempt ?? 1) > 1, (e) => e.child(pill(t, { label: `attempt ${r.run_attempt}` })))
        .when(Boolean(by), (e) => e.child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(by))));
  }

  clearRunFilters(cx) { this.clearAllFilters(cx); }

  /** The runs that pass the filters and the search box, of those fetched. */
  shownRuns() {
    const q = this.runFilter.value().trim().toLowerCase();
    return this.runs.filter((r) => matches(r, this.f, this.runBranches(), q));
  }

  runsView(t) {
    const q = this.runFilter.value().trim().toLowerCase();
    const shown = this.shownRuns();
    const filtering = isActive(this.f) || Boolean(q);
    let list;
    if (this.runsError && !this.runs.length) list = this.errorView(t, this.runsError);
    else if (!this.runsLoaded) list = busy(t, "Loading runs…");
    else if (!shown.length) {
      list = v_flex().p(16).gap(8).items_start()
        .child(div().text_size(12).text_color(t.dim).child(filtering ? "No run matches the filters." : "No workflow runs yet."))
        .when(filtering, (e) => e.child(this.button("clear-run-filters", "Clear filters", (cx) => this.clearAllFilters(cx), t)));
    } else list = v_flex().children(shown.map((r) => this.runRow(r, t)));
    const count = `${shown.length} run${shown.length === 1 ? "" : "s"}`;
    const note = !this.runsLoaded ? "" : this.runsLocal ? `${count} · among the latest 100 (too many branch × workflow pairs to ask for)` : count;

    return v_flex().flex_1().min_h(0)
      .child(v_flex().flex_none().px(12).pt(10).pb(6).gap(8)
        .child(searchBox(t, "run-filter", this.runFilter, { right: q ? `${shown.length}/${this.runs.length}` : "", onClear: (cx) => { this.runFilter.set_value(""); cx.notify(); } }))
        .child(this.filterBar(t))
        .child(h_flex().h(16).gap(6).items_center().text_size(11).text_color(t.dim)
          .child(div().flex_1().min_w(0).truncate().child(note))
          .when(isActive(this.f), (e) => e.child(div().id("clear-all").flex_none().cursor_pointer().text_color(t.accent)
            .hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => this.clearAllFilters(cx)).child("Clear all")))))
      // The dropdown opens over the list; a press beside it closes it and reaches nothing under it.
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("runs-scroll").size_full().overflow_y_scrollbar().pb(8).child(list))
        .when(Boolean(this.menu), (e) => e
          .child(div().id("menu-backdrop").absolute().inset_0().on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); this.menu = null; cx.notify(); }))
          .child(this.menuView(t))));
  }

  /** Branch, Workflow, Status and More: each a dropdown, tinted while it filters. */
  filterBar(t) {
    const f = this.f, login = typeof this.opts.login === "string" ? this.opts.login : null;
    const statusLabels = f.statuses.map((id) => (STATUSES.find((s) => s.id === id)?.label ?? id).split(" /")[0]);
    const more = [
      ...f.triggers.map((id) => (TRIGGERS.find((x) => x.id === id)?.label ?? id).split(" (")[0]),
      ...f.actors.map((a) => (a === login ? "Me" : a)),
      ...(f.hideBots ? ["No bots"] : []),
    ];
    const button = (id, label, on, lead = null) => {
      const open = this.menu === id;
      return h_flex().id(`fb-${id}`).flex_1().min_w(0).h(28).pl(7).pr(5).gap(3).items_center().rounded(7).text_size(12).cursor_pointer()
        .border_1().border_color(open ? t.accent : on ? tint(t.accent, "66") : t.border)
        .bg(on ? tint(t.accent, "1a") : t.background).text_color(on ? t.accent : t.muted)
        .hover((s) => s.bg(on ? tint(t.accent, "26") : t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => this.openMenu(id, cx))
        .when(Boolean(lead), (e) => e.child(svg(icon(lead)).size(11).flex_none()))
        .child(div().flex_1().min_w(0).truncate().child(label))
        .child(svg(`${CHROME}/chevron-down.svg`).size(11).flex_none());
    };
    const branchLabel = f.follow ? this.branch ?? "My branch" : summary("Branch", f.branches);
    return h_flex().gap(4)
      .child(button("branch", branchLabel, f.follow || f.branches.length > 0, f.follow ? "branch" : null))
      .child(button("workflow", summary("Workflow", f.workflows.map((w) => w.name)), f.workflows.length > 0))
      .child(button("status", summary("Status", statusLabels), f.statuses.length > 0))
      .child(button("more", summary("More", more), more.length > 0));
  }

  /** The open filter's dropdown, over the list: tick any number of choices. */
  menuView(t) {
    const id = this.menu, f = this.f, branches = this.runBranches();
    const q = this.runFilter.value().trim().toLowerCase();
    const stop = (_e, cx) => cx.stop_propagation();
    const box = v_flex().id(`menu-${id}`).absolute().top(2).left(12).right(12).p(6).gap(2).rounded(10)
      .bg(t.popover).border_1().border_color(t.border).on_mouse_down("left", stop).on_click(stop)
      .on_mouse_down_out((_e, cx) => this.dismissMenu(cx));
    const quiet = (text) => div().px(6).py(6).text_size(12).text_color(t.dim).child(text);
    const line = () => div().mx(6).my(4).h(1).flex_none().bg(t.border);
    const title = (key, text, clear) => h_flex().h(26).px(6).gap(8).items_center()
      .child(div().flex_1().text_size(11).font_semibold().text_color(t.dim).child(text))
      .when(Boolean(clear), (e) => e.child(div().id(`menu-clear-${key}`).cursor_pointer().text_size(11).text_color(t.accent)
        .hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => { cx.stop_propagation(); clear(cx); }).child("Clear")));
    const check = (on) => div().size(14).flex_none().flex().items_center().justify_center().rounded(4).border_1()
      .border_color(on ? t.accent : t.input).bg(on ? t.accent : t.background)
      .when(on, (e) => e.child(svg(`${CHROME}/check.svg`).size(10).text_color(t.accent_foreground)));
    const row = (key, on, label, { tag = "", count = null, dot = null, mono = false, onClick }) =>
      h_flex().id(`opt-${id}-${key}`).h(28).flex_none().px(6).gap(8).items_center().rounded(6).cursor_pointer().text_size(12.5)
        .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
        .child(check(on))
        .when(Boolean(dot), (e) => e.child(div().size(7).flex_none().rounded(4).bg(dot)))
        .child(div().flex_1().min_w(0).truncate().text_color(on ? t.foreground : t.muted).when(mono, (e) => e.font_family(MONO_FONT)).child(label))
        .when(Boolean(tag), (e) => e.child(div().flex_none().text_size(10.5).text_color(t.dim).child(tag)))
        .when(count !== null, (e) => e.child(div().w(24).flex_none().text_right().text_size(11).text_color(t.dim).child(String(count))));
    const scroll = (key, children, maxH = 280) => v_flex().id(`menu-scroll-${key}`).max_h(maxH).overflow_y_scrollbar().children(children);
    const state = (v, what) => (v === "loading" || v === undefined ? quiet(`Loading ${what}…`) : v?.error ? quiet(`Could not load ${what}: ${v.error}`) : null);
    // Counts are of the runs fetched, so only for what GitHub wasn't asked to filter by.
    const askedStatus = f.statuses.length === 1 && Boolean(STATUSES.find((s) => s.id === f.statuses[0])?.api);
    const askedTrigger = f.triggers.length === 1 && f.triggers[0] !== "other";
    const askedActor = f.actors.length === 1;

    if (id === "branch") {
      const v = this.opts.branches, s = this.branchSearch.value().trim().toLowerCase();
      const opts = branchOptions(Array.isArray(v) ? v : [], { defaultBranch: this.repo?.defaultBranch, current: this.branch, chosen: f.branches, runs: this.runs })
        .filter((o) => !s || o.name.toLowerCase().includes(s));
      return box
        .child(title("branch", "BRANCH", f.branches.length || f.follow ? (cx) => this.setFilter({ branches: [], follow: false }, cx) : null))
        .child(row("follow", f.follow, "Follow my branch", { tag: this.branch ?? "no branch here", onClick: (cx) => this.setFilter({ follow: !f.follow }, cx) }))
        .child(line())
        .child(div().px(2).pb(4).child(searchBox(t, "branch-search", this.branchSearch, { onClear: (cx) => { this.branchSearch.set_value(""); cx.notify(); } })))
        .child(scroll("branch", opts.map((o, i) => row(`b${i}`, !f.follow && f.branches.includes(o.name), o.name,
          { tag: o.tag, mono: true, onClick: (cx) => this.toggleIn("branches", o.name, cx) }))))
        .when(!Array.isArray(v), (e) => e.child(state(v, "all branches")))
        .when(Array.isArray(v) && !opts.length, (e) => e.child(quiet("No branch matches.")));
    }
    if (id === "workflow") {
      const v = this.opts.workflows, s = this.workflowSearch.value().trim().toLowerCase();
      const opts = workflowOptions(Array.isArray(v) ? v : [], { chosen: f.workflows, runs: this.runs }).filter((w) => !s || w.name.toLowerCase().includes(s));
      return box
        .child(title("workflow", "WORKFLOW", f.workflows.length ? (cx) => this.setFilter({ workflows: [] }, cx) : null))
        .child(div().px(2).pb(4).child(searchBox(t, "workflow-search", this.workflowSearch, { onClear: (cx) => { this.workflowSearch.set_value(""); cx.notify(); } })))
        .child(scroll("workflow", opts.map((w, i) => row(`w${i}`, f.workflows.some((x) => x.id === w.id), w.name,
          { tag: w.dynamic ? "dynamic" : "", onClick: (cx) => this.toggleIn("workflows", { id: w.id, name: w.name }, cx, (a, b) => a.id === b.id) }))))
        .when(!Array.isArray(v), (e) => e.child(state(v, "all workflows")))
        .when(Array.isArray(v) && !opts.length, (e) => e.child(quiet("No workflow matches.")));
    }
    if (id === "status") {
      const c = askedStatus ? null : counts(this.runs, f, branches, q, "statuses", statusOf);
      return box
        .child(title("status", "STATUS", f.statuses.length ? (cx) => this.setFilter({ statuses: [] }, cx) : null))
        .children(STATUSES.map((s) => row(s.id, f.statuses.includes(s.id), s.label,
          { dot: STATUS_COLOR[s.id](t), count: c ? c.get(s.id) ?? 0 : null, onClick: (cx) => this.toggleIn("statuses", s.id, cx) })));
    }
    // More: what started a run, and who.
    const login = typeof this.opts.login === "string" ? this.opts.login : null;
    const tc = askedTrigger ? null : counts(this.runs, f, branches, q, "triggers", triggerOf);
    const ac = askedActor ? null : counts(this.runs, f, branches, q, "actors", (r) => r.actor?.login);
    const bots = counts(this.runs, f, branches, q, "hideBots", (r) => isBot(r.actor)).get(true) ?? 0;
    const people = actorOptions(this.runs, { me: login, chosen: f.actors });
    return box
      .child(title("trigger", "TRIGGER", f.triggers.length ? (cx) => this.setFilter({ triggers: [] }, cx) : null))
      .children(TRIGGERS.map((x) => row(x.id, f.triggers.includes(x.id), x.label,
        { count: tc ? tc.get(x.id) ?? 0 : null, onClick: (cx) => this.toggleIn("triggers", x.id, cx) })))
      .child(line())
      .child(title("actor", "STARTED BY", f.actors.length || f.hideBots ? (cx) => this.setFilter({ actors: [], hideBots: false }, cx) : null))
      .child(row("bots", f.hideBots, "Hide bots", { tag: bots ? `${bots} bot run${bots === 1 ? "" : "s"}` : "", onClick: (cx) => this.setFilter({ hideBots: !f.hideBots }, cx) }))
      .child(scroll("actor", people.map((a, i) => row(`a${i}`, f.actors.includes(a.login), a.login === login ? `Me (${a.login})` : a.login,
        { tag: a.bot ? "bot" : "", count: ac ? ac.get(a.login) ?? 0 : null, onClick: (cx) => this.toggleIn("actors", a.login, cx) })), 180))
      .when(this.opts.login === "loading", (e) => e.child(quiet("Looking up your GitHub login…")));
  }

  stepRow(s, t) {
    const st = stateOf(s);
    return h_flex().h(22).flex_none().pl(32).pr(14).gap(8).items_center().text_size(12).text_color(st.done ? t.muted : t.foreground)
      .child(this.icon(st, t))
      .child(div().flex_1().min_w(0).truncate().child(s.name))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(s.started_at && s.completed_at ? duration(s.started_at, s.completed_at) : ""));
  }

  jobBlock(j, t) {
    const st = stateOf(j), now = Date.now();
    return v_flex().flex_none().pb(4)
      .child(h_flex().h(28).flex_none().px(14).gap(8).items_center().font_semibold()
        .child(this.icon(st, t))
        .child(div().flex_1().min_w(0).truncate().child(j.name))
        .child(div().flex_none().text_size(11).text_color(t.muted).child(j.started_at ? duration(j.started_at, j.completed_at ? Date.parse(j.completed_at) : now) : "")))
      .children((j.steps || []).map((s) => this.stepRow(s, t)));
  }

  artifactStatus(runId, a) {
    if (a.expired) return "expired";
    return this.dl[`${runId}:${a.id}`]?.state === "done" ? "downloaded" : "available";
  }

  /** Name and action on top, then pills: size, age, and what happened to it. */
  artifactRow(runId, a, t) {
    const key = `${runId}:${a.id}`, dl = this.dl[key];
    const busy = dl?.state === "busy";
    const action = a.expired ? "" : busy ? "Downloading…" : dl?.state === "error" ? "Retry" : dl?.state === "done" ? "Again" : "Download";
    return v_flex().id(`art-${key}`).w_full().flex_none().px(14).py(8).gap(6)
      .when(!a.expired, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.download(runId, a, cx)))
      .child(h_flex().gap(10).items_center()
        .child(svg(icon("package")).size(15).flex_none().text_color(a.expired ? t.dim : t.accent))
        .child(div().flex_1().min_w(0).truncate().text_size(14).text_color(a.expired ? t.dim : t.foreground).child(a.name))
        .child(div().flex_none().text_size(11).text_color(t.accent).child(action)))
      .child(h_flex().pl(25).flex_wrap().gap(6).items_center()
        .when(Boolean(fileType(a.name)), (e) => e.child(pill(t, { label: `.${fileType(a.name)}`, color: t.accent, code: true })))
        .when(Number.isFinite(a.size_in_bytes), (e) => e.child(pill(t, { label: bytes(a.size_in_bytes) })))
        .when(Boolean(a.created_at), (e) => e.child(pill(t, { label: relTime(a.created_at) })))
        .when(a.expired, (e) => e.child(pill(t, { label: "expired", color: t.ansi1 })))
        .when(dl?.state === "done", (e) => e.child(pill(t, { label: "downloaded", glyph: "✓", color: t.ansi2 })))
        .when(dl?.state === "error", (e) => e.child(pill(t, { label: "failed", glyph: "✕", color: t.ansi1 })))
        .when(busy, (e) => e.child(pill(t, { label: "downloading", spin: true, color: t.working })))
        .when(dl?.state === "done" || dl?.state === "error", (e) => e.child(div().min_w(0).truncate().text_size(11)
          .text_color(dl?.state === "error" ? t.ansi1 : t.dim).child(dl.state === "error" ? dl.msg : dl.dir))));
  }

  detailView(t) {
    const d = this.detail, run = d.run;
    if (!run) return d.error ? this.errorView(t, d.error) : busy(t, "Loading run…");
    const st = stateOf(run), now = Date.now();
    const dur = duration(run.run_started_at || run.created_at, st.done ? run.updated_at : now);
    // A question asked for this run, still about the button it showed for (a run that
    // finished meanwhile has no Cancel to confirm).
    const asking = this.confirming?.id === d.id ? this.confirming.kind : null;
    const confirm = asking === "cancel" ? !st.done : asking === "rerun" ? st.done : false;
    return v_flex().flex_1().min_h(0)
      .child(h_flex().flex_none().px(12).py(8).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1())
        .child(this.button("web", "Open", (cx) => this.openWeb(cx), t))
        .when(canInvestigate(run, d.jobs), (e) => e.child(this.button("investigate",
          h_flex().gap(5).items_center().child(image("icons/claude.svg").size(12).flex_none()).child(this.investigating ? "Preparing…" : "Investigate"),
          (cx) => this.investigate(cx), t, { disabled: Boolean(this.investigating) })
          .tooltip(`A new worktree and branch for the fix, with Claude Code (${agentFor(this.repo)}) in a new space`)))
        .when(!st.done, (e) => e.child(this.button("cancel", "Cancel", (cx) => this.ask("cancel", cx), t, { active: confirm })))
        .when(st.done, (e) => e.child(this.button("rerun", "Rerun", (cx) => this.ask("rerun", cx), t, { primary: true }))))
      .when(confirm, (e) => e.child(this.confirmBar(asking, run, t)))
      .child(v_flex().id("detail-scroll").flex_1().min_h(0).overflow_y_scrollbar()
        .child(v_flex().flex_none().px(14).py(12).gap(8)
          .child(h_flex().gap(10).items_center().child(this.icon(st, t))
            .child(div().flex_1().min_w(0).truncate().text_size(15).font_semibold().child(run.display_title || run.name))
            .child(div().flex_none().text_size(11).text_color(t.dim).child(`#${run.run_number}`)))
          .child(h_flex().pl(24).flex_wrap().gap(6).items_center()
            .child(this.statePill(st, t))
            .when(Boolean(dur), (e) => e.child(pill(t, { label: dur })))
            .when(Boolean(run.head_branch), (e) => e.child(pill(t, { label: run.head_branch, symbol: "branch", code: true })))
            .when(Boolean(run.event), (e) => e.child(pill(t, { label: run.event.replace(/_/g, " "), color: t.accent })))
            .when((run.run_attempt ?? 1) > 1, (e) => e.child(pill(t, { label: `attempt ${run.run_attempt}` }))))
          .child(div().pl(24).text_size(11).text_color(t.dim).child([run.name, run.actor?.login, relTime(run.created_at, now)].filter(Boolean).join(" · "))))
        .when(d.error, (e) => e.child(div().px(12).pb(6).text_size(11).text_color(t.ansi1).child(`Update failed: ${d.error.message || d.error}`)))
        .children(d.jobs.map((j) => this.jobBlock(j, t)))
        .when(!d.jobs.length && !d.error, (e) => e.child(div().px(12).py(6).text_size(12).text_color(t.dim).child("Waiting for jobs…")))
        .when(st.done && (d.artifacts.length > 0 || d.artError), (e) => e
          .child(section(t, "ARTIFACTS", d.artifacts.length, t.muted))
          .when(Boolean(d.artError), (x) => x.child(div().px(14).text_size(11).text_color(t.ansi1).child(`Could not list artifacts: ${d.artError.message}`)))
          .children(d.artifacts.map((a) => this.artifactRow(run.id, a, t)))));
  }

  artifactsView(t) {
    const art = this.art;
    if (art.error) return this.errorView(t, art.error);
    if (art.loading && !art.loaded) return busy(t, "Loading artifacts…", "Reading the latest runs of every workflow.");
    if (!art.loaded) return busy(t, "Loading artifacts…");
    if (!art.groups.length) return this.message(t, "No artifacts found.", "None of the latest runs of any workflow produced artifacts.");

    const q = this.artFilter.value().trim().toLowerCase();
    const matches = art.groups.flatMap((g) => g.artifacts
      .filter((a) => !q || `${a.name} ${g.workflow.name} ${g.run.head_branch || ""}`.toLowerCase().includes(q))
      .map((a) => ({ g, a, status: this.artifactStatus(g.run.id, a), type: fileType(a.name) || "other" })));
    const total = art.groups.reduce((sum, g) => sum + g.artifacts.length, 0);
    const statusOk = (m) => this.artStatus === "all" || m.status === this.artStatus;
    const typeOk = (m) => this.artType === "all" || m.type === this.artType;
    const shown = matches.filter((m) => statusOk(m) && typeOk(m));

    // Each row of chips counts what the other one already allows, so a number
    // is always what you get by clicking that chip.
    const byStatus = matches.filter(typeOk), byType = matches.filter(statusOk);
    const count = (id) => byStatus.filter((m) => m.status === id).length;
    const chips = [filterChip(t, "af-all", "All", byStatus.length, this.artStatus === "all", (cx) => { this.artStatus = "all"; cx.notify(); })];
    for (const g of ART_GROUPS) {
      if (count(g.id) > 0 || this.artStatus === g.id) {
        chips.push(filterChip(t, `af-${g.id}`, g.filter, count(g.id), this.artStatus === g.id, (cx) => { this.artStatus = g.id; cx.notify(); }, g.color(t)));
      }
    }

    // File types come from the names that are on screen, most common first;
    // names without a known extension are grouped as "other".
    const typeCounts = new Map();
    for (const m of byType) typeCounts.set(m.type, (typeCounts.get(m.type) || 0) + 1);
    if (this.artType !== "all" && !typeCounts.has(this.artType)) typeCounts.set(this.artType, 0);
    const typeIds = [...typeCounts.keys()].sort((a, b) => (a === "other") - (b === "other") || typeCounts.get(b) - typeCounts.get(a) || a.localeCompare(b));
    const hasTypes = art.groups.some((g) => g.artifacts.some((a) => fileType(a.name)));
    const typeChips = hasTypes ? [filterChip(t, "at-all", "All types", byType.length, this.artType === "all", (cx) => { this.artType = "all"; cx.notify(); }),
      ...typeIds.map((id) => filterChip(t, `at-${id}`, id === "other" ? "other" : `.${id}`, typeCounts.get(id), this.artType === id, (cx) => { this.artType = id; cx.notify(); }))] : [];
    const filtering = q || this.artStatus !== "all" || this.artType !== "all";

    const rows = [];
    for (const g of art.groups) {
      const inGroup = shown.filter((m) => m.g === g);
      if (!inGroup.length) continue;
      rows.push(section(t, g.workflow.name.toUpperCase(), inGroup.length, t.muted, `#${g.run.run_number} · ${g.run.head_branch || ""}`));
      for (const m of inGroup) rows.push(this.artifactRow(g.run.id, m.a, t));
    }

    return v_flex().flex_1().min_h(0)
      .child(v_flex().flex_none().px(12).pt(10).pb(2).gap(8)
        .child(searchBox(t, "art-filter", this.artFilter, { right: filtering ? `${shown.length}/${total}` : `${total}`, onClear: (cx) => { this.artFilter.set_value(""); cx.notify(); } }))
        .child(h_flex().flex_wrap().gap(4).children(chips))
        .when(typeChips.length > 0, (e) => e.child(h_flex().flex_wrap().gap(4).items_center()
          .child(div().px(4).flex_none().text_size(11).text_color(t.dim).child("Type"))
          .children(typeChips))))
      .child(v_flex().id("art-scroll").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
        .when(art.failed > 0, (e) => e.child(div().px(14).pt(8).text_size(11).text_color(t.blocked).child(`${art.failed} workflow(s) could not be read.`)))
        .children(rows)
        .when(!shown.length, (e) => e.child(v_flex().p(16).gap(8).items_start()
          .child(div().text_size(12).text_color(t.dim).child("No artifact matches the filters."))
          .child(this.button("clear-art-filters", "Clear filters", (cx) => { this.artFilter.set_value(""); this.artStatus = "all"; this.artType = "all"; cx.notify(); }, t)))));
  }

  // An agent card's CI row (OPEN_KEY): once this panel follows that folder (the card focused its
  // terminal) and has found its repository, the Runs tab filtered to that branch. Each request
  // once, and only while fresh: this copy may be starting because of it.
  openRequested(cx) {
    const want = shared(OPEN_KEY);
    if (!want?.branch || want.at === this.openAt || Date.now() - want.at > 15000) return;
    if (this.resolving || !this.repo || this.key !== `${want.on ?? ""}|${want.cwd ?? ""}`) return;
    this.openAt = want.at;
    cx.spawn(async (cx) => {
      await cx.sleep(0); // out of render before changing what it draws
      this.tab = "runs"; this.detail = null; this.confirming = null;
      this.setFilter({ branches: [want.branch], follow: false }, cx);
    });
  }

  render(cx) {
    // Hidden: don't look up the focused folder's repository either; catch up when shown.
    const shown = this.shown();
    if (shown) this.ensureContext(cx);
    if (shown) this.openRequested(cx);
    if (shown && this.wasShown === false) this.catchUp(cx);
    this.wasShown = shown;
    const t = theme();
    let body;
    if (!this.repo) body = this.error ? this.errorView(t, this.error) : this.message(t, "Looking for a GitHub repository…");
    else if (this.tab === "artifacts") body = this.artifactsView(t);
    else if (this.tab === "dispatch") body = this.dsp.view(t);
    else body = this.detail ? this.detailView(t) : this.runsView(t);

    return v_flex().id("ci-dash").size_full().min_h(0).rounded(this.props.panel ? 0 : 10).overflow_hidden().bg(t.background).when(!this.props.panel, (el) => el.border_1().border_color(t.border)).when(Boolean(this.props.panel), (el) => el.border_t(1).border_b(1).border_color(t.border)).text_color(t.foreground).text_size(13)
      .child(this.header(t, cx))
      .child(body)
      .when(Boolean(this.note), (e) => e.child(div().flex_none().px(12).py(6).border_t(1).border_color(t.border).text_size(11).text_color(t.blocked).truncate().child(this.note)));
  }
}
