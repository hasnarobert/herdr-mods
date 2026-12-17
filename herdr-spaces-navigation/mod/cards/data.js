// What the agent cards show, fetched in the background: git per agent folder, PR and CI per
// GitHub repo (one GraphQL request for all its branches), Linear issues, and a Claude Code
// agent's own tasks and subagents. `tick` runs on a timer and starts what is due; the sidebar
// draws from the caches and redraws (cx.notify) only when an answer changed.
//
// How often: git every 15 s while the agent works, 60 s otherwise, at once when its status
// changes or its repo's .git changes (markRepo); GitHub every 45 s, 20 s while a check runs;
// Linear every 2 min (team keys once a day); the agent's tasks and subagents every 3 s while it
// works, 20 s otherwise. The model row follows the session's status line as it writes (the
// sidebar watches its folder: statusWrote). A missing gh or linear CLI is asked again after 10
// minutes.

import { exec, readTextFile, appHome, home, terminals } from "herdr";
import { parseGitState } from "./git.js";
import { branchesQuery, parseBranches } from "./github.js";
import { TEAMS_QUERY, issueKey, issuesQuery, parseIssues, failedKeys } from "./linear.js";
import { parseAgentState, replayTasks } from "./agent.js";
import { parseModelStatus, parseCodexStatus, statusIds } from "./model.js";
import { prBranch, ciBranch, keyTexts } from "./card.js";

const MOD = "herdr-spaces-navigation";
const GIT_WORKING = 15_000, GIT_IDLE = 60_000;
const GH_RUNNING = 20_000, GH_IDLE = 45_000;
const ISSUES_EVERY = 120_000, TEAMS_EVERY = 86_400_000;
const AGENT_WORKING = 3_000, AGENT_IDLE = 20_000, PID_EVERY = 60_000;
const REPLAY_WORKING = 20_000, REPLAY_IDLE = 300_000;
const OFF_FOR = 600_000;
const TASK_LINES = ['"name":"TaskCreate"', '"name":"TaskUpdate"', '"name":"TodoWrite"', "Task #"];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Where the user's status line keeps what Claude gave it, per session (the model row's source). */
export const statusDir = () => `${home()}/.local/state/claude-statusline`;
/** Where the user's Codex status line keeps what Codex gave it, per Codex process (<pid>.json). */
export const codexDir = () => `${home()}/.local/state/codex-statusline`;
const parentOf = (c) => String(c?.parent?.address ?? c?.parent ?? "");

export class CardData {
  constructor() {
    this.git = new Map(); // JSON [on, cwd] -> { state | null, at, status, dirty }
    this.gh = new Map(); // "owner/name" -> { branches: { b: { oid, checks, pr } }, asked, at, running }
    this.issues = new Map(); // key -> { issue | null, at }
    this.agent = new Map(); // terminal -> { state | null, at, gen, pid, pidAt, status }
    this.statusSeen = new Set(); // sessions whose status line has written since the sidebar started
    this.statusGen = 0; // counts new sessions' first status line writes; a look older than the last is due
    this.replays = new Map(); // session file -> { tasks, at }
    this.busy = new Set();
    this.off = {}; // "gh" | "linear" -> until when not to ask
    this.scripts = {};
    try { this.teams = JSON.parse(localStorage.getItem("cards.teams") ?? "null"); } catch { this.teams = null; }
  }

  script(name) { return `${appHome()}/mods/${MOD}/helpers/${name}`; }

  // Starts one fetch under `id` unless one is running; redraws when `body` says it changed.
  run(cx, id, body) {
    if (this.busy.has(id)) return;
    this.busy.add(id);
    cx.spawn(async (cx) => {
      let changed = false;
      try { changed = await body(); } catch (e) { console.log(`${MOD}: ${id}: ${e?.message ?? e}`); }
      this.busy.delete(id);
      if (changed) cx.notify();
    });
  }

  /** A repo's .git changed (the sidebar's watch): its agents' git is due now. */
  markRepo(common) {
    for (const e of this.git.values()) if (e.state?.common === common) e.dirty = true;
  }

  gitOf(t) { return t.cwd ? this.git.get(JSON.stringify([t.on, t.cwd]))?.state ?? null : null; }

