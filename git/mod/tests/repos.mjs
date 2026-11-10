// Throwaway repositories for the tests, and Herdr's exec as executeAction sees it.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// No global or system config, a fixed author, and an editor that fails: nothing may open one.
export const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@t", GIT_EDITOR: "false", GIT_SEQUENCE_EDITOR: "false" };
export const base = mkdtempSync(join(tmpdir(), "git-mod-"));
let n = 0;
export const fresh = (name) => `${name}${n++}`;
export const repo = () => { const d = join(base, fresh("r")); execFileSync("git", ["init", "-q", "-b", "main", d], { env }); return d; };
export const git = (d, ...a) => execFileSync("git", a, { cwd: d, env, encoding: "utf8" }).trim();
export const tryGit = (d, ...a) => spawnSync("git", a, { cwd: d, env, encoding: "utf8" });
// Herdr's exec shape: (program, argv, { cwd, on }) → { code, stdout, stderr }.
export const exec = async (p, args, opts = {}) => { const r = spawnSync(p, args, { cwd: opts.cwd, env, encoding: "utf8" }); return { code: r.status, stdout: r.stdout, stderr: r.stderr }; };
export const ctxOf = (d, extra = {}) => ({ root: d, on: null, head: tryGit(d, "rev-parse", "--verify", "-q", "HEAD").stdout.trim() || null,
  current: tryGit(d, "symbolic-ref", "-q", "--short", "HEAD").stdout.trim() || null, branches: [], remotes: [], ...extra });
export const act = async (d, action, values = {}, extra = {}) => (await import("../execute.js")).executeAction(action, values, ctxOf(d, extra), exec);
export const commit = (d, file, text, message = file) => { writeFileSync(join(d, file), text); git(d, "add", "--", file); git(d, "commit", "-qm", message); return git(d, "rev-parse", "HEAD"); };
