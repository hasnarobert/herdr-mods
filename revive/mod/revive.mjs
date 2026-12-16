#!/usr/bin/env node
// Local copy of dmazlum/herdr-revive 0.4.1's engine, changed for one person's setup:
// Claude Code and Codex; two Claude profiles (lib/core.js PROFILES), each resumed and forked
// with its own command, with hooks in both profiles' settings.json, and Codex's in
// ~/.codex/hooks.json (2026-12-16, after upstream's 0.9.1); the shell block in ~/.bashrc
// (Herdr on Linux starts terminals as interactive, non-login bash).
//
// Revive's engine. The mod can't run for a terminal while the app is closed or
// the machine is rebooting, so the work happens where the session lives:
//
//   revive.mjs hook               Claude Code's and Codex's SessionStart and SessionEnd:
//                                 remember the session on its terminal, or forget it
//   revive.mjs settle T S PID AGENT  after a SessionEnd that can't say who ended it: forget
//                                 session S if T's shell PID outlived the agent
//   revive.mjs check --shell PID  from the shell's rc file: print the commands that
//                                 resume a session lost to a restart, or nothing
//   revive.mjs failed             the resume printed by `check` gave up at once
//   revive.mjs list [--focus T]   every remembered session, as JSON, for the panel
//   revive.mjs resume T           resume T's session in T's shell
//   revive.mjs auto T on|off      allow or stop automatic resume for T
//   revive.mjs install [--no-shell] [--no-codex]   hooks in each profile's settings.json and in
//                                 ~/.codex/hooks.json, the block in ~/.bashrc
//   revive.mjs uninstall
//   revive.mjs doctor             what is installed, as JSON
//
// Hooks never fail an agent: every error is swallowed and the exit code is 0.

import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync, copyFileSync, mkdirSync, renameSync, realpathSync, rmSync, statSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  AGENTS, PROFILES, agentKey, agentEnv, carriedFlags, hookOwner, hookPayload, endAction, isOneShot, readRecord, labelArgs, clearArgs, resumedArgs,
  stateOf, shouldResume, resumeScript, resumeLine, shQuote, validId,
} from "./lib/core.js";
import { claudeDirs, findClaudeSession, findCodexLog, findCodexSession } from "./lib/sessions.js";

const run = promisify(execFile);
export const ENGINE = fileURLToPath(import.meta.url);
const HC = process.env.REVIVE_HC || "hc";

// ── herdr-core ──────────────────────────────────────────────────────────────

async function hc(args, env = process.env) {
  const { stdout } = await run(HC, args, { env, maxBuffer: 8 * 1024 * 1024, timeout: 10_000 });
  return stdout;
}

const getTerminal = async (t) => JSON.parse(await hc(["get", t, "--json"]));
const label = (t, args) => (args.length ? hc(["label", t, ...args]) : null);

async function listTerminals() {
  const { terminals = [] } = JSON.parse(await hc(["ls", "--json"]));
  const all = await Promise.all(terminals.map((x) => getTerminal(x.address).catch(() => null)));
  return all.filter((t) => t && t.state === "live");
}

/**
 * The agent in the terminal's foreground, or null. By its command line, or,
 * for an agent behind a wrapper with another name (`node …/cli.mjs`), by its
 * own report, which only counts while something other than the terminal's
 * shell is in the foreground: a report outlives the agent that sent it.
 */
function liveAgent(t) {
  const fg = t.foreground;
  if (!fg?.argv) return null;
  return agentKey(null, fg.argv) ?? (fg.pid && fg.pid !== t.pid ? agentKey(t.status?.app) : null);
}

// ── hooks ───────────────────────────────────────────────────────────────────

async function readStdin() {
  if (process.stdin.isTTY) return {};
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  try { return JSON.parse(text || "{}"); } catch { return {}; }
}

/**
 * Every process: pid → { ppid, since, argv }. `since` is its start time as ps
 * prints it (`lstart`, always five words), which tells a new process from an
 * old one that had the same pid before a reboot. argv is split on spaces,
 * which is enough to recognize an agent by its first two words.
 */
