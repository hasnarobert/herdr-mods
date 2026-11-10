// Git for the graph, with no herdr imports so node can test it: reading the
// history, the labels on each row and where they sit, and the actions behind
// the menus. Commands are argv arrays, never a shell line.

// Reads write nothing under .git (no index refresh or lock, no fsmonitor
// cookie), so the folder watch never wakes for the panel's own reads.
export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
export const STATUS = ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"];
export const UNCOMMITTED = "*";
// Git's pretty fields are NUL-free strings; -z terminates each seven-field record.
const FORMAT = "%H%x00%P%x00%an%x00%ae%x00%at%x00%D%x00%s";
const objectId = (s) => typeof s === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(s);
const refName = (s) => typeof s === "string" && s.length > 0 && !/^[-/]/.test(s)
  && !/[\x00-\x20\x7f~^:?*\[\\]/.test(s) && !s.includes("..") && !s.includes("@{")
  && s !== "@" && !s.endsWith(".") && s.split("/").every((p) => p && !p.startsWith(".") && !p.endsWith(".lock"));

function checkCommit(commit) {
  if (!objectId(commit?.hash) || !Array.isArray(commit.parents) || !commit.parents.every(objectId)) {
    throw new Error("Invalid commit identity");
  }
}

export function logArgs({ all, remotes, limit }) {
  // All branches walks local branches, tags, remote branches (with Remotes) and HEAD, as other Git tools do.
  // Not `--all`: it also walks the private refs of other tools, such as the per-turn checkpoints of
  // T3 Code (refs/t3/checkpoints/*), which have no label and show up as orphan commits.
  // `--ignore-missing` keeps a repository with no commits (no HEAD yet) an empty log.
  const scope = all ? ["--branches", "--tags", ...(remotes ? ["--remotes"] : []), "--ignore-missing", "HEAD"] : ["HEAD"];
  return ["log", "-z", ...scope, "--date-order", "--decorate=full", `-n${limit}`, `--format=${FORMAT}`];
}

export function parseRefs(text) {
  const refs = [];
  for (let name of text ? text.split(", ") : []) {
    const head = name.startsWith("HEAD -> ");
    if (head) name = name.slice(8);
    if (name === "HEAD") refs.push({ kind: "detached", name: "HEAD" });
    else if (name.startsWith("refs/heads/") && refName(name.slice(11))) refs.push({ kind: "branch", name: name.slice(11), head });
    else if (name.startsWith("tag: refs/tags/") && refName(name.slice(15))) refs.push({ kind: "tag", name: name.slice(15) });
    else if (name.startsWith("refs/remotes/") && !name.endsWith("/HEAD") && refName(name.slice(13))) refs.push({ kind: "remote", name: name.slice(13) });
  }
  return refs;
}

// Local names first, then remotes without a local twin ({ name: "origin/x", remote, branch }).
export function parseBranches(text, remotes = []) {
  const local = [], remote = [];
  for (const ref of text.split("\n").filter(Boolean)) {
    if (ref.startsWith("refs/heads/")) local.push({ name: ref.slice(11) });
    else if (ref.startsWith("refs/remotes/")) {
      const name = ref.slice(13), r = [...remotes].sort((a, b) => b.length - a.length).find((x) => name.startsWith(`${x}/`));
      if (!r) continue;
      const branch = name.slice(r.length + 1);
      if (branch && branch !== "HEAD") remote.push({ name, remote: r, branch });
    }
  }
  const have = new Set(local.map((b) => b.name));
  return [...local, ...remote.filter((b) => !have.has(b.branch))];
}

// An upstream ("origin/feat/x") as its remote and branch, the longest remote name that fits; null if none does.
export function upstreamParts(upstream, remotes = []) {
  if (!upstream) return null;
  const remote = [...remotes].sort((a, b) => b.length - a.length).find((r) => upstream.startsWith(`${r}/`));
  return remote ? { remote, branch: upstream.slice(remote.length + 1) } : null;
}

// The Branches view: every local branch (the current one first, then by newest commit), then the
// remote branches with no local twin. A line is ref, upstream, track, date, subject, NUL-separated.
export const BRANCH_LIST = [...READ, "for-each-ref", "--format=%(refname)%00%(upstream:short)%00%(upstream:track)%00%(committerdate:unix)%00%(subject)", "refs/heads", "refs/remotes"];

export function parseBranchList(text, remotes = [], current = null) {
  const local = [], remote = [], byLength = [...remotes].sort((x, y) => y.length - x.length);
  for (const line of text.split("\n").filter(Boolean)) {
    const [ref, upstream, track = "", time, ...subject] = line.split("\0");
    const row = { time: Number(time) || 0, subject: subject.join(" ") };
    if (ref.startsWith("refs/heads/")) {
      const name = ref.slice(11), a = /ahead (\d+)/.exec(track), b = /behind (\d+)/.exec(track);
      if (refName(name)) local.push({ ...row, name, current: name === current, upstream: upstream || null, ahead: a ? +a[1] : 0, behind: b ? +b[1] : 0, gone: track === "[gone]" });
    } else if (ref.startsWith("refs/remotes/")) {
      const name = ref.slice(13), r = byLength.find((x) => name.startsWith(`${x}/`)), branch = r ? name.slice(r.length + 1) : "";
      if (r && branch && branch !== "HEAD" && refName(name)) remote.push({ ...row, name, remote: r, branch });
    }
  }
  const have = new Set(local.map((b) => b.name)), newest = (x, y) => y.time - x.time;
  local.sort((x, y) => Number(y.current) - Number(x.current) || newest(x, y));
  return [...local, ...remote.filter((b) => !have.has(b.branch)).sort(newest)];
}

// Where the picker's selection starts: on the first match once there is a filter
// (row 0 is "Create branch…" when shown), else on row 0.
export const pickerStart = (matches, query, hasCreate) => (hasCreate && query.trim() && matches > 0 ? 1 : 0);

export function parseLog(text) {
  if (!text) return [];
  const fields = text.split("\0");
  if (fields.pop() !== "" || fields.length % 7 !== 0) throw new Error("Invalid history framing");
  const commits = [];
  for (let i = 0; i < fields.length; i += 7) {
    const [hash, parents, author, email, time, refs, subject] = fields.slice(i, i + 7);
    const parsed = parseRefs(refs);
    const commit = { hash, parents: parents ? parents.split(" ") : [], author, email, time: Number(time), refs: parsed, subject,
      head: parsed.some((r) => r.head || r.kind === "detached") };
    checkCommit(commit);
    if (!/^\d+$/.test(time) || !Number.isSafeInteger(commit.time)) throw new Error("Invalid commit time");
    commits.push(commit);
  }
  return commits;
}

// `git status --porcelain=v1 -z --no-renames`: one NUL-terminated "XY path" per file.
export function parseStatus(text) {
  return text.split("\0").filter(Boolean).map((entry) => {
    const xy = entry.slice(0, 2), path = entry.slice(3);
    const status = xy === "??" ? "A" : xy.includes("U") || xy === "AA" || xy === "DD" ? "U" : xy.includes("D") ? "D" : xy.includes("A") ? "A" : "M";
    // staged: the index differs from HEAD (conflicts aren't staged changes).
    return { path, status, untracked: xy === "??", staged: status !== "U" && xy[0] !== " " && xy[0] !== "?" };
  });
}

// The working tree's changes as the newest row, drawn dashed to HEAD.
export function withUncommitted(commits, changes, head) {
  if (!changes) return commits;
  return [{ hash: UNCOMMITTED, parents: head ? [head] : [], uncommitted: true, dashed: true, refs: [], head: false,
    subject: `Uncommitted changes (${changes})`, author: "", email: "", time: null }, ...commits];
}

// Labels are drawn at these exact widths (monospace text, fixed padding and
// icon), so a press can be matched to the label under it: a virtual list's
// rows can't hold their own handlers.
export const LABEL = { CHAR: 6.6, PAD: 5, ICON: 13, GAP: 6, MAX: 22, FONT: 11 };
const fit = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const partWidth = (part) => Math.ceil(LABEL.PAD * 2 + (part.icon ? LABEL.ICON : 0) + part.text.length * LABEL.CHAR) + 1;

export function labelsOf(commit, remotesShown = true) {
  const labels = [], remotes = remotesShown ? commit.refs.filter((r) => r.kind === "remote") : [], paired = new Set();
  for (const ref of commit.refs) {
    if (ref.kind === "detached") labels.push({ kind: "head", head: true, parts: [{ kind: "head", name: "HEAD", text: "HEAD" }] });
    if (ref.kind !== "branch") continue;
    // A remote branch with the same name rides on its local branch's label, as in Git Graph.
    const parts = [{ kind: "branch", name: ref.name, text: fit(ref.name, LABEL.MAX), icon: true, head: ref.head }];
    for (const remote of remotes) {
      const slash = remote.name.indexOf("/");
      if (remote.name.slice(slash + 1) !== ref.name || paired.has(remote.name)) continue;
      paired.add(remote.name);
      parts.push({ kind: "remote", name: remote.name, text: fit(remote.name.slice(0, slash), 12) });
    }
    labels.push({ kind: "branch", head: ref.head, parts });
  }
  for (const remote of remotes) if (!paired.has(remote.name)) labels.push({ kind: "remote", parts: [{ kind: "remote", name: remote.name, text: fit(remote.name, LABEL.MAX), icon: true }] });
  for (const ref of commit.refs) if (ref.kind === "tag") labels.push({ kind: "tag", parts: [{ kind: "tag", name: ref.name, text: fit(ref.name, LABEL.MAX), icon: true }] });
  // What's checked out comes first.
  labels.sort((a, b) => Number(Boolean(b.head)) - Number(Boolean(a.head)));
  for (const label of labels) {
    for (const part of label.parts) part.width = partWidth(part);
    label.width = label.parts.reduce((n, p) => n + p.width, 2); // + a 1 px border each side
  }
  return labels;
}

// The label part at `x` in a row whose labels start after a `start`-wide graph
// and are cut off at `limit` (the description column's right edge).
export function hitLabel(labels, x, start, limit = Infinity) {
  if (x >= limit) return null;
  let left = start;
  for (const label of labels ?? []) {
    left += LABEL.GAP;
    if (x >= left && x < left + label.width) {
      let at = left + 1;
      for (const part of label.parts) {
        if (x < at + part.width) return { label, part };
        at += part.width;
      }
      return { label, part: label.parts[label.parts.length - 1] };
    }
    left += label.width;
  }
  return null;
}

const shortHash = (hash) => hash.slice(0, 8);
const currentName = (ctx) => ctx.current ?? "HEAD";
const section = (...items) => items.filter(Boolean);
const item = (label, icon, action) => ({ label, icon, action });

// The right-click menu for a commit, a label part or the uncommitted row:
// Git Graph's menus, minus what needs VS Code. Sections are separated.
export function menuFor(target, ctx) {
  if (target.kind === "repo") return repoMenu(target, ctx);
  const cur = currentName(ctx), c = target.commit;
  let sections;
  if (target.kind === "uncommitted") {
    sections = [
      section(item("Commit…", "commit", { type: "commit", staged: Boolean(target.staged) })),
      section(item("Stash uncommitted changes…", "stash", { type: "stash" })),
      section(item("Reset uncommitted changes…", "reset", { type: "resetUncommitted" })),
      // Their diffs are in the Review panel.
      section(item("Open in Review", "review", { type: "openReview" })),
    ];
  } else if (target.kind === "branch") {
    const name = target.name, current = name === ctx.current;
    sections = [
      section(!current && item("Checkout branch", "branch", { type: "checkout", name }),
        item("Rename branch…", "rename", { type: "renameBranch", name }),
        !current && item("Delete branch…", "trash", { type: "deleteBranch", name })),
      section(!current && item(`Merge into ${cur}…`, "merge", { type: "merge", ref: name, what: `branch ${name}` }),
        !current && item(`Rebase ${cur} on this branch…`, "rebase", { type: "rebase", ref: name, what: `branch ${name}` })),
      section(ctx.remotes.length > 0 && item("Push branch…", "push", { type: "push", name })),
      section(item("Copy branch name", "copy", { type: "copy", text: name })),
    ];
  } else if (target.kind === "remote") {
    const name = target.name, slash = name.indexOf("/"), remote = name.slice(0, slash), branch = name.slice(slash + 1);
    const local = ctx.branches.includes(branch);
    sections = [
      section(branch !== ctx.current && (local
        ? item(`Checkout ${branch}`, "branch", { type: "checkout", name: branch })
        : item("Checkout branch…", "branch", { type: "checkoutRemote", name, remote, branch }))),
      section(item(`Merge into ${cur}…`, "merge", { type: "merge", ref: name, what: `remote branch ${name}` })),
      section(item("Delete remote branch…", "trash", { type: "deleteRemoteBranch", name, remote, branch })),
      section(item("Copy branch name", "copy", { type: "copy", text: name })),
    ];
  } else if (target.kind === "tag") {
    const name = target.name;
    sections = [
      section(item("Delete tag…", "trash", { type: "deleteTag", name })),
      section(ctx.remotes.length > 0 && item("Push tag…", "push", { type: "pushTag", name })),
      section(item("Copy tag name", "copy", { type: "copy", text: name })),
    ];
  } else {
    const hash = c.hash, short = shortHash(hash), here = hash === ctx.head, merge = c.parents.length > 1;
    // target.rewrite: what the graph found this commit allows (rewrite.js rewriteOptions), or null.
    const rw = target.rewrite ?? {}, rewrite = (op) => ({ type: "rewrite", op, hash, short, subject: c.subject });
    sections = [
      section(rw.reword && item("Reword…", "rename", rewrite("reword")),
        rw.moveUp && item("Move up", "arrow-up", rewrite("moveUp")),
        rw.moveDown && item("Move down", "arrow-down", rewrite("moveDown")),
        rw.squash && item("Squash into parent…", "squash", rewrite("squash")),
        rw.fixup && item("Fixup into parent…", "squash", rewrite("fixup")),
        rw.drop && item("Drop…", "trash", rewrite("drop"))),
      section(item("Add tag…", "tag", { type: "addTag", hash, short }),
        item("Create branch…", "plus", { type: "createBranch", hash, short })),
      section(!here && item("Checkout…", "commit", { type: "checkoutCommit", hash, short }),
        !here && item("Cherry pick…", "cherry", { type: "cherryPick", hash, short, merge }),
        item("Revert…", "revert", { type: "revert", hash, short, merge })),
      section(!here && item(`Merge into ${cur}…`, "merge", { type: "merge", ref: hash, what: `commit ${short}` }),
        !here && item(`Rebase ${cur} on this commit…`, "rebase", { type: "rebase", ref: hash, what: `commit ${short}` }),
        item(`Reset ${cur} to this commit…`, "reset", { type: "reset", hash, short })),
      section(item("Copy commit hash", "copy", { type: "copy", text: hash }),
        item("Copy commit subject", "copy", { type: "copy", text: c.subject })),
    ];
  }
  const out = [];
  for (const s of sections.filter((s) => s.length)) { if (out.length) out.push({ separator: true }); out.push(...s); }
  return out;
}

// The popup: p 4, then Crew menu items (30px) and separators (1px + 4 above and below).
export const menuHeight = (items) => 8 + items.reduce((n, i) => n + (i.separator ? 9 : 30), 0);

const remoteChoice = (ctx) => ({ id: "remote", label: "Remote", value: ctx.remotes.includes("origin") ? "origin" : ctx.remotes[0],
  options: ctx.remotes.map((r) => ({ value: r, label: r })) });
const mergeNote = (a) => (a.merge ? " It's a merge commit: its changes against its first parent are used." : "");

// The dialog an action asks first, or null when it runs at once.
// A Manygit row's menu. Herdr's own first: an agent's tab (most picked first, as
// its + menu) or a terminal in the repository. Then what the row's ↑/↓ asks for,
// its uncommitted changes, and its links.
function repoMenu(r, ctx) {
  const st = r.status ?? {}, branch = st.branch, remote = ctx.remotes.length > 0;
  const pull = remote && st.upstream && !st.gone && item("Pull…", "fetch", { type: "pull", upstream: st.upstream });
  const push = remote && branch && item(st.upstream ? "Push…" : "Push and set upstream…", "push", { type: "push", name: branch });
  const fetch = remote && item("Fetch", "refresh", { type: "fetch" });
  const sync = st.behind && !st.ahead ? [pull, fetch, push] : st.ahead && !st.behind ? [push, fetch, pull]
    : !st.upstream ? [push, fetch] : [fetch, pull, push];
  return [
    [...r.agents.slice(0, 3).map((a) => ({ ...item(`New ${a.name} tab`, a.icon ?? "plus", { type: "newTab", folder: r.path, name: a.name, argv: a.run }), image: Boolean(a.icon) && !a.tint })),
      item("New terminal tab", "plus", { type: "newTab", folder: r.path })],
    section(...sync),
    st.dirty > 0 ? section(item("Commit…", "commit", { type: "commit", staged: st.staged > 0 }),
      item("Stash uncommitted changes…", "stash", { type: "stash" }),
      item("Reset uncommitted changes…", "reset", { type: "resetUncommitted" })) : [],
    section(r.web && item(`Open on ${r.web.split("/")[2]}`, "cloud", { type: "openUrl", url: r.web }),
      item("Copy path", "copy", { type: "copy", text: r.path }),
      branch && item("Copy branch name", "copy", { type: "copy", text: branch })),
  ].filter((s) => s.length).flatMap((s, i) => (i ? [{ separator: true }, ...s] : s));
}

export function dialogFor(action, ctx) {
  const cur = currentName(ctx), a = action;
  switch (a.type) {
    case "checkoutRemote": return { title: "Checkout remote branch", detail: `Create a local branch that tracks ${a.name}, and check it out.`,
      inputs: [{ id: "name", label: "Local branch name", value: a.branch }], confirm: "Checkout" };
    case "checkoutCommit": return { title: "Checkout commit", detail: `Check out commit ${a.short}? You'll be on a detached HEAD: new commits belong to no branch until you create one.`, confirm: "Checkout" };
    case "createBranch": return { title: "Create branch", detail: `At commit ${a.short}.`,
      inputs: [{ id: "name", label: "Branch name", value: "" }], checks: [{ id: "checkout", label: "Check out the new branch", value: Boolean(a.checkout) }], confirm: "Create" };
    case "addTag": return { title: "Add tag", detail: `At commit ${a.short}.`,
      inputs: [{ id: "name", label: "Tag name", value: "" }, { id: "message", label: "Message (makes an annotated tag)", value: "", optional: true }], confirm: "Add tag" };
    case "renameBranch": return { title: "Rename branch", detail: `Rename ${a.name}.`, inputs: [{ id: "name", label: "New name", value: a.name }], confirm: "Rename" };
    case "deleteBranch": return { title: "Delete branch", detail: `Delete the local branch ${a.name}?`,
      checks: [{ id: "force", label: "Force delete, even if it isn't merged", value: false }], confirm: "Delete", danger: true };
    case "deleteRemoteBranch": return { title: "Delete remote branch", detail: `Delete ${a.branch} on ${a.remote}? This changes the remote for everyone who uses it.`, confirm: "Delete", danger: true };
    case "deleteTag": return { title: "Delete tag", detail: `Delete the local tag ${a.name}?`, confirm: "Delete", danger: true };
    case "merge": return { title: "Merge", detail: `Merge ${a.what} into ${cur}?`,
      checks: [{ id: "noff", label: "Create a merge commit even if it could fast-forward", value: false }], confirm: "Merge" };
    case "rebase": return { title: "Rebase", detail: `Rebase ${cur} on ${a.what}?`, confirm: "Rebase" };
    case "cherryPick": return { title: "Cherry pick", detail: `Apply commit ${a.short} on top of ${cur}?${mergeNote(a)}`, confirm: "Cherry pick" };
    case "revert": return { title: "Revert", detail: `Add a commit to ${cur} that undoes ${a.short}?${mergeNote(a)}`, confirm: "Revert" };
    case "reset": return { title: "Reset", detail: `Move ${cur} to commit ${a.short}.`, confirm: "Reset",
      choice: { id: "mode", label: "Mode", value: "mixed", options: [
        { value: "soft", label: "Soft", detail: "Keep every change, staged" },
        { value: "mixed", label: "Mixed", detail: "Keep every change, unstaged" },
        { value: "hard", label: "Hard", detail: "Discard every change", danger: true }] } };
    case "push": return { title: "Push branch", detail: `Push ${a.name}.`, choice: remoteChoice(ctx),
      checks: [{ id: "upstream", label: "Set as upstream", value: true }], confirm: "Push" };
    case "pushTag": return { title: "Push tag", detail: `Push the tag ${a.name}.`, choice: remoteChoice(ctx), confirm: "Push" };
    case "commit": return { title: "Commit", detail: ctx.current ? `Commit to ${ctx.current}.` : "You're on a detached HEAD: the commit belongs to no branch until you create one.",
      inputs: [{ id: "message", label: "Message", value: "", text: true }],
      // With changes already staged, commit just those unless the person ticks this.
      checks: [{ id: "all", label: "Stage every change first (untracked too)", value: !a.staged }], confirm: "Commit" };
    case "pullRebase": case "pullMerge": return { title: `Your branch and ${a.upstream} have diverged`,
      detail: `${cur} has commits ${a.upstream} lacks and the reverse. Pull them in by rebasing your commits on top, or with a merge commit${a.force ? `, or overwrite ${a.upstream} with yours` : ""}.`,
      // a.force: the upstream to force push to instead, after rewriting commits that were pushed.
      buttons: [{ label: "Pull with rebase", action: { ...a, type: "pullRebase" }, danger: true }, { label: "Pull with merge", action: { ...a, type: "pullMerge" }, danger: true },
        ...(a.force ? [{ label: "Force push", action: { type: "forcePush", remote: a.force.remote, branch: a.force.branch }, danger: true }] : []), { label: "Cancel" }] };
    case "publish": return ctx.remotes?.length > 1 ? { title: "Publish branch", detail: `Publish ${cur} and set its upstream.`, choice: remoteChoice(ctx), confirm: "Publish" } : null;
    case "abortOperation": return { title: `Abort ${a.op}`, detail: `Abort the ${a.op} and return ${cur} to how it was before it started? Conflict resolutions so far are lost.`, confirm: "Abort", danger: true };
    case "skipOperation": return { title: "Skip this commit", detail: `Skip the commit the ${a.op} stopped at? Its changes are left out, and the ${a.op} goes on with the next one.`, confirm: "Skip", danger: true };
    case "pull": return { title: "Pull", detail: `Fast-forward ${cur} to ${a.upstream}? A pull that can't fast-forward changes nothing.`, confirm: "Pull" };
    case "stash": return { title: "Stash uncommitted changes", inputs: [{ id: "message", label: "Message", value: "", optional: true }],
      checks: [{ id: "untracked", label: "Include untracked files", value: true }], confirm: "Stash" };
    case "discard": {
      // Tracked and untracked files each get their own counted list, so a file
      // that will be deleted is never hidden in the other list's "and N more".
      const tracked = a.tracked ?? [], untracked = a.untracked ?? [], both = tracked.length > 0 && untracked.length > 0;
      const list = (files) => {
        const cap = both ? 3 : 5;
        return files.slice(0, cap).join("\n") + (files.length > cap ? `\nand ${files.length - cap} more` : "");
      };
      const parts = [
        ...(tracked.length ? [`Discard changes to ${plural(tracked.length, "file")}:\n${list(tracked)}`] : []),
        ...(untracked.length ? [`Delete ${plural(untracked.length, "untracked file")}:\n${list(untracked)}`] : []),
      ];
      return { title: both ? "Discard changes and delete files" : tracked.length ? "Discard changes" : "Delete untracked files",
        confirm: both ? "Discard and delete" : tracked.length ? "Discard" : "Delete", danger: true,
        detail: `${parts.join("\n")}\nThis can't be undone.` };
    }
    case "rewrite": {
      const what = `${a.short}${a.subject ? ` "${a.subject}"` : ""}`;
      const pushedNote = a.pushed ? "\nIt's already pushed: afterwards, push again with Force push." : "";
      switch (a.op) {
        case "reword": return { title: "Reword commit", detail: `A new message for ${a.short}.${pushedNote}`, confirm: "Reword",
          inputs: [{ id: "message", label: "Message", value: a.message ?? a.subject ?? "", text: true, multiline: true }] };
        case "squash": return { title: "Squash into parent", detail: `Combine ${what} with the commit before it? Both messages are kept.${pushedNote}`, confirm: "Squash" };
        case "fixup": return { title: "Fixup into parent", detail: `Fold ${what} into the commit before it, keeping only that commit's message?${pushedNote}`, confirm: "Fixup" };
        case "drop": return { title: "Drop commit", detail: `Remove ${what} from ${cur}? Its changes leave the branch (git's reflog keeps it for a while).${pushedNote}`, confirm: "Drop", danger: true };
        // Moving is quick and undoable with Abort when it conflicts: it only asks when it's pushed.
        default: return a.pushed ? { title: a.op === "moveUp" ? "Move commit up" : "Move commit down",
          detail: `Move ${what} ${a.op === "moveUp" ? "above the commit after it" : "below the commit before it"}?${pushedNote}`, confirm: "Move" } : null;
      }
    }
    case "removeWorktree": {
      const lines = [`Delete the worktree at ${a.path}?`];
      if (a.space) lines.push(`This closes the space ${a.space.name} and its ${plural(a.space.terminals, "terminal")}.`);
      if (a.dirty) lines.push(`It has ${plural(a.dirty, "uncommitted change")}: they will be lost.`);
      if (a.locked) lines.push("It's locked: git won't delete it until it's unlocked.");
      const checks = a.branch ? [{ id: "branch", value: Boolean(a.merged),
        label: a.merged ? `Also delete the branch ${a.branch}` : `Also delete the branch ${a.branch} (${plural(a.unmerged, "commit")} not merged: lost)` }] : [];
      return { title: "Delete worktree", detail: lines.join("\n"), checks, confirm: "Delete", danger: true };
    }
    case "forcePush": return { title: "Force push", confirm: "Force push", danger: true,
      detail: `Overwrite ${a.remote}/${a.branch} with ${cur}? Commits that are only on ${a.remote}/${a.branch} are lost.\nGit refuses if someone pushed there since you last pulled (--force-with-lease, --force-if-includes).` };
    case "amend": return { title: "Amend last commit", confirm: "Amend",
      detail: a.pushed ? "This commit is already pushed: after amending, push it again with Force push." : `Replace the last commit on ${cur} with one that also holds what's staged.`,
      inputs: [{ id: "message", label: "Message", value: a.message ?? "", text: true, multiline: true }],
      checks: [{ id: "all", label: "Stage every change first (untracked too)", value: false }] };
    case "stashStaged": return { title: "Stash staged changes", detail: "Only what's staged goes into the stash; unstaged changes stay.",
      inputs: [{ id: "message", label: "Message", value: "", optional: true }], confirm: "Stash" };
    case "stashDrop": return { title: "Drop stash?", confirm: "Drop", danger: true, detail: `Drop ${a.ref}${a.message ? `: ${a.message}` : ""}?\nThis can't be undone.` };
    case "markResolved": return { title: "Mark as resolved?", confirm: "Mark resolved", danger: true,
      detail: `Stage ${a.path} and mark its conflict resolved?${a.markers === false ? "" : a.markers
        ? "\nIt still contains conflict markers (<<<<<<< or >>>>>>>): they would be committed."
        : "\nCheck that it has no conflict markers (<<<<<<< or >>>>>>>) left."}` };
    case "resetUncommitted": return { title: "Reset uncommitted changes", detail: "Reset the working tree to HEAD.", confirm: "Reset",
      choice: { id: "mode", label: "Mode", value: "mixed", options: [
        { value: "mixed", label: "Mixed", detail: "Unstage everything, keep the changes" },
        { value: "hard", label: "Hard", detail: "Discard every change to tracked files", danger: true }] } };
    default: return null;
  }
}

// A conflicted file's text still holding git's conflict markers at a line start.
export const hasConflictMarkers = (text) => /^(<<<<<<<|>>>>>>>)( |$)/m.test(String(text));

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Crew's dialog: a 42px header, a body (p 16, gap 12) of detail / fields / choice / checks, room
// for git's error, then the actions (28px buttons, pb 16).
export function dialogHeight(spec) {
  // Each detail line wraps on its own at about 52 characters; an empty one still takes a row.
  const rows = spec.detail ? spec.detail.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 52)), 0) : 0;
  const parts = [spec.detail ? rows * 19 : null, ...(spec.inputs ?? []).map((i) => 14 + 8 + (i.multiline ? 104 : 32)), ...(spec.checks ?? []).map(() => 20),
    spec.choice ? 14 + 8 + spec.choice.options.length * 42 - 4 : null].filter((h) => h !== null);
  const body = 32 + parts.reduce((n, h) => n + h, 0) + 12 * Math.max(0, parts.length - 1);
  return Math.ceil(42 + body + 40 + 44);
}

