// The session in the focused terminal, as plain data. Pure: no Herdr imports.
import { contextLevel, tokens } from "./format.js";
import { isOnBar } from "./prefs.js";

// Session: { app, tokens, window|null, calls, compactions|null, last: { trigger, pre, post }|null,
//            config: the profile folder it runs in (~/.claude, ~/.claude-<work>) | null }
// compactions is null where the agent's log isn't known to record them, which is not 0.
export function parseSession(text, app) {
  const f = Object.fromEntries((text ?? "").trim().split(/\s+/).map((kv) => kv.split("=")));
  const n = (k) => (/^\d+$/.test(f[k] ?? "") ? Number(f[k]) : null);
  if (!n("tokens")) return null;
  return {
    app,
    tokens: n("tokens"),
    window: n("window") || null,
    calls: n("calls") ?? 0,
    compactions: n("compactions"),
    last: f.lastTrigger ? { trigger: f.lastTrigger, pre: n("lastPre"), post: n("lastPost") } : null,
    config: f.config || null,
  };
}

// Decimals dropped and coloured by contextLevel, like the bar's ctx and the status line's.
const percent = (s) => Math.floor((s.tokens / s.window) * 100);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function context(s) {
  if (!s.window) return { text: tokens(s.tokens), detail: null, fill: null, level: "ok" };
  const p = percent(s);
  return { text: `${p}%`, detail: `${tokens(s.tokens)} of ${tokens(s.window)}`, fill: Math.min(1, s.tokens / s.window), level: contextLevel(p) };
}

// profile: the account's name (Personal, Work), when known.
export function sessionView(s, title, profile = null) {
  if (!s) return null;
  return {
    title,
    profile,
    context: context(s),
    calls: plural(s.calls, "call"),
    compactions: s.compactions != null ? plural(s.compactions, "compaction") : null,
    last: s.last ? `last: ${s.last.trigger}, ${tokens(s.last.pre)} → ${tokens(s.last.post)}` : null,
  };
}

export function sessionOnBar(s, prefs) {
  if (!s) return [];
  const c = context(s);
  return [
    { id: "context", text: `ctx ${c.text}`, level: c.level },
    { id: "calls", text: `⇄ ${s.calls}`, level: "ok" },
    s.compactions != null ? { id: "compactions", text: `▼ ${s.compactions}`, level: "ok" } : null,
  ].filter((n) => n && isOnBar(prefs, n.id));
}