export function parseProcesses(text) {
  const table = new Map();
  for (const line of text.split("\n")) {
    const words = line.trim().split(/\s+/);
    if (words.length < 7) continue;
    const pid = Number(words[0]);
    if (!pid) continue;
    table.set(pid, { ppid: Number(words[1]), since: words.slice(2, 7).join(" "), argv: words.slice(7) });
  }
  return table;
}

// One -o per column: procps-ng 3.3 (Amazon Linux 2) reads "pid=,ppid=,..." as a
// single pid column titled ",ppid=,...", which leaves ppid and argv empty.
async function processes(pids = null) {
  const args = pids ? ["-o", "pid=", "-o", "ppid=", "-o", "lstart=", "-o", "args=", "-p", pids.join(",")] : ["-A", "-o", "pid=", "-o", "ppid=", "-o", "lstart=", "-o", "args="];
  try {
    const { stdout } = await run("ps", args, { maxBuffer: 16 * 1024 * 1024, env: { ...process.env, LC_ALL: "C" } });
    return parseProcesses(stdout);
  } catch (err) {
    // ps exits 1 when none of the asked pids exist.
    return parseProcesses(err?.stdout ?? "");
  }
}

/** When a terminal's program started, or null. */
async function startOf(pid) {
  if (!pid) return null;
  return (await processes([pid])).get(pid)?.since ?? null;
}

/**
 * `--agent K`: the agent the hook was installed for (Droid's and Cursor's
 * hooks say so; Claude Code's and Codex's, from earlier versions, don't).
 */
const hintOf = (args) => {
  const i = args.indexOf("--agent");
  return i >= 0 && Object.prototype.hasOwnProperty.call(AGENTS, args[i + 1]) ? args[i + 1] : null;
};

async function hook(args = []) {
  const payload = hookPayload(await readStdin());
  const t = process.env.HC_TERMINAL_ID;
  const { event, session } = payload;
  if (!t || !validId(session)) return;
  const terminal = await getTerminal(t);
  // The hook must belong to the agent in the terminal's foreground, not to a
  // `claude -p` that agent ran as a tool (it inherits HC_TERMINAL_ID too).
  const target = terminal.foreground?.pid ?? terminal.pid;
  if (!target) return;
  const table = await processes();
  const owner = hookOwner(table, process.ppid, target);
  if (!owner.owned) return;
  const rec = readRecord(terminal.labels);

  if (event === "SessionStart") {
    // The command line: the foreground's (exact words), else the agent
    // process the hook came from, when a wrapper with another name runs it.
    const fgArgv = terminal.foreground?.argv ?? terminal.argv ?? [];
    // pi renames its process `pi`, which hides its flags: its extension sends its command line.
    const sent = payload.argv;
    const argv = sent && agentKey(null, sent) ? sent : agentKey(null, fgArgv) ? fgArgv : table.get(owner.agent)?.argv ?? fgArgv;
    // The command line first: the terminal's last OSC report may still be a
    // previous agent's, sent before this one reported anything.
    const key = agentKey(null, argv) ?? hintOf(args) ?? payload.agent ?? agentKey(terminal.status?.app);
    if (!key || !AGENTS[key]) return;
    // `claude -p "…"` or `codex exec` typed in the terminal: it answers and
    // quits, and its SessionEnd ("other") would leave its session on record in
    // place of the interactive one. Neither is worth bringing back.
    if (isOneShot(key, argv)) return;
    const same = rec?.session === session;
    // The hook runs in the agent's environment: where it keeps its sessions.
    const env = agentEnv(key, process.env);
    await label(t, labelArgs({
      agent: key,
      session,
      cwd: payload.cwd || terminal.foreground?.cwd || terminal.cwd || "",
      flags: JSON.stringify(carriedFlags(key, argv)),
      env: Object.keys(env).length ? JSON.stringify(env) : null,
      // Codex's session log (its rollout file): the one a resume needs, checked before resuming.
      transcript: key === "codex" && String(payload.transcript ?? "").startsWith("/") ? payload.transcript : null,
      shell: terminal.pid ?? "",
      since: table.get(terminal.pid)?.since ?? null,
      at: same ? rec.at ?? Date.now() : Date.now(),
      ended: null,
      failed: null,
      // The same session starting again (a resume, a compaction) keeps its
      // "resumed" mark; a new one starts without.
      resumed: same ? rec.resumed : null,
    }));
    return;
  }

  if (event === "SessionEnd") {
    if (!rec || rec.session !== session) return;
    // Claude Code's reasons (Codex, Droid and pi's extension share them):
    // `/clear` (and `/resume` from inside) ends one session to start another in
    // the same process; that one's SessionStart records it, and clearing here
    // could race it and erase the new record. A signal (a crash, a kill, a
    // shutdown) reports "other": the record stays, worth bringing back. `/exit`,
    // Ctrl+C, `/logout`: the person ended it. Cursor's are in its AGENTS entry.
    // Codex's reasons can't tell a /quit from a signal: it is settled by whether the shell outlives it.
    const action = endAction(rec.agent, payload.reason);
    if (action === "forget") await label(t, clearArgs());
    else if (action === "settle") await settleLater(t, terminal.pid, session, terminal.foreground?.pid ?? target);
  }
}

