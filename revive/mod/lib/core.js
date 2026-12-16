// What Revive knows about agents, sessions and terminals, as plain functions.
//
// Local copy of dmazlum/herdr-revive 0.4.1, changed for one person's setup: Claude Code and
// Codex only (pi, Droid and Cursor are taken out; Codex came back 2026-12-16, after upstream's
// 0.9.1), and two Claude Code profiles, each resumed and forked with its own command (see PROFILES).
// Shared by the dialog (main.js) and the engine (revive.mjs), so nothing here
// may touch herdr, node or the file system.
//
// A session is remembered as labels on the herdr-core terminal it runs in.
// Labels live in the core, next to the terminal, so they survive the app
// closing, the core restarting and the machine rebooting, and they go away
// with the terminal.

export const PREFIX = "revive.";
// `ended` is no longer written; it stays here so clearing removes it from older records.
export const KEYS = ["agent", "session", "cwd", "flags", "env", "transcript", "shell", "since", "at", "ended", "resumed", "failed", "auto"];

/**
 * How an agent's SessionEnd reason is taken: "ignore" (the same process starts
 * another session at once, and its SessionStart records it), "keep" (a signal,
 * a crash: worth bringing back), "forget" (the person ended it) or "settle" (the
 * reason can't tell those apart: the engine forgets the session only if the
 * terminal's shell is still there a moment later, see revive.mjs `settle`).
 */
const claudeEnd = (reason) => (reason === "clear" || reason === "resume" ? "ignore" : reason === "other" ? "keep" : "forget");
// Codex reports "other" for a /quit as for a signal (upstream, from 0.163): only its /new and
// /resume are told apart; everything else is settled by whether the shell outlived it.
const codexEnd = (reason) => (reason === "clear" || reason === "resume" ? "ignore" : "settle");

// Codex takes options before its subcommand; their values are skipped too, so a model or
// profile named `exec` is still an interactive launch (upstream's list, checked on 0.175).
const CODEX_VALUE_FLAGS = new Set([
  "-c", "--config", "--enable", "--disable", "--remote", "--remote-auth-token-env",
  "-i", "--image", "-m", "--model", "--local-provider", "-p", "--profile",
  "-s", "--sandbox", "-a", "--ask-for-approval", "-C", "--cd", "--add-dir", "--env",
]);
/** `codex exec` (`e`) and `codex review` answer and quit: no session worth keeping. */
function codexOneShot(args) {
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (word === "--") return false;
    if (CODEX_VALUE_FLAGS.has(word)) { i++; continue; }
    if (word.startsWith("-")) continue;
    return word === "exec" || word === "e" || word === "review";
  }
  return false;
}

/**
 * The agents Revive can bring back, one entry each:
 * - `name`     what the person reads
 * - `bin`      the program a resume or fork runs
 * - `bins`     the program names it is known by on a command line (default: `bin`)
 * - `match`    optional: a stricter test of one command-line word, for a name
 *              too generic to trust on its own
 * - `apps`     the names it reports itself by (OSC 7501 `app`)
 * - `resume`   the command line that resumes a session
 * - `fork`     the one that copies it into a new session, or null when the
 *              agent can't (the dialog then offers no fork)
 * - `end`      how its SessionEnd reasons are taken (default: claudeEnd)
 * - `carry`    the launch flags a resume or fork keeps, so a session that ran
 *              with `--dangerously-skip-permissions` or another model comes
 *              back the way it was: 0 for a switch, 1 for a flag that takes a
 *              value, 2 for one that takes every value up to the next flag.
 *              Anything else on the original command line (a first prompt,
 *              `--resume` itself, a secret) is left behind.
 * The engine (revive.mjs) has the other half: where each agent's hooks are
 * installed, and lib/sessions.js how to find a session nobody recorded.
 *
 * `env` lists the variables that say where the agent keeps its sessions: a
 * session started under `CLAUDE_CONFIG_DIR=~/.claude-work` is found, and
 * resumed, only under that same folder, so the hook records them with it.
 * `oneShot` tells a run that answers and quits (`claude -p`, `codex exec`)
 * from an interactive session, given the words after the program's name:
 * such a run has hooks too, and must not replace the session on record.
 * `argv0Only` recognizes the agent by the first word of a command line only:
 * a short name like `pi` is often an argument (`ssh pi`, `vim pi`).
 */
