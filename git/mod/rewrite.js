// Rewriting commits on the current branch, as lazygit does: reword, squash or fixup into the
// commit before, drop, move up or down. Each is one `git rebase -i` whose todo list is written
// for it, so no editor ever opens. No "herdr" import, so node tests run it against real repos.
//
// Only commits on the straight line below HEAD qualify: from HEAD down through commits with one
// parent each. A merge stops the line, so a rebase here never has merges to flatten.
import { READ } from "./git.js";

export const REWRITES = ["reword", "drop", "squash", "fixup", "moveUp", "moveDown"];
// These replay from the commit under the target's parent: the parent takes part too.
const FROM_GRANDPARENT = new Set(["squash", "fixup", "moveDown"]);
const objectId = (s) => typeof s === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(s);

/**
 * What the graph can offer for `hash`, from the commits it has loaded (newest first, each
 * { hash, parents }): null when it isn't on the straight line below HEAD (or is the root).
 */
export function rewriteOptions(commits, head, hash) {
  if (!head) return null;
  const by = new Map(commits.map((c) => [c.hash, c]));
  const line = [];
  for (let c = by.get(head); c && c.parents.length === 1; c = by.get(c.parents[0])) line.push(c.hash);
  const i = line.indexOf(hash);
  if (i < 0) return null;
  // Its parent is on the line too: it has a parent of its own to replay from.
  const below = i + 1 < line.length;
  return { reword: true, drop: true, moveUp: i > 0, moveDown: below, squash: below, fixup: below };
}

/** The todo lines for `op` on `hash`, given the commits being replayed, oldest first. */
export function todoFor(op, list, hash) {
  const i = list.indexOf(hash);
  if (i < 0) throw new Error("That commit isn't on this branch any more.");
  const lines = list.map((h) => `pick ${h}`);
  const swap = (a, b) => { [lines[a], lines[b]] = [lines[b], lines[a]]; };
  switch (op) {
    case "reword": case "drop": lines[i] = `${op} ${hash}`; break;
    case "squash": case "fixup":
      if (i === 0) throw new Error("There's no commit before it to fold it into.");
      lines[i] = `${op} ${hash}`; break;
    case "moveUp":
      if (i === list.length - 1) throw new Error("The newest commit can't move up.");
      swap(i, i + 1); break;
    case "moveDown":
      if (i === 0) throw new Error("It can't move below the commit it starts from.");
      swap(i, i - 1); break;
    default: throw new Error("Unknown rewrite");
  }
  return lines;
}

// Whether a remote branch already has `rev`: rewriting it then needs a force push.
async function pushed(rev, git) {
  const r = await git(["for-each-ref", "--count=1", "--format=%(refname)", "--contains", rev, "refs/remotes"]);
  return r.code === 0 && r.stdout.trim() !== "";
}
const message = (r) => (r?.code === 0 ? r.stdout.replace(/\s+$/, "") : "");

/**
 * Reads what an action's dialog needs before it opens: whether the commit is pushed, and the
 * message to start from (amend, reword). Other actions come back as they were.
 */
export async function prepareAction(action, ctx, exec) {
  const git = (args) => exec("git", [...READ, ...args], { cwd: ctx.root, on: ctx.on });
  if (action.type === "amend") {
    const [msg, isPushed] = await Promise.all([git(["log", "-1", "--format=%B"]), pushed("HEAD", git)]);
    return { ...action, message: message(msg), pushed: isPushed };
  }
  if (action.type === "rewrite" && objectId(action.hash)) {
    const [isPushed, msg] = await Promise.all([pushed(action.hash, git), action.op === "reword" ? git(["log", "-1", "--format=%B", action.hash]) : null]);
    return { ...action, pushed: isPushed, ...(msg ? { message: message(msg) } : {}) };
  }
  return action;
}

/**
 * The command a rewrite runs, read fresh from the repository: { commands } or { error }.
 * A command is { env, args }: git's editors come from the environment, which beats any
 * core.editor or GIT_EDITOR the person has, and the message never passes through a shell
 * (the editor line only names $GIT_PANEL_MESSAGE).
 */
export async function rewriteCommands(action, values, git) {
  if (!REWRITES.includes(action.op) || !objectId(action.hash)) throw new Error("Invalid rewrite");
  const from = await git([...READ, "rev-parse", "--verify", "-q", `${action.hash}~${FROM_GRANDPARENT.has(action.op) ? 2 : 1}^{commit}`]);
  if (from.code !== 0) return { error: "There's no commit under it to replay from." };
  const base = from.stdout.trim();
  const [list, merges] = await Promise.all([git([...READ, "rev-list", "--reverse", `${base}..HEAD`]), git([...READ, "rev-list", "--merges", "--count", `${base}..HEAD`])]);
  if (list.code !== 0 || merges.code !== 0) return { error: "Couldn't read the history." };
  if (Number(merges.stdout.trim()) > 0) return { error: "There's a merge between that commit and HEAD. Rewrite it from a terminal." };
  let todo;
  try { todo = todoFor(action.op, list.stdout.split("\n").filter(Boolean), action.hash); } catch (e) { return { error: e.message }; }
  // The todo lines are verbs and hex hashes only, so quoting them is safe.
  const env = { GIT_SEQUENCE_EDITOR: `printf '%s\\n' ${todo.map((l) => `'${l}'`).join(" ")} >`, GIT_EDITOR: "true" };
  const args = ["rebase", "--interactive", "--autostash", "--no-update-refs", base];
  if (action.op !== "reword") return { commands: [{ env, args }] };
  const text = String(values.message ?? "").trim();
  if (!text) return { error: "The message is empty." };
  // whitespace: lines starting with # are part of the message, not comments to strip.
  return { commands: [{ env: { ...env, GIT_PANEL_MESSAGE: text, GIT_EDITOR: `printf '%s\\n' "$GIT_PANEL_MESSAGE" >` }, args: ["-c", "commit.cleanup=whitespace", ...args] }] };
}
