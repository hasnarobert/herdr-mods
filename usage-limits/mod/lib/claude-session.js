// The focused Claude session on the bar: its model, effort and context, what its account can
// switch to, the commands typed, and the typist (helpers/type-into.py) that types them: how it is
// run and what its answer means. Pure: no Herdr imports.
import { contextLevel } from "./format.js";
import { jsonLines } from "./report.js";

// /compact's own summary prompt stays; these are the extra instructions it gets.
export const COMPACT_KEEP_PROMPT = "Focus the summary on the work, not the path to it. Keep: the goal and the user's requirements, preferences and decisions (verbatim where wording matters); the problem and its root cause; the solution as it stands now: files changed, key code, commands and config, and why this approach was chosen; facts learned that still hold (how the system behaves, constraints, gotchas); what was verified and how; open questions and next steps. Drop: individual tool calls and their raw output, file contents that can be re-read, failed attempts and dead ends, superseded plans, and back-and-forth that changed nothing. For each approach that was ruled out, keep one line saying what it was and why it failed, so it is not tried again.";

/** What a click types into the session, exactly as a person would. */
export const COMMANDS = {
  model: (value) => `/model ${value}`,
  effort: (level) => `/effort ${level}`,
  compact: () => "/compact",
  compactKeep: () => `/compact ${COMPACT_KEEP_PROMPT}`,
};

const USUAL_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

// "claude-opus-5-5[1m]" and "claude-opus-5-5" are the same model.
const bareId = (id) => (id ? String(id).replace(/\[[^\]]*\]$/, "") : null);

/**
 * What Claude Code gave the status line (helpers/save-status.sh keeps it):
 * { sessionId, model, modelId, effort|null, context (percent)|null, contextTokens|null,
 *   contextSize|null }, or null.
 */
export function parseStatus(text) {
  let s;
  try {
    s = JSON.parse(text ?? "");
  } catch {
    return null;
  }
  if (!s?.session_id || !s.model?.display_name) return null;
  const pct = s.context_window?.used_percentage;
  const num = (v) => (typeof v === "number" ? v : null);
  return {
    sessionId: s.session_id,
    // As the status line shows it: "Opus 5.5 (1M context)" → "Opus 5.5".
    model: String(s.model.display_name).replace(/ \([^)]*context\)$/, ""),
    modelId: bareId(s.model.id),
    effort: s.effort?.level ?? null,
    // Decimals dropped, as the status line shows it (49.7 is 49%, still green there).
    context: typeof pct === "number" ? Math.floor(pct) : null,
    contextTokens: num(s.context_window?.total_input_tokens),
    contextSize: num(s.context_window?.context_window_size),
  };
}

/**
 * The sessions whose status line wrote, from a folder watch's paths (helpers/save-status.sh keeps
 * <session id>.json in `dir`, written through a dotted temporary file), each once; null when the
 * batch holds the folder itself, Herdr's "refresh everything", which can't say which.
 */
export function statusIds(paths, dir) {
  const ids = new Set();
  for (const path of paths ?? []) {
    if (path === dir || path === `${dir}/`) return null;
    const m = path.startsWith(`${dir}/`) ? /^([0-9A-Za-z-]+)\.json$/.exec(path.slice(dir.length + 1)) : null;
    if (m) ids.add(m[1]);
  }
  return [...ids];
}

/**
 * Why a menu can't type now, or null when it can. `status` is the agent's (idle, done, working,
 * blocked); `kind` "switch" (model, effort) or "compact". Like Claude's own prompt box: /model and
 * /effort are taken while it works, applying from its next request (checked on 2.1.319); a
 * compaction waits until it stops; while it asks you something, typing would answer the question.
 */
export function blockedReason(status, kind) {
  if (status === "blocked") return "Claude is asking you something in that session. Answer it first.";
  if (!["idle", "done", "working"].includes(status)) return "This session isn't reporting its state, so nothing is typed into it.";
  if (kind === "compact" && status === "working") return "Compaction waits until Claude stops working.";
  return null;
}

/**
 * The models the CLI offers an account (its initialize reply), each once, as /model takes them:
 * [{ value, name, description, modelId, efforts, older }], or null. "default" repeats one of
 * the others, so it is left out; full ids (claude-…) are the older models.
 */
export function parseModels(text) {
  const msg = jsonLines(text).find((m) => m.type === "control_response");
  const list = msg?.response?.subtype === "success" ? msg.response.response?.models : null;
  if (!Array.isArray(list)) return null;
  return list.filter((m) => m?.value && m.value !== "default").map((m) => ({
    value: m.value,
    name: m.displayName ?? m.value,
    description: m.description ?? "",
    modelId: bareId(m.resolvedModel ?? m.value),
    efforts: Array.isArray(m.supportedEffortLevels) ? m.supportedEffortLevels : [],
    older: m.value.startsWith("claude-"),
  }));
}

/** The model menu: current models first, older ones apart, the one in use checked. */
export function modelMenu(models, modelId) {
  const all = (models ?? []).map((m) => ({ ...m, current: m.modelId === bareId(modelId) }));
  return { main: all.filter((m) => !m.older), older: all.filter((m) => m.older) };
}

/** The effort levels of the model in use (the usual five while its list is unknown). */
export function effortLevels(models, modelId, effort) {
  const model = (models ?? []).find((m) => m.modelId === bareId(modelId));
  const levels = model ? model.efforts : USUAL_EFFORTS;
  return levels.map((l) => ({ level: l, current: l === effort }));
}