const settleMs = () => {
  const ms = Number(process.env.REVIVE_SETTLE_MS ?? 1500);
  return Number.isFinite(ms) && ms >= 0 ? ms : 1500;
};

/**
 * The agent exits right after its SessionEnd and takes its hooks with it, so the wait runs in a
 * process of its own, in a new session with no terminal: `revive.mjs settle <terminal> <session>
 * <shell pid> <agent pid>`. With no wait (REVIVE_SETTLE_MS=0, the tests), it runs here.
 */
async function settleLater(t, pid, session, agentPid) {
  const args = [t, session, String(pid ?? ""), String(agentPid ?? "")];
  if (!settleMs()) return settle(args);
  spawn(process.execPath, [ENGINE, "settle", ...args], { detached: true, stdio: "ignore" }).unref();
}

const isPid = (s) => /^[1-9][0-9]*$/.test(s ?? "");

async function settle([t, session, pid, agentPid] = []) {
  if (!t || !validId(session) || !isPid(pid) || !isPid(agentPid)) return;
  if (await outlived(t, Number(pid), session, Number(agentPid))) await label(t, clearArgs());
}

const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (err) { return err?.code === "EPERM"; }
};

const coreUp = async () => { try { await hc(["ls", "--json"]); return true; } catch { return false; } };

/**
 * Whether the terminal outlived the agent, so the person ended it (upstream's rule, 0.9.1).
 * A core restart or a reboot closes the terminal, which hangs up its shell, or stops the core;
 * `/quit` leaves the shell at its prompt. After REVIVE_SETTLE_MS: the core still up, the
 * terminal live with the same shell, the same session on record, and the agent gone from the
 * foreground, or the same process still there (a /new: the person ended this session). Another
 * process of that agent there may be resuming it, so it stays. Any doubt keeps it.
 */
async function outlived(t, pid, session, agentPid) {
  await new Promise((resolve) => setTimeout(resolve, settleMs()));
  if (!(await coreUp())) return false;
  const now = await getTerminal(t).catch(() => null);
  if (!now || now.state !== "live" || !pid || now.pid !== pid || !alive(now.pid)) return false;
  const rec = readRecord(now.labels);
  if (rec?.session !== session) return false;
  return liveAgent(now) !== rec.agent || now.foreground?.pid === agentPid;
}

// ── the shell ───────────────────────────────────────────────────────────────

const claudeDir = (env = process.env) => env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
const codexHome = (env = process.env) => env.CODEX_HOME || join(homedir(), ".codex");

/**
 * Claude Code writes a session's transcript only once it has a message, so a
 * session opened and left empty can't be resumed: `--resume` says "No
 * conversation found". Its folder is named after the cwd; other folders are
 * searched when the agent moved. Codex is not checked. The folder is the
 * session's own `CLAUDE_CONFIG_DIR` when it was recorded with one, not this
 * shell's. Records from before Revive kept it fall back to this shell's.
 * pi does the same; its record names the file, which is all there is to check.
 */
