// Finding a running Claude Code session from the files it writes, for one started
// before Revive's hooks were installed: the panel can then fork it and show it, though
// it won't come back by itself. The hooks stay the record; this is only the fallback.
// Engine-only (Node's fs): the panel never imports it.
//
// Local copy: Claude Code only, and every profile's folder is looked in (PROFILES), so
// a work session found here is forked under the work profile.

import { readFileSync } from "node:fs";
import { join } from "node:path";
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