const values = (spec) => {
  const v = {};
  for (const i of spec?.inputs ?? []) v[i.id] = i.value ?? "";
  for (const c of spec?.checks ?? []) v[c.id] = c.value;
  if (spec?.choice) v[spec.choice.id] = spec.choice.value;
  return v;
};
export const initialValues = (action, ctx) => values(dialogFor(action, ctx));

// What's wrong with the typed values, or null. A name never reaches git as an option.
export function validate(action, v, ctx) {
  const spec = dialogFor(action, ctx);
  for (const input of spec?.inputs ?? []) {
    const text = String(v[input.id] ?? "").trim();
    if (input.optional) continue;
    if (!text) return `${input.label} is empty.`;
    if (input.text) continue; // free text, passed as one argument after its option
    if (text.startsWith("-") || /\s/.test(text)) return `${input.label} can't start with "-" or contain spaces.`;
  }
  if (spec?.choice && !spec.choice.options.some((o) => o.value === v[spec.choice.id])) return `Pick a ${spec.choice.label.toLowerCase()}.`;
  return null;
}

const LIT = ["--literal-pathspecs"];
// What can be stopped on a conflict (scm.js STOPPED and the rebase directories), and how it's named.
export const OPERATIONS = ["rebase", "merge", "cherry-pick", "revert"];
const OPERATION_NAMES = { rebase: "Rebase", merge: "Merge", "cherry-pick": "Cherry-pick", revert: "Revert" };
const REWRITE_NAMES = { reword: "Reworded", drop: "Dropped", squash: "Squashed", fixup: "Fixed up", moveUp: "Moved", moveDown: "Moved" };
// The git commands an action runs, in order.
export function commandsFor(a, v = {}, ctx = {}) {
  // Validate again at the execution boundary, including actions without dialogs.
  const hashes = ["checkoutCommit", "createBranch", "addTag", "cherryPick", "revert", "reset"];
  const names = ["checkout", "checkoutRemote", "renameBranch", "deleteBranch", "deleteRemoteBranch", "deleteTag", "push", "pushTag"];
  if (hashes.includes(a.type) && !objectId(a.hash)) throw new Error("Invalid commit identity");
  if (names.includes(a.type) && !refName(a.name)) throw new Error("Invalid ref name");
  if (["merge", "rebase"].includes(a.type) && !refName(a.ref)) throw new Error("Invalid ref name");
  if (a.type === "deleteRemoteBranch" && (!refName(a.remote) || !refName(a.branch))) throw new Error("Invalid remote branch");
  if (["checkoutRemote", "createBranch", "addTag", "renameBranch"].includes(a.type) && !refName(String(v.name ?? "").trim())) throw new Error("Invalid ref name");
  if (["push", "pushTag"].includes(a.type) && (!refName(v.remote) || !ctx.remotes?.includes(v.remote))) throw new Error("Invalid remote");
  if (a.type === "publish" && (!refName(ctx.current) || (v.remote !== undefined && !ctx.remotes?.includes(v.remote)) || !ctx.remotes?.length)) throw new Error(ctx.current ? "Invalid remote" : "Not on a branch");
  if (["abortOperation", "continueOperation"].includes(a.type) && !OPERATIONS.includes(a.op)) throw new Error("Invalid operation");
  // A merge stops once, so there's nothing to skip to.
  if (a.type === "skipOperation" && !["rebase", "cherry-pick", "revert"].includes(a.op)) throw new Error("Invalid operation");
  if (a.type === "reset" && !["soft", "mixed", "hard"].includes(v.mode)) throw new Error("Invalid reset mode");
  if (a.type === "resetUncommitted" && !["mixed", "hard"].includes(v.mode)) throw new Error("Invalid reset mode");
  // The hash is the stash the menu showed; executeAction checks the ref still names it.
  if (["stashApply", "stashPop", "stashDrop"].includes(a.type) && (!/^stash@\{\d+\}$/.test(a.ref) || !objectId(a.hash))) throw new Error("Invalid stash");
  const fileLists = { stage: [a.paths], unstage: [a.paths], discard: [a.tracked ?? [], a.untracked ?? []], markResolved: [[a.path]] };
  if (fileLists[a.type]) {
    const lists = fileLists[a.type];
    const paths = lists.flat();
    if (!lists.every(Array.isArray) || !paths.length || paths.some((p) => typeof p !== "string" || !p || p.includes("\0"))) throw new Error("Invalid file paths");
  }
  if ((a.type === "commit" || a.type === "amend") && !String(v.message ?? "").trim()) throw new Error("Empty commit message");
  if (a.type === "rewrite" && (!REWRITE_NAMES[a.op] || !objectId(a.hash))) throw new Error("Invalid rewrite");
  // A linked worktree, by the absolute path git listed; never the main checkout.
  if (a.type === "removeWorktree") {
    const absolute = (p) => typeof p === "string" && /^([A-Za-z]:)?[\\/]/.test(p) && !p.includes("\0");
    if (!absolute(a.path) || !absolute(a.main) || (a.head != null && !objectId(a.head))) throw new Error("Invalid worktree");
    if (a.path === a.main) throw new Error("The main checkout can't be deleted");
    if (a.branch && !refName(a.branch)) throw new Error("Invalid ref name");
  }
  // Push and force push go to the branch's upstream only, named as the panel read it.
  if (["forcePush", "pushUpstream"].includes(a.type) && (!refName(a.remote) || !ctx.remotes?.includes(a.remote))) throw new Error("Invalid remote");
  if (["forcePush", "pushUpstream"].includes(a.type) && !refName(a.branch)) throw new Error("Invalid ref name");
  const name = String(v.name ?? "").trim(), message = String(v.message ?? "").trim();
  switch (a.type) {
    case "checkout": return [["checkout", a.name]];
    case "checkoutRemote": return [["checkout", "-b", name, "--track", a.name]];
    case "checkoutCommit": return [["checkout", "--detach", a.hash]];
    case "createBranch": return [v.checkout ? ["checkout", "-b", name, a.hash] : ["branch", name, a.hash]];
    case "addTag": return [message ? ["tag", "-a", name, "-m", message, a.hash] : ["tag", name, a.hash]];
    case "renameBranch": return [["branch", "-m", a.name, name]];
    case "deleteBranch": return [["branch", v.force ? "-D" : "-d", a.name]];
    case "deleteRemoteBranch": return [["push", a.remote, "--delete", a.branch]];
    case "deleteTag": return [["tag", "-d", a.name]];
    case "merge": return [["merge", "--no-edit", ...(v.noff ? ["--no-ff"] : []), a.ref]];
    case "rebase": return [["rebase", a.ref]];
    case "cherryPick": return [["cherry-pick", ...(a.merge ? ["-m", "1"] : []), a.hash]];
    case "revert": return [["revert", "--no-edit", ...(a.merge ? ["-m", "1"] : []), a.hash]];
    case "reset": return [["reset", `--${v.mode}`, a.hash]];
    case "push": return [["push", ...(v.upstream ? ["--set-upstream"] : []), v.remote, a.name]];
    case "pushTag": return [["push", v.remote, `refs/tags/${a.name}`]];
    // The message is -m's own argument, so one starting with "-" stays a message.
    case "commit": return [...(v.all ? [["add", "--all"]] : []), ["commit", "-m", message]];
    // Fast-forward only, as manygit pulls: never a merge or a rebase.
    case "pull": return [["pull", "--ff-only", "--quiet"]];
    // Sync never guesses a branch: it pulls and pushes the configured upstream only.
    case "sync": return [["pull", "--ff-only", "--quiet"], ["push"]];
    case "publish": return [["push", "-u", v.remote ?? (ctx.remotes.includes("origin") ? "origin" : ctx.remotes[0]), ctx.current]];
    // Pull only: pushing is the Push button's.
    case "pullRebase": return [["pull", "--rebase"]];
    case "pullMerge": return [["pull", "--no-rebase", "--no-edit"]];
    // The Push button: the current branch to its upstream, as the panel read it.
    case "pushUpstream": return [["push", a.remote, `HEAD:refs/heads/${a.branch}`]];
    case "abortOperation": return [[a.op, "--abort"]];
    // Continuing must never open an editor nobody can see (the message git prepared stays). GIT_EDITOR
    // in the environment, not core.editor: an editor the person exported would win over the config.
    case "continueOperation": return a.op === "merge" ? [["commit", "--no-edit"]] : [{ env: { GIT_EDITOR: "true" }, args: [a.op, "--continue"] }];
    // Read from the repository when it runs (execute.js, rewrite.js).
    case "rewrite": return [];
    case "skipOperation": return [[a.op, "--skip"]];
    case "stash": return [["stash", "push", ...(v.untracked ? ["--include-untracked"] : []), ...(message ? ["-m", message] : [])]];
    // The lease is the remote-tracking branch; --force-if-includes also refuses when a fetch
    // brought commits there that were never pulled in (so a background fetch can't defeat the lease).
    case "forcePush": return [["push", "--force-with-lease", "--force-if-includes", a.remote, `HEAD:refs/heads/${a.branch}`]];
    case "amend": return [...(v.all ? [["add", "--all"]] : []), ["commit", "--amend", "-m", message]];
    case "stashStaged": return [["stash", "push", "--staged", ...(message ? ["-m", message] : [])]];
    // Run in the main checkout (execute.js). --force only for the uncommitted changes the dialog
    // warned about; a locked worktree stays refused. -D only for a branch it said isn't merged.
    case "removeWorktree": return [["worktree", "remove", ...(a.dirty ? ["--force"] : []), a.path],
      ...(v.branch && a.branch ? [["branch", a.merged ? "-d" : "-D", a.branch]] : [])];
    case "pruneWorktrees": return [["worktree", "prune"]];
    case "stashApply": return [["stash", "apply", a.ref]];
    case "stashPop": return [["stash", "pop", a.ref]];
    case "stashDrop": return [["stash", "drop", a.ref]];
    case "resetUncommitted": return [["reset", `--${v.mode}`, "HEAD"]];
    case "fetch": return [["fetch", "--all"]];
    // Paths always follow "--" so a name like "-x" is a file, never an option.
    // --literal-pathspecs: a file named "[x].txt" must not glob onto "x.txt".
    case "stage": return [[...LIT, "add", "--", ...a.paths]];
    case "markResolved": return [[...LIT, "add", "--", a.path]];
    case "unstage": return [ctx.head ? [...LIT, "restore", "--staged", "--", ...a.paths] : [...LIT, "rm", "--cached", "-q", "--", ...a.paths]];
    // Discard drops unstaged worktree changes only; anything staged stays.
    case "discard": return [
      ...(a.tracked?.length ? [[...LIT, "restore", "--worktree", "--", ...a.tracked]] : []),
      ...(a.untracked?.length ? [[...LIT, "clean", "-f", "--", ...a.untracked]] : []),
    ];
    default: throw new Error("Unknown Git action");
  }
}