export function hasTranscript(rec) {
  // Codex: the log on record, or the same file moved to archived_sessions. A record without
  // one (it never sent its path) is let through: `codex resume` says so itself.
  if (rec.agent === "codex") return !rec.transcript || findCodexLog(rec.transcript, codexHome(rec.env ?? {})) !== null;
  if (rec.agent !== "claude") return true;
  const projects = join(rec.env?.CLAUDE_CONFIG_DIR ? rec.env.CLAUDE_CONFIG_DIR : claudeDir(), "projects");
  const file = `${rec.session}.jsonl`;
  if (rec.cwd && existsSync(join(projects, rec.cwd.replace(/[^A-Za-z0-9]/g, "-"), file))) return true;
  try { return readdirSync(projects).some((dir) => existsSync(join(projects, dir, file))); }
  catch { return false; }
}

async function check(args) {
  const t = process.env.HC_TERMINAL_ID;
  if (!t) return;
  const shellPid = Number(args[args.indexOf("--shell") + 1]);
  const terminal = await getTerminal(t);
  const rec = readRecord(terminal.labels);
  const debug = (why) => { if (process.env.REVIVE_DEBUG) process.stderr.write(`revive: ${why}\n`); };
  // A shell started inside the terminal is the common case and needs no ps.
  const pid = terminal.pid ?? null;
  const since = pid !== null && shellPid === pid ? await startOf(pid) : null;
  const verdict = shouldResume(rec, { pid, since, shellPid, env: process.env });
  debug(verdict.why);
  if (!verdict.go) return;
  if (!hasTranscript(rec)) { debug("the session has no transcript; forgot it"); await label(t, clearArgs()); return; }
  // Mark it first: a second shell started from this one must not resume it again.
  await label(t, resumedArgs({ pid, since }));
  process.stdout.write(resumeScript(rec, ENGINE, homedir()) + "\n");
}

async function failed() {
  const t = process.env.HC_TERMINAL_ID;
  if (t) await label(t, labelArgs({ failed: Date.now() }));
}

// ── the dialog ──────────────────────────────────────────────────────────────

/** Every profile's config folder, this process's own first. */
const allClaudeDirs = () => claudeDirs({ ...process.env, HOME: homedir() });

/**
 * Whether a running session can be forked: a fork resumes it, so it needs a
 * transcript. Only a sure "no" says false. A record without the agent's
 * config folder (one from before Revive kept it) is checked against this
 * process's folder only when the agent's own `sessions/<pid>.json` is there,
 * which proves it is the same folder; otherwise the answer is unknown (null)
 * and the fork is let through.
 */
function forkable(rec, fgPid) {
  if (rec.agent === "codex") return hasTranscript(rec);
  if (rec.agent !== "claude") return true;
  const known = rec.env?.CLAUDE_CONFIG_DIR || (fgPid && findClaudeSession(fgPid, [claudeDir()]) !== null);
  if (!known) return null;
  return hasTranscript(rec);
}

