// Codex: its token use on this machine (helpers/codex-usage.py sums Codex's own session logs; no
// request, no credentials). Its account reports no 5-hour or weekly limits (usage-based billing),
// so the bar shows tokens: today and the last 7 days, as counts, red once Codex says the spending
// cap is reached. If Codex ever sends limit windows, they show as percentages, like Claude's.
import { countWindow, errorReport, jsonLines, makeWindow, okReport } from "../lib/report.js";
import { tokens } from "../lib/format.js";

const SOURCE = "Codex session logs";
const PLANS = ["business", "enterprise", "team", "edu", "pro", "plus", "free"];

/** Codex's plan type as a plan badge ("self_serve_business_usage_based" → "business"), or null. */
export function planName(type) {
  const words = String(type ?? "").toLowerCase().split(/[^a-z]+/);
  return PLANS.find((p) => words.includes(p)) ?? null;
}

// Tokens as the person pays for them: what was sent fresh plus what came back. Cached input is
// cheaper and shown apart.
function counted(id, short, long, t, capped) {
  const fresh = Math.max(0, (t?.input ?? 0) - (t?.cached ?? 0));
  const count = fresh + (t?.output ?? 0);
  const detail = `${tokens(fresh)} new input · ${tokens(t?.cached ?? 0)} cached · ${tokens(t?.output ?? 0)} output · ${t?.responses ?? 0} responses`;
  return countWindow({ id, short, long, count, text: tokens(count), level: capped ? "hot" : "ok", detail: capped ? `Spending cap reached · ${detail}` : detail });
}

function limitWindow(id, w) {
  const minutes = Number(w.window_minutes);
  const short = minutes === 300 ? "5h" : minutes === 10080 ? "wk" : `${Math.round(minutes / 60)}h`;
  const long = minutes === 300 ? "5-hour" : minutes === 10080 ? "Weekly" : `${Math.round(minutes / 60)}-hour`;
  return makeWindow({ id, short, long, percent: w.used_percent, resetsAt: w.resets_at ?? null, durationSec: minutes ? minutes * 60 : null });
}

export function parse(text, now) {
  const r = jsonLines(text).at(-1);
  if (!r?.today || !r?.week) return errorReport(SOURCE, "Codex's session logs couldn't be read", now);
  const limits = r.limits ?? {};
  const windows = [["primary", limits.primary], ["secondary", limits.secondary]]
    .filter(([, w]) => w?.used_percent != null)
    .map(([id, w]) => limitWindow(id, w));
  const capped = limits.spend_control_reached === true || limits.rate_limit_reached_type != null;
  if (windows.length === 0) windows.push(counted("today", "today", "Today", r.today, capped), counted("week", "wk", "7 days", r.week, capped));
  return okReport(SOURCE, now, windows, planName(limits.plan_type));
}

/** Codex for this user: `configDir` is its home (CODEX_HOME), relative to the home folder. */
export function codexProvider({ id = "codex", name = "Codex", configDir = ".codex" } = {}) {
  return { id, name, configDir, agent: "codex", icon: "icons/codex.svg", helper: "helpers/codex-usage.py", program: "python3", missing: "no Codex here", parse };
}