  /**
   * Claude status lines wrote (`paths` as watchFolder gives them). A session's first write (a Claude
   * started, or a /clear) makes every Claude card due, as which terminal it's in isn't known yet. A
   * known session's write re-reads its model at once, so a /model or /effort shows now and not at
   * the next 3 s / 20 s look. Idle sessions rewrite every 10 s: that costs a file read, no process.
   */
  statusWrote(cx, paths) {
    const ids = statusIds(paths, statusDir());
    const fresh = ids === null || ids.some((id) => !this.statusSeen.has(id));
    for (const id of ids ?? []) this.statusSeen.add(id);
    if (fresh) {
      this.statusGen++;
      return;
    }
    for (const [term, e] of this.agent) {
      const id = e.state?.sessionId;
      if (!id || !ids.includes(id)) continue;
      cx.spawn(async (cx) => {
        const model = parseModelStatus(await readTextFile(`${statusDir()}/${id}.json`).catch(() => null));
        const cur = this.agent.get(term);
        if (cur?.state?.sessionId !== id || same(cur.state.model, model)) return;
        cur.state = { ...cur.state, model };
        cx.notify();
      });
    }
  }

  /**
   * Codex status lines wrote (`paths` as watchFolder gives them, <pid>.json each): a card whose
   * Codex process wrote re-reads its model at once. Codex writes only when the state changes.
   */
  codexWrote(cx, paths) {
    const dir = codexDir();
    const pids = new Set((paths ?? []).map((p) => (p.startsWith(`${dir}/`) ? /^(\d+)\.json$/.exec(p.slice(dir.length + 1))?.[1] : null)).filter(Boolean));
    for (const [term, e] of this.agent) {
      if (!e.state?.codex || !pids.has(String(e.pid))) continue;
      cx.spawn(async (cx) => {
        const model = parseCodexStatus(await readTextFile(`${dir}/${e.pid}.json`).catch(() => null));
        const cur = this.agent.get(term);
        if (!cur?.state?.codex || cur.pid !== e.pid || same(cur.state.model, model)) return;
        cur.state = { ...cur.state, model };
        cx.notify();
      });
    }
  }

  tick(cx, targets) {
    const now = Date.now();
    for (const t of targets) {
      if (t.cwd) {
        const k = JSON.stringify([t.on, t.cwd]), e = this.git.get(k);
        const every = t.pane.status === "working" ? GIT_WORKING : GIT_IDLE;
        if (!e || e.dirty || e.status !== t.pane.status || now - e.at > every) this.fetchGit(cx, k, t);
      }
      if ((t.claude || t.codex) && !t.on && t.pane.terminal) {
        const e = this.agent.get(t.pane.terminal);
        const every = t.pane.status === "working" ? AGENT_WORKING : AGENT_IDLE;
        if (!e || e.status !== t.pane.status || now - e.at > every || e.gen < this.statusGen) (t.codex ? this.fetchCodex(cx, t) : this.fetchAgent(cx, t));
      }
    }
    // GitHub: every branch shown, per repository, in one request (its PRs count only off the
    // default branch: cardModel drops them there).
    const byRepo = {};
    for (const t of targets) {
      const g = this.gitOf(t), b = ciBranch(g);
      if (b) (byRepo[g.repo] ??= new Set()).add(b);
    }
    if (!(this.off.gh > now)) {
      for (const [repo, set] of Object.entries(byRepo)) {
        const branches = [...set].sort(), e = this.gh.get(repo);
        if (!e || e.asked !== branches.join("\n") || now - e.at > (e.running ? GH_RUNNING : GH_IDLE)) this.fetchGh(cx, repo, branches);
      }
    }
    // Linear: the team keys, then the issues the cards name.
    if (!(this.off.linear > now)) {
      if (!this.teams || now - this.teams.at > TEAMS_EVERY) this.fetchTeams(cx);
      if (this.teams?.keys?.length) {
        const keys = new Set();
        for (const t of targets) {
          const g = this.gitOf(t), b = prBranch(g);
          const pr = b ? this.gh.get(g.repo)?.branches?.[b]?.pr ?? null : null;
          const key = issueKey(keyTexts({ git: g, tab: t.tab, pr }), this.teams.keys);
          if (key) keys.add(key);
        }
        const due = [...keys].filter((k) => !this.issues.has(k) || now - this.issues.get(k).at > ISSUES_EVERY);
        if (due.length) this.fetchIssues(cx, due);
      }
    }
  }