function describe(t, since, focus, _fgSince = null) {
  const rec = readRecord(t.labels);
  const live = liveAgent(t);
  const entry = {
    address: t.address,
    where: t.labels?.where ?? null,
    title: t.title ?? "",
    pid: t.pid ?? null,
    live,
    rec,
    state: rec ? stateOf(rec, { live: live === rec.agent, pid: t.pid ?? null, since }) : null,
  };
  // A live agent nobody recorded yet (started before Revive was installed),
  // found from the files it writes (lib/sessions.js).
  if (!rec && live === "codex" && t.foreground?.pid) {
    // Codex holds its session log open: the log names the session.
    const found = findCodexSession(t.foreground.pid);
    if (found) {
      entry.rec = { agent: live, session: found.session, cwd: t.foreground.cwd ?? t.cwd ?? null, flags: carriedFlags(live, t.foreground.argv), env: {}, transcript: found.transcript, shell: t.pid, auto: true };
      entry.state = "running";
      entry.unrecorded = true;
    }
  } else if (!rec && live && t.foreground?.pid) {
    const cwd = t.foreground.cwd ?? t.cwd ?? null;
    const found = findClaudeSession(t.foreground.pid, allClaudeDirs());
    if (found) {
      // Found in a profile's folder other than the default: forked under that profile.
      const env = found.dir === join(homedir(), ".claude") ? {} : { CLAUDE_CONFIG_DIR: found.dir };
      entry.rec = { agent: live, session: found.session, cwd, flags: carriedFlags(live, t.foreground.argv), env, shell: t.pid, auto: true };
      entry.state = "running";
      entry.unrecorded = true;
    }
  }
  // An agent running with nothing on record: the dialog still names it, and its folder.
  if (!entry.rec && live) entry.folder = t.foreground?.cwd ?? t.cwd ?? null;
  // Only the focused terminal's card offers Fork, so only it is checked.
  if (entry.rec && entry.state === "running" && t.address === focus) entry.forkable = forkable(entry.rec, t.foreground?.pid);
  return entry;
}

async function list(args) {
  const focus = args.includes("--focus") ? args[args.indexOf("--focus") + 1] : null;
  const terminals = await listTerminals();
  const pids = terminals.flatMap((t) => [t.pid, t.foreground?.pid]).filter(Boolean);
  const procs = pids.length ? await processes([...new Set(pids)]) : new Map();
  const since = (pid) => (pid ? procs.get(pid)?.since ?? null : null);
  const entries = terminals.map((t) => describe(t, since(t.pid), focus, since(t.foreground?.pid))).filter((e) => e.rec || e.address === focus);
  // The setup only changes on install; the dialog asks for it when it opens and after.
  const out = { entries };
  if (args.includes("--setup")) out.setup = doctorReport();
  process.stdout.write(JSON.stringify(out) + "\n");
}

async function resume(args) {
  const t = args[0];
  const terminal = await getTerminal(t);
  const rec = readRecord(terminal.labels);
  if (!rec) throw new Error(`${t} has no remembered session.`);
  if (liveAgent(terminal) === rec.agent) throw new Error(`${AGENTS[rec.agent].name} is already running in ${t}.`);
  const fg = terminal.foreground;
  if (fg?.pid && terminal.pid && fg.pid !== terminal.pid) {
    throw new Error(`${t} is busy with ${fg.argv?.[0] ?? "another program"}. Quit it first.`);
  }
  const line = resumeLine(rec, homedir());
  if (!line) throw new Error(`Can't build a resume command for ${t}.`);
  if (!hasTranscript(rec)) {
    await label(t, clearArgs());
    throw new Error("That session never got a message, so there is nothing to resume. Forgot it.");
  }
  await label(t, resumedArgs({ pid: terminal.pid, since: await startOf(terminal.pid) }));
  // Run from inside a herdr terminal, `hc send` delivers the text as a note from
  // that terminal (`<hc from="t3">…</hc>`), which the shell can't run.
  const { HC_TERMINAL_ID: _, ...env } = process.env;
  await hc(["send", t, line], env);
}

async function auto(args) {
  const [t, value] = args;
  await label(t, labelArgs({ auto: value === "off" ? "off" : null }));
}

// ── install ─────────────────────────────────────────────────────────────────
//
// Revive's hooks go into every Claude profile's settings.json (PROFILES:
// ~/.claude and ~/.claude-<work>), each only when that folder is there, and the shell
// block into ~/.bashrc: Herdr on Linux starts terminals as interactive bash, which reads
// ~/.bashrc and never ~/.bash_profile (a login bash here reads ~/.bashrc through it).

