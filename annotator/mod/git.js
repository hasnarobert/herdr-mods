// Reading a checkout: which files changed against the chosen baseline, and their diffs.
// Every Git command here only reads: no index refresh, no locks, no fetch. Ported from
// upstream's src/git.rs.
import { cutToBytes, exceedsBytes, messageOf, utf8Length } from "./bytes.js";

/** Herdr cuts a command's output here without saying so. */
export const EXEC_CAP = 8 * 1024 * 1024;
/** An ordinary command, and a diff preview before "Load large diff". */
export const MAX_OUTPUT = 512 * 1024;
/** File lists, and one diff the person asked to load in full. */
const MAX_DIFF_OUTPUT = 8 * 1024 * 1024;
const MAX_ROWS = 50000;
const MAX_LINE_BYTES = 8192;
const PREVIEW_ROWS = 2000;
const PREVIEW_LINES = 2020;
const MAX_CONTEXT = 1000000;

// Nothing below may write under .git, run a repository's diff driver, or depend on its settings.
const READ_ONLY = ["--literal-pathspecs", "--no-optional-locks", "-c", "core.fsmonitor=false",
  "-c", "diff.autoRefreshIndex=false", "-c", "diff.suppressBlankEmpty=false"];

/** Lines of `text` without their line breaks ("\n" or "\r\n"); no empty last line. */
export function splitLines(text) {
  if (!text) return [];
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines.map(line => line.endsWith("\r") ? line.slice(0, -1) : line);
}

/** A program's result within `limit` bytes: `{ code, text, truncated, stderr }`. */
export function limited(result, limit) {
  const stdout = result.stdout ?? "";
  const over = exceedsBytes(stdout, limit);
  const capped = limit >= EXEC_CAP && stdout.length * 3 >= EXEC_CAP - 8 && utf8Length(stdout) >= EXEC_CAP - 8;
  return { code: result.code, text: over ? cutToBytes(stdout, limit) : stdout, truncated: over || capped, stderr: result.stderr ?? "" };
}

/** Upstream's wording for a program that ran and failed. */
export function failure(out, command) {
  const diagnostic = out.text.slice(0, 8192);
  const omitted = diagnostic.length < out.text.length || out.truncated;
  const shown = diagnostic.trim() ? `\n${diagnostic.trim()}${omitted ? " [stdout truncated]" : ""}` : "";
  return `${command} failed (${out.code}): ${out.stderr.trim()}${shown}`;
}

// Exit 1 is an answer for Git's yes/no queries and for --no-index diffs.
async function git(io, scope, args, diffLimit = MAX_DIFF_OUTPUT) {
  let result;
  try { result = await io.exec("git", [...READ_ONLY, "-C", scope.repo, ...args], { on: scope.machine ?? null }); }
  catch (error) { throw new Error(messageOf(error)); }
  const metadata = args.includes("--name-status") || args.includes("--raw") || args.includes("--numstat")
    || args[0] === "status" || args[0] === "for-each-ref";
  const out = limited(result, metadata ? MAX_DIFF_OUTPUT : args[0] === "diff" ? diffLimit : MAX_OUTPUT);
  if (out.code !== 0 && out.code !== 1) throw new Error(failure(out, "Git command"));
  return out;
}

/** The output of a Git query that must succeed and fit. */
export async function required(io, scope, args) {
  const out = await git(io, scope, args);
  if (out.code !== 0 || out.truncated) throw new Error(`Git query failed or exceeded its size limit: ${args[0] ?? "git"}`);
  return out.text;
}

const trimmed = out => out.code === 0 ? out.text.trim() : null;

/** `{ mode, base }` of a scope, whose default (uncommitted, no base) is left out when saved. */
export function comparisonOf(scope) {
  return { mode: scope.comparison?.mode ?? "uncommitted", base: scope.comparison?.base ?? null };
}

/** A scope as it is saved and shown: `{ repo, machine }`, plus `comparison` unless it is the default. */
export function wireScope(repo, machine, comparison) {
  const custom = comparison.mode !== "uncommitted" || comparison.base !== null;
  return { repo, machine: machine ?? null, ...(custom ? { comparison: { mode: comparison.mode, base: comparison.base } } : {}) };
}

