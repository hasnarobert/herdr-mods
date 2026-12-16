// The focused Codex session on the bar: what its status line was given (Codex's status-line
// provider saves it per Codex process, ~/.local/state/codex-statusline/<pid>.json; the usage-limits
// README's Apply shows the lines), the models Codex lists (~/.codex/models_cache.json, which Codex
// keeps itself), and the typist (helpers/codex-type.py) that works Codex's own /model picker: how it
// is run. The menus are lib/claude-session.js's (modelMenu, effortLevels, typistNote): Codex's
// models come in the same shape. Pure: no Herdr imports.

/** The typist, under the mod's folder. */
export const CODEX_TYPIST = "helpers/codex-type.py";

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * A Codex session's saved status ({ pid, at, state }: the provider's file) as the bar shows a
 * Claude session's: { sessionId, model, modelId, effort|null, context (percent)|null,
 * contextTokens|null, contextSize|null }, or null. Context is empty before the first turn.
 */
export function parseCodexStatus(text) {
  let saved;
  try {
    saved = JSON.parse(text ?? "");
  } catch {
    return null;
  }
  const thread = saved?.state?.thread;
  const model = thread?.model;
  if (!model?.display_name) return null;
  const ctx = thread.usage?.context ?? {};
  const used = num(ctx.used_tokens), size = num(ctx.context_window_size);
  const pct = num(ctx.used_percentage) ?? (used != null && size ? (100 * used) / size : null);
  return {
    sessionId: thread.id ?? `codex-${saved.pid}`,
    model: String(model.display_name),
    modelId: model.id ?? null,
    effort: model.reasoning_level ?? null,
    context: pct == null ? null : Math.floor(pct), // as Claude's: 49.7 is 49%
    contextTokens: used,
    contextSize: size,
  };
}

/**
 * The Codex processes whose status was written, from a folder watch's paths (<pid>.json, written
 * through <pid>.json.tmp), each once; null when the batch holds the folder itself, Herdr's
 * "refresh everything", which can't say which.
 */
export function codexPids(paths, dir) {
  const pids = new Set();
  for (const path of paths ?? []) {
    if (path === dir || path === `${dir}/`) return null;
    const m = path.startsWith(`${dir}/`) ? /^(\d+)\.json$/.exec(path.slice(dir.length + 1)) : null;
    if (m) pids.add(Number(m[1]));
  }
  return [...pids];
}

/**
 * The models Codex's /model lists (models_cache.json: visibility "list", in its order), in the shape
 * the menus take: [{ value, name, description, modelId, efforts, defaultEffort, older }], or null.
 * Codex calls the older ones "Previous generation …" and "Legacy …".
 */
export function parseCodexModels(text) {
  let cache;
  try {
    cache = JSON.parse(text ?? "");
  } catch {
    return null;
  }
  if (!Array.isArray(cache?.models)) return null;
  return cache.models.filter((m) => m?.slug && m.display_name && m.visibility === "list").map((m) => ({
    value: m.slug,
    name: m.display_name,
    description: m.description ?? "",
    modelId: m.slug,
    efforts: (m.supported_reasoning_levels ?? []).map((l) => l?.effort).filter(Boolean),
    defaultEffort: m.default_reasoning_level ?? null,
    older: /^(Previous generation|Legacy)\b/.test(m.description ?? ""),
  }));
}

/** The effort a switch to the model named `name` asks for: the current one if it offers it, else its default. */
export function codexEffortFor(models, name, effort) {
  const model = (models ?? []).find((m) => m.name === name);
  if (!model) return effort;
  return effort && model.efforts.includes(effort) ? effort : model.defaultEffort ?? effort;
}

/**
 * Why a menu can't type now, or null when it can: only at Codex's prompt. It refuses some commands
 * mid-task (and a refused /model would stay in its box), and typing while it asks would answer.
 * The typist's own words (helpers/codex-type.py blocked_reason).
 */
export function codexBlockedReason(status, kind) {
  void kind;
  if (status === "blocked") return "Codex is asking you something in that session. Answer it first.";
  if (!["idle", "done", "working"].includes(status)) return "This session isn't reporting its state, so nothing is typed into it.";
  if (status === "working") return "Codex is working. The model, effort and compaction change once it stops.";
  return null;
}

/** python3's arguments to run the typist (at `helper`) for one click. */
export function codexTypistArgs(helper, { terminal, kind = "switch", model = null, effort = null }) {
  const args = ["-I", helper, "--terminal", terminal, "--kind", kind];
  if (kind === "switch") args.push("--model", model, "--effort", effort);
  return args;
}