export const AGENTS = {
  claude: {
    name: "Claude Code",
    bin: "claude",
    apps: ["claude-code", "claude"],
    resume: (id, flags) => ["claude", ...flags, "--resume", id],
    fork: (id, flags) => ["claude", ...flags, "--resume", id, "--fork-session"],
    end: claudeEnd,
    env: ["CLAUDE_CONFIG_DIR"],
    oneShot: (args) => args.some((w) => w === "-p" || w === "--print"),
    carry: {
      "--dangerously-skip-permissions": 0,
      "--allow-dangerously-skip-permissions": 0,
      "--permission-mode": 1,
      "--model": 1,
      "--add-dir": 2,
      "--settings": 1,
      "--agent": 1,
    },
  },
  // `codex resume [OPTIONS] [SESSION_ID]` and `codex fork [OPTIONS] [SESSION_ID]` (0.175.0).
  // Only options both take are carried: a resume with one it doesn't know would fail.
  codex: {
    name: "Codex",
    bin: "codex",
    apps: ["codex"],
    resume: (id, flags) => ["codex", "resume", ...flags, id],
    fork: (id, flags) => ["codex", "fork", ...flags, id],
    end: codexEnd,
    env: ["CODEX_HOME"],
    oneShot: codexOneShot,
    carry: {
      "--dangerously-bypass-approvals-and-sandbox": 0,
      "--approve-for-me": 0,
      "--search": 0,
      "--no-daemon": 0,
      "-m": 1,
      "--model": 1,
      "-s": 1,
      "--sandbox": 1,
      "-a": 1,
      "--ask-for-approval": 1,
      "-p": 1,
      "--profile": 1,
    },
  },
};

const base = (path) => String(path ?? "").split("/").pop();
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

/** Whether one command-line word is this agent's program. */
const isBin = (agent, word) => (agent.match ? agent.match(word) : (agent.bins ?? [agent.bin]).includes(base(word)));

/** The agent behind an OSC 7501 report (`claude-code`) or a command line, or null. */
export function agentKey(app, argv = []) {
  for (const [key, agent] of Object.entries(AGENTS)) {
    if (app && agent.apps.includes(app)) return key;
  }
  // `claude …`, or a script run by its interpreter: `node …/bin/codex …`.
  for (const [i, word] of argv.slice(0, 2).entries()) {
    for (const [key, agent] of Object.entries(AGENTS)) {
      if (isBin(agent, word) && !(i > 0 && agent.argv0Only)) return key;
    }
  }
  return null;
}

/** Whether the agent can copy a session into a new one. */
export const canFork = (key) => typeof AGENTS[key]?.fork === "function";

/** What a SessionEnd with this reason means for the record: "ignore", "keep" or "forget". */
export const endAction = (key, reason) => (AGENTS[key]?.end ?? claudeEnd)(reason);

/**
 * A hook's input, the same for every agent. Claude Code, Codex, Droid and
 * pi's extension send `SessionStart` with `session_id` and `cwd`; Cursor sends
 * `sessionStart` with `conversation_id` and `workspace_roots`. `agent` is what
 * the payload itself says (its transcript path, Cursor's version field), or
 * null. `argv` is the command line pi's extension sends, or null.
 */
export function hookPayload(payload) {
  const p = payload && typeof payload === "object" ? payload : {};
  const name = typeof p.hook_event_name === "string" ? p.hook_event_name : "";
  const roots = Array.isArray(p.workspace_roots) ? p.workspace_roots : [];
  return {
    event: name ? name[0].toUpperCase() + name.slice(1) : null,
    session: p.session_id ?? p.conversation_id ?? null,
    cwd: p.cwd || roots[0] || null,
    reason: p.reason ?? null,
    transcript: typeof p.transcript_path === "string" ? p.transcript_path : null,
    argv: Array.isArray(p.argv) ? p.argv.map(String) : null,
    agent: payloadAgent(p),
  };
}