const HOOK_COMMAND = `node ${shQuote(ENGINE)} hook`;
const hookCommand = (agent = null) => (agent ? `${HOOK_COMMAND} --agent ${agent}` : HOOK_COMMAND);
const profileDir = (p) => join(homedir(), p.dir);
const settingsOf = (p) => join(profileDir(p), "settings.json");
const BASHRC = () => join(homedir(), ".bashrc");
// Every file a block may be in, for uninstall (upstream puts it in the login shell's file).
const ALL_RC = () => [BASHRC(), ...[".bash_profile", ".bash_login", ".profile", ".zshrc"].map((f) => join(homedir(), f))];
const BEGIN = "# >>> herdr-revive >>>";
const END = "# <<< herdr-revive <<<";
const EVENTS = ["SessionStart", "SessionEnd"];
// Codex's, beside Herdr's own hook there (its group stays first, so the trust Codex keeps
// for it by position stays good). Codex clamps a SessionEnd hook to 3 s and warns about more;
// upstream gives each group a matcher.
const codexHooks = () => join(codexHome(), "hooks.json");
const CODEX_HOOKS = { matcher: true, timeouts: { SessionEnd: 3 } };

const isOurs = (h) => typeof h?.command === "string" && h.command.includes("revive.mjs") && /\bhook\b/.test(h.command);

export function shellBlock(engine = ENGINE) {
  const q = shQuote(engine);
  return [
    BEGIN,
    "# Resume the coding agent a herdr terminal lost to a restart or reboot.",
    "# REVIVE_DEBUG=1 says why it did or didn't.",
    `if [ -n "$HC_TERMINAL_ID" ] && [ -f ${q} ] && command -v node >/dev/null 2>&1; then`,
    `  __revive_j="$("\${REVIVE_HC:-hc}" get "$HC_TERMINAL_ID" --json 2>/dev/null)"`,
    // Two cheap tests before starting node: a session is remembered here, and
    // this is the terminal's own shell (its pid), not one started inside it.
    `  case "$__revive_j" in *'"revive.session"'*) __revive_has=1 ;; *) __revive_has= ;; esac`,
    `  case "$__revive_j" in *'"pid":'"$$"','*|*'"pid": '"$$"','*) __revive_own=1 ;; *) __revive_own= ;; esac`,
    `  if [ -z "$__revive_has" ]; then`,
    `    if [ -n "$REVIVE_DEBUG" ]; then echo "revive: nothing remembered on $HC_TERMINAL_ID" >&2; fi`,
    `  elif [ -z "$__revive_own" ]; then`,
    `    if [ -n "$REVIVE_DEBUG" ]; then echo "revive: not the terminal's own shell" >&2; fi`,
    `  else`,
    `    if [ -n "$REVIVE_DEBUG" ]; then __revive="$(node ${q} check --shell $$)"`,
    `    else __revive="$(node ${q} check --shell $$ 2>/dev/null)"; fi`,
    // The agent is interactive: start it at the first prompt, once the rc
    // files are done and the terminal is the shell's again (an instant
    // prompt, for one, holds on to it while they run).
    `    if [ -z "$__revive" ]; then unset __revive`,
    `    elif [ -n "$ZSH_VERSION" ]; then`,
    `      __revive_run() { add-zsh-hook -d precmd __revive_run; eval "$__revive"; unset __revive; unfunction __revive_run; }`,
    `      autoload -Uz add-zsh-hook && add-zsh-hook precmd __revive_run`,
    `    elif [ -n "$BASH_VERSION" ]; then`,
    `      __revive_run() { PROMPT_COMMAND="\${PROMPT_COMMAND#__revive_run;}"; eval "$__revive"; unset __revive; unset -f __revive_run; }`,
    `      PROMPT_COMMAND="__revive_run;\${PROMPT_COMMAND}"`,
    `    else eval "$__revive"; unset __revive; fi`,
    `  fi`,
    `  unset __revive_j __revive_has __revive_own`,
    `fi`,
    END,
  ].join("\n");
}

/**
 * Adds (or, with remove, takes out) Revive's SessionStart/SessionEnd hooks, in
 * Claude Code's format, which Codex and Factory Droid share. An event that already has exactly Revive's hook is left as it is, wherever
 * it sits: other tools write this file too, and moving Revive's group back to
 * the end each time would rewrite it for nothing. `timeouts` sets an event's
 * timeout (Codex clamps SessionEnd to 3 seconds and warns about more).
 */