  fetchGit(cx, k, t) {
    this.run(cx, `git ${k}`, async () => {
      const r = t.on
        ? await exec("sh", ["-c", (this.scripts.git ??= await readTextFile(this.script("git-state.sh"))), "sh", t.cwd], { on: t.on })
        : await exec("sh", [this.script("git-state.sh"), t.cwd]);
      const state = r.code === 0 ? parseGitState(r.stdout) : null;
      const old = this.git.get(k);
      this.git.set(k, { state, at: Date.now(), status: t.pane.status, dirty: false });
      return !same(old?.state, state);
    });
  }

  fetchGh(cx, repo, branches) {
    this.run(cx, `gh ${repo}`, async () => {
      const [owner, name] = repo.split("/");
      const old = this.gh.get(repo);
      let r;
      try { r = await exec("gh", ["api", "graphql", "-f", `query=${branchesQuery(owner, name, branches)}`]); }
      catch { this.off.gh = Date.now() + OFF_FOR; return false; }
      if (r.code !== 0) {
        // Keep what it showed; ask again at the usual pace.
        this.gh.set(repo, { ...(old ?? { branches: {}, running: false }), asked: branches.join("\n"), at: Date.now() });
        return false;
      }
      const parsed = parseBranches(JSON.parse(r.stdout), branches);
      const running = Object.values(parsed).some((b) => (b.checks ?? []).some((c) => c.phase === "running" || c.phase === "queued"));
      this.gh.set(repo, { branches: parsed, asked: branches.join("\n"), at: Date.now(), running });
      return !same(old?.branches, parsed);
    });
  }

  async linear(query) {
    const r = await exec("linear", ["api", "--no-input", "--variables-json", "{}", query]);
    try { return JSON.parse(r.stdout); } catch { return null; }
  }

  fetchTeams(cx) {
    this.run(cx, "linear teams", async () => {
      let json;
      try { json = await this.linear(TEAMS_QUERY); } catch { this.off.linear = Date.now() + OFF_FOR; return false; }
      const keys = (json?.data?.teams?.nodes ?? []).map((x) => x.key).filter(Boolean);
      if (!keys.length) { this.off.linear = Date.now() + OFF_FOR; return false; }
      this.teams = { keys, urlKey: json.data.organization?.urlKey ?? null, at: Date.now() };
      try { localStorage.setItem("cards.teams", JSON.stringify(this.teams)); } catch {}
      return true;
    });
  }

  fetchIssues(cx, keys) {
    this.run(cx, "linear issues", async () => {
      let changed = false;
      const put = (k, issue) => {
        if (!same(this.issues.get(k)?.issue, issue)) changed = true;
        this.issues.set(k, { issue, at: Date.now() });
      };
      let ask = keys;
      for (let round = 0; round < 2 && ask.length; round++) {
        let json;
        try { json = await this.linear(issuesQuery(ask)); } catch { this.off.linear = Date.now() + OFF_FOR; return changed; }
        if (json?.data) { for (const [k, issue] of Object.entries(parseIssues(json, ask))) put(k, issue); return changed; }
        // One missing issue fails the whole answer: those keys have none; ask for the rest again.
        const missing = failedKeys(json, ask);
        if (!missing.length) { for (const k of ask) this.issues.set(k, { issue: this.issues.get(k)?.issue ?? null, at: Date.now() }); return changed; }
        for (const k of missing) put(k, null);
        ask = ask.filter((k) => !missing.includes(k));
      }
      return changed;
    });
  }