function payloadAgent(p) {
  const path = String(p.transcript_path ?? "");
  if (path.includes("/.codex/") || /\/rollout-[^/]*\.jsonl$/.test(path)) return "codex";
  return path.includes("/projects/") ? "claude" : null;
}

/** Where the agent's own words start: after its program's name, else after the first word. */
const argsStart = (key, argv) => {
  const start = argv.findIndex((word) => isBin(AGENTS[key], word));
  return start < 0 ? 1 : start + 1;
};

/** Whether a command line runs the agent once, without a session to bring back. */
export function isOneShot(key, argv = []) {
  const agent = AGENTS[key];
  return Boolean(agent?.oneShot?.(argv.slice(argsStart(key, argv)).map(String)));
}

/** The agent's `env` variables that are set in `env`, as an object (empty when none). */
export function agentEnv(key, env = {}) {
  const names = AGENTS[key]?.env ?? [];
  return Object.fromEntries(names.filter((n) => typeof env[n] === "string" && env[n] !== "").map((n) => [n, env[n]]));
}

/** The launch flags worth keeping, in their original order. */
export function carriedFlags(key, argv = []) {
  const carry = AGENTS[key]?.carry;
  if (!carry) return [];
  const out = [];
  for (let i = argsStart(key, argv); i < argv.length; i++) {
    const word = argv[i];
    const eq = word.indexOf("=");
    if (word.startsWith("--") && eq > 0 && own(carry, word.slice(0, eq)) && carry[word.slice(0, eq)] >= 1) { out.push(word); continue; }
    // Own keys only: a first prompt like `constructor` is not a flag.
    if (!own(carry, word)) continue;
    out.push(word);
    if (carry[word] === 1 && i + 1 < argv.length) out.push(argv[++i]);
    if (carry[word] === 2) while (i + 1 < argv.length && !argv[i + 1].startsWith("-")) out.push(argv[++i]);
  }
  return out;
}

/**
 * Whether a hook belongs to the agent in the terminal's foreground (`target`).
 * `table` maps pid → { ppid, argv }; the walk goes up from the hook's parent
 * and must reach `target`. On the way, the agent processes must sit next to
 * each other: an agent and the wrapper that started it (`node …/bin/codex`
 * running the native `codex`, a launcher script whose own name is something
 * else) are one agent. An agent, then a shell, then another agent is a tool
 * call: a `claude -p` the foreground agent ran, whose hooks are not its own.
 * The first agent found above the hook is returned with the verdict.
 */
export function hookOwner(table, start, target) {
  let first = null, ended = false;
  for (let pid = start, hops = 0; pid > 1 && hops < 64; hops++) {
    const proc = table.get(pid);
    if (!proc) return { owned: false, agent: first };
    const isAgent = Boolean(agentKey(null, proc.argv));
    if (isAgent && ended) return { owned: false, agent: first };
    if (isAgent && first === null) first = pid;
    if (!isAgent && first !== null) ended = true;
    if (pid === target) return { owned: true, agent: first };
    pid = proc.ppid;
  }
  return { owned: false, agent: first };
}

/** Session ids are UUIDs (Droid's docs show `session-abc123`); anything else is refused rather than quoted. */
export const validId = (id) => typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id);

export const shortId = (id) => (id ? String(id).slice(0, 8) : "");

/**
 * Claude Code profiles: the config folder a session ran under (relative to the home
 * folder) and the command that starts that profile. A session records its
 * CLAUDE_CONFIG_DIR (none for the default ~/.claude), so it comes back, and forks, under
 * the same profile: work sessions with `env CLAUDE_CONFIG_DIR=~/.claude-<work> claude-<work>`
 * (the launcher also keeps its own rule for sessions started in the home folder).
 */
export const PROFILES = [
  { key: "personal", name: "Personal", dir: ".claude", bin: "claude" },
  { key: "work", name: "Work", dir: ".claude-<work>", bin: "claude-<work>" },
];

const trimSlash = (path) => String(path ?? "").replace(/\/+$/, "");

