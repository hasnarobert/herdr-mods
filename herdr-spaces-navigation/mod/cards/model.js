// The first row of a Claude or Codex agent's card: its model, effort and context. Pure (no herdr import),
// so node can test it.
//
// It reads what Claude Code gives the status line, which the user's status line keeps per session
// in ~/.local/state/claude-statusline/<session id>.json (both profiles). parseModelStatus and
// contextLevel follow mods/usage-limits (lib/claude-session.js parseStatus, lib/format.js
// contextLevel), kept in step by hand: a mod can only import its own files.

/** { model, effort | null, context (percent, no decimals) | null }, or null. */
export function parseModelStatus(text) {
  let s;
  try { s = JSON.parse(text ?? ""); } catch { return null; }
  if (!s?.session_id || !s.model?.display_name) return null;
  const pct = s.context_window?.used_percentage;
  return {
    // As the status line shows it: "Opus 5.5 (1M context)" is "Opus 5.5".
    model: String(s.model.display_name).replace(/ \([^)]*context\)$/, ""),
    effort: s.effort?.level ?? null,
    // Decimals dropped, as the status line shows it (49.7 is 49%, still green there).
    context: typeof pct === "number" ? Math.floor(pct) : null,
  };
}

/**
 * The sessions whose status line wrote, from a folder watch's paths (the status line keeps
 * <session id>.json in `dir`, written through a dotted temporary file), each once; null when the
 * batch holds the folder itself, Herdr's "refresh everything", which can't say which. A copy of
 * mods/usage-limits' statusIds (lib/claude-session.js).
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

/** The status line's ctx colours (the user's rule): green below 50%, yellow from 50, red from 80. */
export function contextLevel(percent) {
  if (percent >= 80) return "hot";
  if (percent >= 50) return "warn";
  return "ok";
}

const TONE = { ok: "green", warn: "yellow", hot: "red" };

// One colour per model family, any version (the user's pick: mockup A, Fable in fuchsia). Fixed,
// not the theme's: none is green, amber or red, which the cards already use for state. The colour
// is how capable (and costly) the family is, whoever makes it (the user's rule, 2026-12-16), so
// Codex's GPT families take the same four by Codex's own descriptions of them: Astra "most
// capable" as Fable, Sol "go-to" as Opus, Terra "efficient" as Sonnet, Luna "fast and affordable"
// as Haiku.
export const MODEL_COLORS = {
  fable: "#ff5cf0", opus: "#7aa2f7", sonnet: "#2ac3de", haiku: "#c0caf5",
  astra: "#ff5cf0", sol: "#7aa2f7", terra: "#2ac3de", luna: "#c0caf5",
};

/** The colour of a model's family ("Fable 5.2", "GPT-6.2-Sol"), or null for one of no known family. */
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

/**
 * A Codex session's { model, effort | null, context | null } from what Codex gave its status line,
 * kept by the user's Codex status line per Codex process (~/.local/state/codex-statusline/<pid>.json:
 * { pid, at, state }, state as Codex documents it: thread.model.display_name and reasoning_level,
 * thread.usage.context.used_percentage, or used_tokens of context_window_size). Null without a model.
 * A copy of mods/usage-limits' parseCodexStatus (lib/codex-session.js), kept in step by hand.
 */
export function parseCodexStatus(text) {
  let s;
  try { s = JSON.parse(text ?? ""); } catch { return null; }
  const thread = s?.state?.thread, name = thread?.model?.display_name;
  if (!name) return null;
  const c = thread.usage?.context ?? {};
  const pct = typeof c.used_percentage === "number" ? c.used_percentage
    : c.used_tokens != null && c.context_window_size ? (100 * c.used_tokens) / c.context_window_size : null;
  return { model: String(name), effort: thread.model.reasoning_level ?? null, context: pct == null ? null : Math.floor(pct) };
}

/** The model row: the model, its effort muted after it, and "ctx N%" on the right, the word
 *  "ctx" quiet and the tag in the level's colour (as on the status bar). `tint`: the sparkle and
 *  the model's name in its family's colour (null keeps them grey). */
export function modelRow(status) {
  if (!status?.model) return null;
  const known = typeof status.context === "number";
  return {
    kind: "model", icon: "model", iconTone: "muted", prefix: null, tint: modelColor(status.model),
    lead: modelLabel(status.model), suffix: status.effort ? `· ${status.effort}` : null,
    tag: known
      ? { tone: TONE[contextLevel(status.context)], parts: [{ text: "ctx ", tone: "muted" }, { text: `${status.context}%` }] }
      : { tone: "muted", parts: [{ text: "ctx —" }] },
  };
}