async function repositoryRoot(io, scope) {
  if (!scope.repo || scope.repo.includes("\0")) throw new Error("A checkout folder is required");
  const machine = scope.machine;
  if (machine != null && (machine === "" || machine.startsWith("-") || !/^[A-Za-z0-9._-]+$/.test(machine))) {
    throw new Error("Invalid herdr-core machine name");
  }
  return (await required(io, scope, ["rev-parse", "--show-toplevel"])).replace(/\n+$/, "");
}

// Local or remote-tracking develop may be stale. Prefer the one whose common ancestor with
// HEAD is the closer one, so upstream work that was already there is never shown as yours.
async function closestDevelop(io, scope, bases) {
  if (bases.includes("origin/develop")) {
    const local = await git(io, scope, ["merge-base", "develop", "HEAD"]);
    const remote = await git(io, scope, ["merge-base", "origin/develop", "HEAD"]);
    if (remote.code === 0 && (local.code !== 0 || (local.text !== remote.text
      && (await git(io, scope, ["merge-base", "--is-ancestor", local.text.trim(), remote.text.trim()])).code === 0))) {
      return "origin/develop";
    }
  }
  return "develop";
}

async function branchBase(io, scope, requested, bases, branch) {
  if (requested) return requested;
  if (bases.includes("develop")) return closestDevelop(io, scope, bases);
  const remoteHead = trimmed(await git(io, scope, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]));
  if (remoteHead && bases.includes(remoteHead)) return remoteHead;
  const fallback = ["origin/develop", "origin/main", "origin/master", "develop", "main", "master"]
    .find(name => bases.includes(name) && branch !== name);
  if (!fallback) throw new Error("Choose a base branch; no default base is available locally");
  return fallback;
}

// Without an index refresh, --raw can report M from stat data alone even when the content
// equals the base. --numstat compares content, still without touching the index. Mode-only
// changes and submodules have no line counts and are kept.
function changedEntries(output) {
  const raw = new Map(), contentChanged = new Set();
  const records = output.split("\0");
  if (records.at(-1) === "") records.pop();
  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    if (record.startsWith(":")) {
      const fields = record.slice(1).split(/\s+/).filter(Boolean);
      if (fields.length !== 5) throw new Error("Invalid Git raw diff output");
      const path = records[++index];
      if (path === undefined) throw new Error("Missing Git raw diff path");
      raw.set(path, { status: fields[4], structural: fields[0] !== fields[1] || fields[4] !== "M" || fields[0] === "160000" });
    } else {
      const parts = record.split("\t");
      if (parts.length < 3) throw new Error("Invalid Git numstat output");
      contentChanged.add(parts.slice(2).join("\t"));
    }
  }
  const entries = new Map();
  for (const [path, entry] of raw) if (entry.structural || contentChanged.has(path)) entries.set(path, entry.status);
  return entries;
}

const safePath = path => path !== "" && !path.startsWith("/") && !path.includes("\0")
  && !path.split("/").some(part => part === ".." || part === "");

/**
 * The checkout as it is now: branch, baseline, every changed file, and the diff of the
 * viewed file. `scope.comparison.mode` picks the baseline: `uncommitted` (HEAD), `last_commit`
 * (HEAD's parent) or `branch` (the merge base with `base`, or with a default base).
 */