/**
 * The profile a record ran under: one of PROFILES, or, for a folder that isn't listed,
 * { key: "other", name: <the folder>, bin: "claude" } (resumed the way upstream does).
 * Without `home`, only "no folder" is known (Personal).
 */
export function profileOf(rec, home = null) {
  const dir = trimSlash(rec?.env?.CLAUDE_CONFIG_DIR);
  if (!dir) return PROFILES[0];
  const h = trimSlash(home);
  return PROFILES.find((p) => h && dir === `${h}/${p.dir}`) ?? { key: "other", name: dir, dir, bin: "claude" };
}

/** What a person reads for a record: "Claude Code (Work)", "Codex". */
export function agentName(rec, home = null) {
  const name = AGENTS[rec?.agent]?.name ?? rec?.agent ?? "";
  return rec?.agent === "claude" ? `${name} (${profileOf(rec, home).name})` : name;
}

/**
 * The command line that resumes or forks a session. A session recorded with
 * its agent's variables (`CLAUDE_CONFIG_DIR`) gets them back through `env`,
 * and its profile's own command (`home`: the home folder, to tell profiles apart).
 */
export function command(rec, kind = "resume", home = null) {
  const agent = AGENTS[rec?.agent];
  if (!agent || typeof agent[kind] !== "function" || !validId(rec.session)) return null;
  const argv = agent[kind](rec.session, rec.flags ?? []);
  if (rec.agent === "claude") argv[0] = profileOf(rec, home).bin;
  const vars = Object.entries(agentEnv(rec.agent, rec.env ?? {}));
  return vars.length ? ["env", ...vars.map(([k, v]) => `${k}=${v}`), ...argv] : argv;
}