export function doneText(a, v = {}) {
  const name = String(v.name ?? "").trim();
  switch (a.type) {
    case "checkout": return `Checked out ${a.name}`;
    case "checkoutRemote": return `Checked out ${name}, tracking ${a.name}`;
    case "checkoutCommit": return `Checked out ${a.short}`;
    case "createBranch": return `Created branch ${name}`;
    case "addTag": return `Tagged ${a.short} as ${name}`;
    case "renameBranch": return `Renamed ${a.name} to ${name}`;
    case "deleteBranch": return `Deleted branch ${a.name}`;
    case "deleteRemoteBranch": return `Deleted ${a.name}`;
    case "deleteTag": return `Deleted tag ${a.name}`;
    case "merge": return `Merged ${a.what}`;
    case "rebase": return `Rebased on ${a.what}`;
    case "cherryPick": return `Cherry-picked ${a.short}`;
    case "revert": return `Reverted ${a.short}`;
    case "reset": return `Reset to ${a.short} (${v.mode})`;
    case "push": return `Pushed ${a.name} to ${v.remote}`;
    case "pushTag": return `Pushed tag ${a.name} to ${v.remote}`;
    case "commit": return "Committed";
    case "sync": return "Synced";
    case "publish": return `Published ${a.name ?? "branch"}`;
    case "pullRebase": return "Pulled with rebase";
    case "pullMerge": return "Pulled with merge";
    case "pushUpstream": return `Pushed to ${a.remote}/${a.branch}`;
    case "abortOperation": return `${OPERATION_NAMES[a.op] ?? "Operation"} aborted`;
    case "continueOperation": return a.op === "merge" ? "Merge committed" : `${OPERATION_NAMES[a.op] ?? "Operation"} continued`;
    case "skipOperation": return "Skipped the commit";
    case "pull": return `Pulled ${a.upstream}`;
    case "stash": return "Stashed uncommitted changes";
    case "forcePush": return `Force-pushed to ${a.remote}/${a.branch}`;
    case "removeWorktree": return `Deleted worktree ${a.name}${v.branch && a.branch ? " and its branch" : ""}`;
    case "pruneWorktrees": return "Cleaned up missing worktrees";
    case "rewrite": return `${REWRITE_NAMES[a.op] ?? "Rewrote"} ${a.short}${{ squash: " into its parent", fixup: " into its parent", moveUp: " up", moveDown: " down" }[a.op] ?? ""}`;
    case "amend": return "Amended the last commit";
    case "stashStaged": return "Stashed the staged changes";
    case "stashApply": return `Applied ${a.ref}`;
    case "stashPop": return `Popped ${a.ref}`;
    case "stashDrop": return `Dropped ${a.ref}`;
    case "resetUncommitted": return `Reset uncommitted changes (${v.mode})`;
    case "fetch": return "Fetched";
    case "stage": return `Staged ${a.paths.length} files`;
    case "markResolved": return `Marked ${a.path} as resolved`;
    case "unstage": return `Unstaged ${a.paths.length} files`;
    case "discard": return `Discarded ${(a.tracked?.length ?? 0) + (a.untracked?.length ?? 0)} files`;
    default: return "Done";
  }
}