  fetchAgent(cx, t) {
    const term = t.pane.terminal;
    this.run(cx, `agent ${term}`, async () => {
      const now = Date.now(), old = this.agent.get(term), gen = this.statusGen;
      let pid = old?.pid ?? null, pidAt = old?.pidAt ?? 0;
      if (!pid || now - pidAt > PID_EVERY || old?.status !== t.pane.status) {
        try { pid = JSON.parse((await exec("hc", ["get", term])).stdout)?.foreground?.pid ?? null; } catch { pid = null; }
        pidAt = now;
      }
      let state = null;
      if (pid) {
        const r = await exec("sh", [this.script("agent-state.sh"), String(pid), `${home()}/.claude`, `${home()}/.claude-<work>`]);
        state = r.code === 0 ? parseAgentState(r.stdout, Date.now()) : null;
      }
      // An emptied tasks folder: the list as the session file tells it (Claude may clear a finished list).
      if (state && !state.tasks && state.transcript) {
        const e = this.replays.get(state.transcript);
        const every = t.pane.status === "working" ? REPLAY_WORKING : REPLAY_IDLE;
        if (!e || now - e.at > every) {
          const args = TASK_LINES.flatMap((p) => ["-e", p]);
          const g = await exec("grep", ["-F", ...args, state.transcript]);
          this.replays.set(state.transcript, { tasks: replayTasks(String(g.stdout).split("\n").filter(Boolean)), at: Date.now() });
        }
      }
      // The model row: what Claude gave the status line, which keeps it per session.
      if (state?.sessionId) {
        state.model = parseModelStatus(await readTextFile(`${statusDir()}/${state.sessionId}.json`).catch(() => null));
        this.statusSeen.add(state.sessionId); // its writes re-read the model, nothing more
      }
      // `gen`: the new sessions seen when this look began; one more since makes it due again.
      this.agent.set(term, { state, at: Date.now(), gen, pid, pidAt, status: t.pane.status });
      const tasks = (s) => s?.tasks ?? (s?.transcript ? this.replays.get(s.transcript)?.tasks : null) ?? null;
      return !same(old?.state?.subs, state?.subs) || !same(tasks(old?.state), tasks(state)) || !same(old?.state?.model, state?.model);
    });
  }

  /**
   * A Codex card: its terminal's process, and the model row its status line keeps for that process.
   * Codex has no tasks or subagents to read here; its children (`hc run`) show as anyone's do.
   */
  fetchCodex(cx, t) {
    const term = t.pane.terminal;
    this.run(cx, `codex ${term}`, async () => {
      const now = Date.now(), old = this.agent.get(term), gen = this.statusGen;
      let pid = old?.pid ?? null, pidAt = old?.pidAt ?? 0;
      if (!pid || now - pidAt > PID_EVERY || old?.status !== t.pane.status) {
        try { pid = JSON.parse((await exec("hc", ["get", term])).stdout)?.foreground?.pid ?? null; } catch { pid = null; }
        pidAt = now;
      }
      const model = pid ? parseCodexStatus(await readTextFile(`${codexDir()}/${pid}.json`).catch(() => null)) : null;
      this.agent.set(term, { state: { codex: true, model }, at: Date.now(), gen, pid, pidAt, status: t.pane.status });
      return !same(old?.state?.model, model);
    });
  }

  /** What one card shows, from the caches (cards/card.js cardModel's `data`). `ts`: the terminals
   *  as this redraw read them (main.js render), so 20 cards don't read the whole list 20 times. */
  dataFor(t, ts = null) {
    const git = this.gitOf(t), b = ciBranch(git);
    const branch = b ? this.gh.get(git.repo)?.branches?.[b] ?? null : null;
    const pr = prBranch(git) ? branch?.pr ?? null : null;
    const key = this.teams?.keys?.length ? issueKey(keyTexts({ git, tab: t.tab, pr }), this.teams.keys) : null;
    const s = (t.claude || t.codex) && !t.on ? this.agent.get(t.pane.terminal)?.state ?? null : null;
    const tasks = s ? s.tasks ?? (s.transcript ? this.replays.get(s.transcript)?.tasks ?? null : null) : null;
    let children = [];
    try { children = (ts ?? terminals() ?? []).filter((c) => parentOf(c) && parentOf(c) === String(t.pane.terminal)); } catch {}
    return {
      git,
      gh: branch ? { pr, checks: branch.checks } : null,
      issue: key ? this.issues.get(key)?.issue ?? null : null,
      agent: s && !s.codex ? { tasks, subs: s.subs } : null,
      model: s?.model ?? null,
      children,
    };
  }
}
