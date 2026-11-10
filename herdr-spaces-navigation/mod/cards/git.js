// The Git row of an agent card. Pure (no herdr import), so node can test it.
//
// parseGitState reads what helpers/git-state.sh prints: `git status --porcelain=v2 --branch`, then
// marker lines: @top <folder>, @common <git common dir>, @op <rebase|merge|cherry-pick|revert>
// [branch], @remote <origin url>, @default <branch origin/HEAD points at>, @merged.
// gitRow turns that into the row: an icon, the branch (or what stopped), and a tag on the right
// with the state, whose parts can carry their own colour (↑ green, ↓ red).

const OPS = { rebase: "Rebasing", merge: "Merging", "cherry-pick": "Cherry-picking", revert: "Reverting" };

/** A GitHub "owner/name" from a remote URL, or null for any other host. */
export function githubRepo(url) {
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(String(url ?? "").trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** The repository state at a folder, or null when git gave nothing to read. */
export function parseGitState(text) {
  const g = {
    branch: null, detached: false, oid: null, upstream: null, gone: false, ahead: 0, behind: 0,
    files: 0, conflicts: 0, op: null, top: null, common: null, linked: false, repo: null,
    defaultBranch: null, merged: false,
  };
  let seen = false, ab = false;
  for (const line of String(text ?? "").split("\n")) {
    if (line.startsWith("# branch.oid ")) { seen = true; const o = line.slice(13).trim(); g.oid = o === "(initial)" ? null : o; }
    else if (line.startsWith("# branch.head ")) {
      seen = true;
      const h = line.slice(14).trim();
      if (h === "(detached)") g.detached = true; else g.branch = h;
    }
    else if (line.startsWith("# branch.upstream ")) g.upstream = line.slice(18).trim();
    else if (line.startsWith("# branch.ab ")) {
      ab = true;
      const [a, b] = line.slice(12).trim().split(" ");
      g.ahead = Math.abs(parseInt(a, 10)) || 0;
      g.behind = Math.abs(parseInt(b, 10)) || 0;
    }
    else if (/^[12u?] /.test(line)) { g.files++; if (line.startsWith("u ")) g.conflicts++; }
    else if (line.startsWith("@top ")) g.top = line.slice(5).trim();
    else if (line.startsWith("@common ")) g.common = line.slice(8).trim();
    else if (line.startsWith("@op ")) { const [kind, branch] = line.slice(4).trim().split(/\s+/); if (OPS[kind]) g.op = { kind, branch: branch ?? null }; }
    else if (line.startsWith("@remote ")) g.repo = githubRepo(line.slice(8));
    else if (line.startsWith("@default ")) g.defaultBranch = line.slice(9).trim().replace(/^origin\//, "") || null;
    else if (line.trim() === "@merged") g.merged = true;
  }
  if (!seen) return null;
  g.gone = Boolean(g.upstream) && !ab;
  g.linked = Boolean(g.top && g.common) && g.common.replace(/\/+$/, "") !== `${g.top.replace(/\/+$/, "")}/.git`;
  return g;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The Git row for a parsed state; `pr` (the branch's PR, if any) tells a squash-merged branch. */
export function gitRow(g, { pr = null } = {}) {
  const suffix = g.linked ? "· worktree" : null;
  if (g.op) {
    const name = g.op.branch ?? g.branch;
    return {
      kind: "git", icon: "warn", iconTone: "red", lead: name ? `${OPS[g.op.kind]} ${name}` : OPS[g.op.kind], suffix,
      tag: g.conflicts ? { tone: "red", parts: [{ text: "Conflicts" }] } : { tone: "yellow", parts: [{ text: "Paused" }] },
    };
  }
  const lead = g.detached ? `detached at ${String(g.oid ?? "").slice(0, 7)}` : g.branch;
  const icon = g.detached ? "commit" : "branch";
  const prMerged = pr?.state === "MERGED" && Boolean(pr.headRefOid) && pr.headRefOid === g.oid;
  if (!g.files && (g.merged || prMerged)) return { kind: "git", icon, iconTone: "muted", lead, suffix, tag: { tone: "purple", parts: [{ text: "merged" }] } };
  // Groups of parts, joined by " · ": where the branch stands against its remote, then the files.
  const groups = [];
  if (!g.detached) {
    if (!g.upstream) groups.push([{ text: "not pushed" }]);
    else if (g.gone) groups.push([{ text: "remote gone" }]);
    else {
      const arrows = [];
      if (g.ahead) arrows.push({ text: `↑${g.ahead}`, tone: "green" });
      if (g.behind) arrows.push(...(arrows.length ? [{ text: " " }] : []), { text: `↓${g.behind}`, tone: "red" });
      if (arrows.length) groups.push(arrows);
    }
  }
  if (g.files) groups.push([{ text: plural(g.files, "file") }]);
  const parts = groups.length ? groups.flatMap((grp, i) => (i ? [{ text: " · " }, ...grp] : grp)) : [{ text: "clean" }];
  return { kind: "git", icon, iconTone: "muted", lead, suffix, tag: { tone: "muted", parts } };
}