// ---- typing into the session: helpers/type-into.py does it, as a person at its keyboard would ----
// (its docstring says how: as a viewer of the terminal, right away; a draft stashed first; the
// switch question answered; the default Claude saves for new sessions put back).

/** The typist, under the mod's folder. */
export const TYPIST = "helpers/type-into.py";

/**
 * python3's arguments to run the typist (at `helper`) for one click: `terminal`, `text`, `kind`
 * ("switch": model or effort, "compact"), `confirm` (a model's name whose switch question to
 * answer, or null) and `settings` (the profile's settings.json whose saved defaults are put back;
 * null for a compaction, which saves nothing).
 */
export function typistArgs(helper, { terminal, text, kind = "switch", confirm = null, settings = null }) {
  const args = ["-I", helper, "--terminal", terminal, "--text", text, "--kind", kind];
  if (confirm) args.push("--confirm", confirm);
  if (settings) args.push("--settings", settings);
  return args;
}

/** What the typist said (its JSON line), or that it couldn't run ({ ok: false, reason: "crash" }). */
export function typistResult({ code, stdout, stderr } = {}) {
  try {
    const r = JSON.parse(String(stdout ?? "").trim().split("\n").at(-1));
    if (r && typeof r.ok === "boolean") return r;
  } catch {
    // not its JSON: it crashed
  }
  const words = String(stderr || stdout || "").trim().split("\n").filter(Boolean).at(-1);
  return { ok: false, reason: "crash", message: words || `python3 exited with ${code}` };
}

/**
 * The note for a typist's result ({ title, body, level }), or null when there is nothing to say.
 * `agent` names the program in the words ("Claude", or "Codex" for helpers/codex-type.py's).
 */
export function typistNote(r, agent = "Claude") {
  if (!r.ok) {
    if (r.reason === "blocked") return { title: "Not typed", body: r.message, level: "warning" };
    if (r.reason === "draft") return { title: `Clear ${agent}'s prompt first`, body: r.message || "There's text in its box and a prompt stashed already, so nothing was typed.", level: "warning" };
    if (r.reason === "unknown") return { title: `${agent} isn't at its prompt`, body: r.message || "Close what's open in that session, then try again.", level: "warning" };
    if (r.reason === "gone") return { title: "That session is gone", body: r.message || "", level: "warning" };
    return { title: "Couldn't type into the session", body: r.message || "it failed", level: "error" };
  }
  if (r.defaults?.error) return { title: "Your saved default wasn't put back", body: `Claude saved this change as the default for new sessions, and putting yours back failed: ${r.defaults.error}`, level: "warning" };
  if (r.saved) return { title: `${agent} saved this as its default`, body: `${agent} said the change is its default for new sessions now, not just this session's. Check its settings.`, level: "warning" };
  if (!r.shown) return { title: `Typed, but ${agent} hasn't shown it yet`, body: "Have a look at the session before trying again.", level: "info" };
  return null;
}

// One colour per model family, any version: the Spaces cards' (herdr-spaces-navigation
// cards/model.js, the user's pick: Fable fuchsia), so a model looks the same on the bar as on its
// card. The colour says how smart (and costly) a model is: GPT's tiers take the Claude family's
// colour of the same rank, Astra as Fable down to Luna as Haiku. A mod can import only its own
// files, so this is a copy: change both together.
export const MODEL_COLORS = {
  fable: "#ff5cf0", opus: "#7aa2f7", sonnet: "#2ac3de", haiku: "#c0caf5",
  astra: "#ff5cf0", sol: "#7aa2f7", terra: "#2ac3de", luna: "#c0caf5",
};

/** The colour of a model's family ("Fable 5.2", "GPT-6.3-Astra" → fuchsia), or null for one of no known family. */
export function modelColor(name) {
  const family = /\b(fable|opus|sonnet|haiku|astra|sol|terra|luna)\b/i.exec(String(name ?? ""))?.[1];
  return family ? MODEL_COLORS[family.toLowerCase()] : null;
}

/** A model's name as drawn: GPT ones as their family then version ("GPT-6.2-Sol" → "Sol 6.2", the
 *  user's ask), like Claude's "Opus 5.5"; any other name as it is. Only for drawing: Codex's picker
 *  lists the real names, so that is what a switch sends. */
export function modelLabel(name) {
  if (name == null) return null;
  const m = /^GPT[- ](\d+(?:\.\d+)*)[- ](\S.*)$/.exec(String(name));
  return m ? `${m[2]} ${m[1]}` : String(name);
}

/** The three parts on the bar; the model wears its family's colour (modelColor, null: the bar's
 *  quiet one), the context the status line's ctx colours (contextLevel). */
export function controlView(status) {
  if (!status) return null;
  const known = status.context != null;
  return {
    model: modelLabel(status.model),
    modelColor: modelColor(status.model),
    effort: status.effort,
    context: known ? `ctx ${status.context}%` : "ctx —",
    level: known ? contextLevel(status.context) : "ok",
  };
}

// Rough widths at 11.8px, as lib/view.js estimates the limits: each part is a 6 px-padded button.
const partWidth = (text) => 7 * text.length + 12;

/** The room the control takes on the bar, with its divider and gap. */
export function controlWidth(view) {
  if (!view) return 0;
  const parts = [view.model, view.effort, view.context].filter(Boolean);
  return parts.reduce((w, p) => w + partWidth(p), 0) + 2 * (parts.length - 1) + 29;
}