// Git's own words, without its hints.
export function gitError(result) {
  const lines = (result.stderr || result.stdout || "").split("\n").map((l) => l.trimEnd()).filter((l) => l && !l.startsWith("hint:"));
  return lines.slice(-6).join("\n") || `git exited with ${result.code}`;
}

// The files a commit changed against its first parent, joined from
// --name-status and --numstat (renames off, so the paths match).
export function fileArgs(commit) {
  checkCommit(commit);
  const range = commit.parents.length ? [commit.parents[0], commit.hash] : null;
  const base = range ? ["diff", "--no-renames", "--no-ext-diff", ...range] : ["diff-tree", "--root", "--no-commit-id", "-r", "--no-renames", commit.hash];
  return { status: [...base, "--name-status"], numstat: [...base, "--numstat"] };
}

export function joinFiles(statusText, numstatText) {
  const stats = new Map();
  for (const line of numstatText.split("\n").filter(Boolean)) {
    const [a, d, ...path] = line.split("\t");
    stats.set(path.join("\t"), { add: Number(a) || 0, del: Number(d) || 0, binary: a === "-" });
  }
  return statusText.split("\n").filter(Boolean).map((line) => {
    const [s, ...path] = line.split("\t"), p = path.join("\t");
    return { path: p, status: s[0], ...(stats.get(p) ?? { add: 0, del: 0 }) };
  });
}

export function diffArgs(commit, path) {
  if (!commit.uncommitted) checkCommit(commit);
  const opts = ["--no-color", "--no-ext-diff", "--no-textconv"];
  if (commit.uncommitted) return ["diff", ...opts, "HEAD", "--", path];
  if (!commit.parents.length) return ["show", ...opts, "--format=", commit.hash, "--", path];
  return ["diff", ...opts, commit.parents[0], commit.hash, "--", path];
}

// Numbers each diff line once, so a frame only draws the rows on screen.
export function diffRows(text) {
  const all = text.replace(/\n$/, "").split("\n"), first = all.findIndex((l) => l.startsWith("@@"));
  if (first < 0) return null;
  let old = 0, next = 0;
  return all.slice(first, first + 3000).map((raw) => {
    const line = raw.length > 2000 ? raw.slice(0, 2000) + "…" : raw;
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (m) { old = +m[1]; next = +m[2]; return { kind: "@", text: line }; }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: line.slice(1) || " " };
    if (kind === "+") return { kind, number: next++, text: line.slice(1) || " " };
    if (kind === " ") { old++; return { kind, number: next++, text: line.slice(1) || " " }; }
    return { kind: "", text: line };
  });
}