export function withHooks(settings, { remove = false, matcher = false, timeouts = {}, agent = null } = {}) {
  const out = structuredClone(settings ?? {});
  out.hooks ??= {};
  const command = hookCommand(agent);
  for (const event of EVENTS) {
    const timeout = timeouts[event] ?? 10;
    const ours = (out.hooks[event] ?? []).flatMap((g) => (g.hooks ?? []).filter(isOurs));
    if (!remove && ours.length === 1 && ours[0].command === command && ours[0].timeout === timeout) continue;
    const groups = (out.hooks[event] ?? [])
      .map((g) => ({ ...g, hooks: (g.hooks ?? []).filter((h) => !isOurs(h)) }))
      .filter((g) => g.hooks.length);
    if (!remove) groups.push({ ...(matcher ? { matcher: "" } : {}), hooks: [{ type: "command", command, timeout }] });
    if (groups.length) out.hooks[event] = groups;
    else delete out.hooks[event];
  }
  if (!Object.keys(out.hooks).length) delete out.hooks;
  return out;
}

export const hasHooks = (settings) => EVENTS.every((e) => (settings?.hooks?.[e] ?? []).some((g) => (g.hooks ?? []).some(isOurs)));

export function withShellBlock(text, { remove = false } = {}) {
  if (remove && !text.includes(BEGIN)) return text;
  const pattern = new RegExp(`\\n?${BEGIN}[\\s\\S]*?${END}\\n?`, "g");
  const stripped = text.replace(pattern, "\n").replace(/\n{3,}$/, "\n\n");
  if (remove) return stripped;
  return `${stripped.replace(/\n*$/, "")}\n\n${shellBlock()}\n`;
}

function readJson(path) {
  if (!existsSync(path)) return {};
  const text = readFileSync(path, "utf8");
  if (!text.trim()) return {};
  try { return JSON.parse(text); }
  catch { throw new InvalidJson(path); }
}

class InvalidJson extends Error {
  constructor(path) {
    super(`${path} is not valid JSON; fix it first, Revive won't overwrite it.`);
    this.path = path;
  }
}

const tilde = (path) => (path.startsWith(`${homedir()}/`) ? `~${path.slice(homedir().length)}` : path);

/**
 * Writes a file atomically. The first time Revive changes it, the person's
 * original is copied to `<file>.revive-backup`; later changes keep that copy.
 * A symlinked file (a dotfiles repository) is written where the link points,
 * so the link stays; the file keeps its permissions.
 */
function save(path, text) {
  let target = path;
  try { target = realpathSync(path); } catch { /* not there yet */ }
  mkdirSync(dirname(target), { recursive: true });
  let mode = null;
  if (existsSync(target)) {
    if (readFileSync(target, "utf8") === text) return false;
    mode = statSync(target).mode & 0o7777;
    const backup = `${path}.revive-backup`;
    if (!existsSync(backup)) copyFileSync(target, backup);
  }
  const tmp = `${target}.revive-${process.pid}.tmp`;
  // Created with the file's own permissions, not the umask's: a 0600 settings
  // file (API keys under `env`) must not sit world-readable until the chmod.
  // The chmod stays for bits the umask takes away (0664 under umask 077).
  rmSync(tmp, { force: true });
  writeFileSync(tmp, text, mode !== null ? { mode } : undefined);
  if (mode !== null) chmodSync(tmp, mode);
  renameSync(tmp, target);
  return true;
}

const readText = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");

/**
 * Writes Revive's hooks into one JSON file. A file whose hooks are already
 * right is not written, even when another tool formatted it differently
 * (sorted its keys, say): only a real change rewrites it.
 */
function saveHooks(path, edit) {
  const before = readJson(path);
  const after = edit(before);
  if (existsSync(path) && JSON.stringify(after) === JSON.stringify(before)) return false;
  return save(path, JSON.stringify(after, null, 2) + "\n");
}