export async function snapshot(io, scope, view) {
  if (view.context > MAX_CONTEXT) throw new Error("Context must be between 0 and 1000000 lines");
  const comparison = comparisonOf(scope);
  const at = { repo: await repositoryRoot(io, scope), machine: scope.machine ?? null };
  const [headOut, branchOut, refs] = await Promise.all([
    git(io, at, ["rev-parse", "--verify", "--quiet", "HEAD"]),
    git(io, at, ["symbolic-ref", "--short", "-q", "HEAD"]),
    required(io, at, ["for-each-ref", "--format=%(refname:short) %(symref)", "refs/heads", "refs/remotes"]),
  ]);
  const head = trimmed(headOut), branch = trimmed(branchOut);
  // A remote's HEAD is a symbolic alias for its default branch (newer Git prints it as plain
  // "origin"), not a branch to compare with.
  const bases = splitLines(refs).map(line => line.split(" ")).filter(([name, alias]) => name && !alias).map(([name]) => name);

  let mergeBase = null;
  if (comparison.mode === "branch") {
    if (head === null) throw new Error("Branch scope needs a commit and a base branch");
    const base = await branchBase(io, at, comparison.base, bases, branch);
    let commit;
    try { commit = await required(io, at, ["rev-parse", "--verify", "--end-of-options", `${base}^{commit}`]); }
    catch { throw new Error(`Base '${base}' is not available locally; choose a local ref (no automatic fetch)`); }
    try { mergeBase = (await required(io, at, ["merge-base", commit.trim(), "HEAD"])).trim(); }
    catch { throw new Error("Base and HEAD have no common ancestor"); }
    comparison.base = base;
  } else comparison.base = null;

  let baseline = mergeBase ?? head;
  if (comparison.mode === "last_commit") {
    if (head === null) throw new Error("Last commit scope needs a commit");
    // A root commit is compared with the empty tree. hash-object without -w only computes its name.
    baseline = trimmed(await git(io, at, ["rev-parse", "--verify", "--quiet", "HEAD^"]))
      ?? (await required(io, at, ["hash-object", "-t", "tree", "/dev/null"])).trim();
  }

  const [status, changed] = await Promise.all([
    required(io, at, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]),
    baseline === null ? null
      : required(io, at, ["diff", "--raw", "--numstat", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", baseline, "--"]),
  ]);
  const entries = changed === null ? new Map() : changedEntries(changed);
  for (const entry of status.split("\0")) {
    if (!entry) continue;
    if (entry.length < 4) throw new Error("Invalid Git status record");
    if (baseline === null || entry.startsWith("?? ")) entries.set(entry.slice(3), entry.slice(0, 2));
  }
  const files = [...entries.keys()].sort((a, b) => a < b ? -1 : a > b ? 1 : 0).map(path => {
    if (!safePath(path)) throw new Error("Git returned an invalid relative path");
    return { path, status: entries.get(path), rows: [], note: null, truncated: false, loaded: false };
  });
  const selected = view.file != null && files.some(file => file.path === view.file) ? view.file : files[0]?.path ?? null;
  const result = {
    scope: wireScope(at.repo, at.machine, comparison), branch, head, revision: "", files, limited: false, bases,
    merge_base: mergeBase, baseline, view: { file: selected, context: view.context, large_diff: view.large_diff },
  };
  if (selected !== null) await hydrate(io, result, [selected]);
  seal(io, result);
  return result;
}

const hide = (file, note) => { file.rows = []; file.truncated = true; file.note = note; };
const LARGE = "Large diff hidden. Choose Load large diff to read it.";

/** Loads the diffs of `paths` into `snapshot.files`, within the preview limits. */
export async function hydrate(io, snapshot, paths) {
  const { baseline, view } = snapshot, unified = `--unified=${view.context}`;
  let budget = Math.max(0, MAX_DIFF_OUTPUT - snapshot.files.reduce((sum, file) => sum + file.rows.reduce((bytes, row) => bytes + utf8Length(row.text), 0), 0));
  for (const file of snapshot.files) {
    if (file.loaded || !paths.includes(file.path)) continue;
    file.loaded = true;
    if (budget === 0) { file.truncated = true; file.note = "Preview budget reached; select this file to load it first"; continue; }
    // No external diff drivers, textconv, index updates, staging or private Git refs.
    const untracked = file.status === "??" || baseline === null;
    const args = untracked
      ? ["diff", "--no-index", "--no-ext-diff", "--no-textconv", "--no-color", unified, "--", "/dev/null", file.path]
      : ["diff", baseline, "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", unified, "--", file.path];
    const large = view.large_diff && view.file === file.path;
    const out = await git(io, snapshot.scope, args, large ? MAX_DIFF_OUTPUT : MAX_OUTPUT);
    if (out.code !== 0 && !(untracked && out.code === 1)) throw new Error(`Cannot load diff for ${file.path}: ${out.text.trim()}`);
    const lines = splitLines(out.text);
    if (!large && (out.truncated || lines.length > PREVIEW_LINES)) { hide(file, LARGE); continue; }
    const size = utf8Length(out.text);
    if (lines.some(line => exceedsBytes(line, MAX_LINE_BYTES))) {
      hide(file, "Diff contains lines over 8192 bytes; file notes only");
      budget = Math.max(0, budget - size);
      continue;
    }
    const cut = out.truncated || size > budget;
    let patch = out.text;
    if (cut) {
      const prefix = cutToBytes(out.text, Math.min(size, budget));
      patch = prefix.slice(0, prefix.lastIndexOf("\n") + 1);
    }
    file.rows = parseDiff(patch);
    budget = Math.max(0, budget - size);
    if (cut) { file.truncated = true; file.note = "Showing the first 8 MiB of this diff; file notes only"; }
    if (!large && file.rows.length > PREVIEW_ROWS) hide(file, LARGE);
    else if (file.rows.length > MAX_ROWS) {
      file.rows.length = MAX_ROWS; file.truncated = true;
      file.note = `Only the first ${MAX_ROWS} rows are shown; file notes only`;
    }
    if (!file.rows.length && !file.truncated) file.note = "Binary, mode-only, submodule, or no text diff";
  }
}

/** Stamps `snapshot.revision`: it changes whenever anything a review depends on changes. */
export function seal(io, snapshot) {
  snapshot.revision = "";
  snapshot.revision = io.sha256(JSON.stringify(snapshot));
}

/**
 * A copy of `snapshot` in which every commented file shows the context its comments were
 * written with, even when the visible preview is collapsed. Used to find comments again;
 * it never changes the visible rows.
 */
export async function validationSnapshot(io, snapshot, comments) {
  const result = { ...snapshot, files: [...snapshot.files] };
  const contexts = new Map();
  for (const comment of comments) {
    if (comment.anchor.lines && comment.branch === snapshot.branch) {
      contexts.set(comment.path, Math.max(contexts.get(comment.path) ?? 0, Math.min(comment.context, MAX_CONTEXT)));
    }
  }
  for (const [path, context] of contexts) {
    const index = result.files.findIndex(file => file.path === path);
    if (index < 0) continue;
    if (context <= snapshot.view.context && !result.files[index].truncated) continue;
    const expanded = { ...snapshot,
      files: [{ ...snapshot.files[index], rows: [], loaded: false, truncated: false, note: null }],
      view: { file: path, context: Math.max(context, snapshot.view.context), large_diff: true } };
    await hydrate(io, expanded, [path]);
    result.files[index] = expanded.files[0];
  }
  return result;
}

function hunkStart(range, missing) {
  if (range === undefined) throw new Error(missing);
  const value = range.slice(1).split(",")[0];
  if (!/^\d{1,10}$/.test(value)) throw new Error("Invalid diff line number");
  return Number(value);
}

/**
 * A unified diff as rows `{ kind, old, new, text }`: `hunk` headers, `add`, `delete` and
 * `context` lines numbered on the side(s) they exist on, and `meta` for anything else inside
 * a hunk (such as "\ No newline at end of file"). The file header before the first hunk is skipped.
 */
export function parseDiff(patch) {
  const rows = [];
  let oldLine = 0, newLine = 0, inHunk = false;
  for (const line of splitLines(patch)) {
    if (line.startsWith("@@ ")) {
      const parts = line.split(/\s+/).filter(Boolean);
      oldLine = hunkStart(parts[1], "Missing old hunk range");
      newLine = hunkStart(parts[2], "Missing new hunk range");
      inHunk = true;
      rows.push({ kind: "hunk", old: null, new: null, text: line });
    } else if (inHunk) {
      const mark = line[0], text = line.slice(1);
      if (mark === "+") rows.push({ kind: "add", old: null, new: newLine++, text });
      else if (mark === "-") rows.push({ kind: "delete", old: oldLine++, new: null, text });
      else if (mark === " ") rows.push({ kind: "context", old: oldLine++, new: newLine++, text });
      else rows.push({ kind: "meta", old: null, new: null, text: line });
    }
  }
  return rows;
}
