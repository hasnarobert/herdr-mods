// Finding a running Claude Code or Codex session from the files it writes, for one started
// before Revive's hooks were installed: the panel can then fork it and show it, though
// it won't come back by itself. The hooks stay the record; this is only the fallback.
// Engine-only (Node's fs): the panel never imports it.
//
// Local copy: Claude Code only, and every profile's folder is looked in (PROFILES), so
// a work session found here is forked under the work profile.

import { existsSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { PROFILES, validId } from "./core.js";

/**
 * The Claude Code config folders to look in, most likely first: the environment's own
 * CLAUDE_CONFIG_DIR, then each profile's folder under HOME.
 */
export function claudeDirs(env = process.env) {
  const home = env.HOME || "";
  return [...new Set([env.CLAUDE_CONFIG_DIR || join(home, ".claude"), ...PROFILES.map((p) => join(home, p.dir))])];
}

/**
 * The session the Claude Code process `pid` holds, from the `sessions/<pid>.json` it
 * keeps in its config folder: { session, dir } (the folder it was found in), or null.
 */
export function findClaudeSession(pid, dirs = claudeDirs()) {
  if (!pid) return null;
  for (const dir of dirs) {
    try {
      const id = JSON.parse(readFileSync(join(dir, "sessions", `${pid}.json`), "utf8")).sessionId;
      if (validId(id)) return { session: id, dir };
    } catch { /* not this folder */ }
  }
  return null;
}

// A Codex session log: `rollout-<when>-<session id>.jsonl`.
const CODEX_LOG = /\/rollout-[^/]*-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;

/**
 * The session the Codex process `pid` holds: Codex keeps its session log open while it runs
 * (checked on 0.175.0), so the log among the process's open files names it (Linux's /proc).
 * { session, transcript } (the log's path), or null.
 */
export function findCodexSession(pid, proc = "/proc") {
  if (!pid) return null;
  let fds;
  try { fds = readdirSync(join(proc, String(pid), "fd")); } catch { return null; }
  for (const fd of fds) {
    let path;
    try { path = readlinkSync(join(proc, String(pid), "fd", fd)); } catch { continue; }
    const id = CODEX_LOG.exec(path)?.[1];
    if (id && validId(id)) return { session: id, transcript: path };
  }
  return null;
}

/**
 * A Codex session's log, wherever Codex keeps it now: the path on record, or the same file
 * under `sessions/` or `archived_sessions/` of `codexHome` (an archived session still resumes).
 * The path, or null.
 */
export function findCodexLog(recorded, codexHome) {
  if (recorded && existsSync(recorded)) return recorded;
  const name = recorded ? basename(recorded) : null;
  if (!name) return null;
  const walk = (dir, depth) => {
    let items;
    try { items = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    for (const item of items) {
      if (item.isFile() && item.name === name) return join(dir, item.name);
      if (item.isDirectory() && depth > 0) { const found = walk(join(dir, item.name), depth - 1); if (found) return found; }
    }
    return null;
  };
  return walk(join(codexHome, "archived_sessions"), 4) ?? walk(join(codexHome, "sessions"), 4);
}