function install(args, remove = false) {
  const changed = [];
  const notes = [];
  for (const p of PROFILES) {
    // Only a profile whose folder is there: nothing is created for one that isn't.
    if (!existsSync(profileDir(p))) continue;
    const file = settingsOf(p);
    if (remove && !readText(file).includes("revive.mjs")) continue;
    try {
      if (saveHooks(file, (doc) => withHooks(doc, { remove }))) changed.push(file);
    } catch (err) {
      // One unreadable file skips that profile only; the other and the shell go on.
      if (!(err instanceof InvalidJson)) throw err;
      notes.push(`Skipped the ${p.name} profile: ${tilde(err.path)} is not valid JSON; fix it and run ${remove ? "uninstall" : "install"} again.`);
    }
  }
  // Codex: only when its folder is there; nothing is created for it otherwise.
  if (!args.includes("--no-codex") && existsSync(codexHome())) {
    const file = codexHooks();
    if (!(remove && !readText(file).includes("revive.mjs"))) {
      try {
        if (saveHooks(file, (doc) => withHooks(doc, { remove, ...CODEX_HOOKS }))) {
          changed.push(file);
          if (!remove) notes.push("Codex asks you to trust Revive's hooks the next time it starts: say yes, or its sessions aren't remembered.");
        }
      } catch (err) {
        if (!(err instanceof InvalidJson)) throw err;
        notes.push(`Skipped Codex: ${tilde(err.path)} is not valid JSON; fix it and run ${remove ? "uninstall" : "install"} again.`);
      }
    }
  }
  if (!args.includes("--no-shell")) {
    for (const rc of remove ? ALL_RC() : [BASHRC()]) {
      if (remove && !existsSync(rc)) continue;
      if (save(rc, withShellBlock(readText(rc), { remove }))) changed.push(rc);
    }
  }
  process.stdout.write(changed.length ? `${remove ? "Removed from" : "Updated"}:\n${changed.map((p) => `  ${p}`).join("\n")}\n` : "Nothing to change.\n");
  // On stdout, beside what did change: the panel shows that output as its note.
  for (const line of notes) process.stdout.write(`${line}\n`);
}

/** What is installed: per profile, and Codex, true or false, or null when its folder isn't there; the shell block. */
export function doctorReport() {
  const safe = (fn) => { try { return fn(); } catch { return false; } };
  const hooks = Object.fromEntries(PROFILES.map((p) => [p.key, existsSync(profileDir(p)) ? safe(() => hasHooks(readJson(settingsOf(p)))) : null]));
  hooks.codex = existsSync(codexHome()) ? safe(() => hasHooks(readJson(codexHooks()))) : null;
  return { engine: ENGINE, hooks, shell: readText(BASHRC()).includes(BEGIN) };
}

// ── main ────────────────────────────────────────────────────────────────────

const COMMANDS = {
  hook: { run: (a) => hook(a), quiet: true },
  check: { run: check, quiet: true },
  failed: { run: failed, quiet: true },
  settle: { run: settle, quiet: true },
  list: { run: list },
  resume: { run: resume },
  auto: { run: auto },
  install: { run: (a) => install(a) },
  uninstall: { run: (a) => install(a, true) },
  doctor: { run: async () => process.stdout.write(JSON.stringify(doctorReport(), null, 2) + "\n") },
};

async function main() {
  const [name, ...args] = process.argv.slice(2);
  const cmd = COMMANDS[name];
  if (!cmd) {
    process.stderr.write(`usage: revive.mjs ${Object.keys(COMMANDS).join("|")}\n`);
    process.exit(2);
  }
  try {
    await cmd.run(args);
  } catch (err) {
    if (cmd.quiet) return;
    process.stderr.write(`${err?.message ?? err}\n`);
    process.exit(1);
  }
}

// Run as a program, not when the tests import it (a linked mod folder resolves through the link).
const real = (p) => { try { return realpathSync(p); } catch { return p; } };
if (process.argv[1] && real(ENGINE) === real(process.argv[1])) await main();