/** One word for a POSIX shell, quoted only when it needs to be. */
export function shQuote(word) {
  const s = String(word);
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

export const shJoin = (argv) => argv.map(shQuote).join(" ");

const num = (v) => (v === undefined || v === "" || v === null ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** A terminal's labels as a record, or null when it carries no session. */
export function readRecord(labels) {
  const get = (k) => labels?.[PREFIX + k];
  const session = get("session");
  if (!session) return null;
  let flags = [];
  try {
    const parsed = JSON.parse(get("flags") || "[]");
    if (Array.isArray(parsed)) flags = parsed.map(String);
  } catch { /* a hand-edited label: carry nothing */ }
  let env = {};
  try {
    const parsed = JSON.parse(get("env") || "{}");
    // Only the variables the agent declares: a label must not set LD_PRELOAD.
    if (parsed && typeof parsed === "object") env = agentEnv(get("agent"), parsed);
  } catch { /* a hand-edited label: no variables */ }
  return {
    agent: get("agent") || null,
    session,
    cwd: get("cwd") || null,
    flags,
    env,
    transcript: get("transcript") || null,
    shell: num(get("shell")),
    since: get("since") || null,
    at: num(get("at")),
    resumed: num(get("resumed")),
    failed: num(get("failed")),
    auto: get("auto") !== "off",
  };
}

/** `k=v` arguments for `hc label`. A null or "" value removes that label. */
export function labelArgs(fields) {
  return Object.entries(fields).map(([k, v]) => `${PREFIX}${k}=${v === null || v === undefined ? "" : v}`);
}

/**
 * The labels a resume writes, by hand or after a restart: the terminal's
 * program now, and when. Written before the agent starts, so a second shell
 * can't resume the same session again.
 */
export const resumedArgs = ({ pid, since, now = Date.now() }) =>
  labelArgs({ shell: pid, since, resumed: now, failed: null, ended: null });

/** Every Revive label, removed. `auto` stays: it is the person's choice for that terminal. */
export const clearArgs = () => labelArgs(Object.fromEntries(KEYS.filter((k) => k !== "auto").map((k) => [k, null])));

/**
 * Where a remembered session stands, given its terminal now:
 * - running      the agent is in the terminal's foreground
 * - lost         the terminal's program was replaced (a restart or reboot)
 *                and the session did not come back
 * - interrupted  the agent died under a shell that survived (a signal, a crash)
 * - failed       a resume was tried and the agent gave up at once
 * A session the person ended themselves is never remembered, so it has no state.
 */
export function stateOf(rec, terminal) {
  if (!rec) return null;
  if (terminal.live) return "running";
  if (rec.failed) return "failed";
  if (rec.shell !== null && terminal.pid !== null && !sameShell(rec, terminal)) return "lost";
  return "interrupted";
}

/**
 * Whether the terminal still runs the program the session was recorded under.
 * Pids start over after a reboot, so a new shell can get the old one's pid;
 * its start time tells them apart. A record without one compares pids only.
 */
export function sameShell(rec, { pid, since = null }) {
  if (rec.shell !== pid) return false;
  return !rec.since || !since || rec.since === since;
}

/**
 * Whether a shell that just started should resume its terminal's session.
 * Only the terminal's own shell (not one started inside it), only after the
 * program it held was replaced, and only when nobody turned it off.
 */
export function shouldResume(rec, { pid, since = null, shellPid, env = {} }) {
  if (!rec) return { go: false, why: "nothing remembered" };
  if (!AGENTS[rec.agent]) return { go: false, why: `unknown agent ${rec.agent}` };
  if (!validId(rec.session)) return { go: false, why: "malformed session id" };
  if (pid === null || shellPid !== pid) return { go: false, why: "not the terminal's own shell" };
  if (env.REVIVE_AUTO === "0") return { go: false, why: "REVIVE_AUTO=0" };
  if (!rec.auto) return { go: false, why: "turned off for this terminal" };
  // It was tried after the last restart and the agent gave up at once (its
  // folder is gone, the session can't be found): trying at every restart would
  // fail the same way. The dialog still offers it by hand.
  if (rec.failed) return { go: false, why: "the last resume failed" };
  if (sameShell(rec, { pid, since })) return { go: false, why: "same shell as before" };
  return { go: true, why: "the terminal's program was replaced" };
}

/** `cd -- <folder> && <agent> … --resume <id>`, one line, or "". */
export function resumeLine(rec, home = null) {
  const argv = command(rec, "resume", home);
  if (!argv) return "";
  return `${rec.cwd ? `cd -- ${shQuote(rec.cwd)} && ` : ""}${shJoin(argv)}`;
}

/**
 * What the recovered shell runs: say what is happening, go back to the
 * session's folder, start the agent, and mark the terminal failed when the
 * agent quits within a few seconds with an error (a session it can't find).
 */
export function resumeScript(rec, engine, home = null) {
  const line = resumeLine(rec, home);
  if (!line) return "";
  const name = agentName(rec, home);
  const note = `↻ Revive: resuming ${name} session ${shortId(rec.session)}. REVIVE_AUTO=0 skips this.`;
  const body = [
    `  printf '\\033[2m%s\\033[0m\\n' ${shQuote(note)}`,
    `  __revive_t=$SECONDS`,
    `  ${line}`,
    `  if [ $? -ne 0 ] && [ $((SECONDS - __revive_t)) -lt 15 ]; then node ${shQuote(engine)} failed; fi`,
    `  unset __revive_t`,
  ];
  // The agent gets the terminal itself: while a shell starts, its input and
  // output may be held by something else (an instant prompt), and an agent
  // that doesn't see a terminal runs non-interactively and quits. It is the
  // terminal's own device (/dev/ttys004), found from the shell's process: an
  // agent on /dev/tty crashes on macOS, where kqueue can't watch that alias.
  // REVIVE_TTY: another device, for tests.
  return [
    `__revive_tty="\${REVIVE_TTY:-/dev/$(ps -o tty= -p $$ 2>/dev/null | tr -d ' ')}"`,
    `case "$__revive_tty" in /dev/|/dev/\\?*|/dev/-*) __revive_tty= ;; esac`,
    `if [ -n "$__revive_tty" ] && { : >"$__revive_tty"; } 2>/dev/null; then {`,
    ...body,
    `} <"$__revive_tty" >"$__revive_tty" 2>&1; else {`,
    ...body,
    `}; fi`,
    `unset __revive_tty`,
  ].join("\n");
}

/** "3m ago", for a timestamp in ms. */
export function ago(ms, now = Date.now()) {
  if (!ms) return "";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
