// The Linear row of an agent card. Pure (no herdr import), so node can test it.
//
// Questions go through the `linear` CLI (`linear api`), as the Linear panel's do: it keeps its own
// login. The key rule is PR Flow's (mods/pr-flow/local.js linearKey), kept in step by hand: only
// the workspace's team keys count, so UTF-8, SHA-256 or CVE-2024 never do.

export const TEAMS_QUERY = "query { teams(first: 250) { nodes { key } } organization { urlKey } }";

const KEY = /(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9]{0,9})-(\d+)(?![0-9])/g;

/** The first workspace issue key in these texts (branch, tab name, PR title…), upper-cased. */
export function issueKey(texts, teamKeys) {
  const teams = new Set((teamKeys ?? []).map((k) => String(k).toUpperCase()));
  if (!teams.size) return null;
  for (const text of texts) {
    for (const m of String(text ?? "").matchAll(KEY)) {
      const team = m[1].toUpperCase();
      if (teams.has(team)) return `${team}-${m[2]}`;
    }
  }
  return null;
}

/** One query for these issue keys, as aliases i0, i1… */
export function issuesQuery(keys) {
  return `query {${keys.map((k, i) => ` i${i}: issue(id: ${JSON.stringify(k)}) { identifier title url state { name type } }`).join("")} }`;
}

/** key -> issue, or null where Linear has none (a missing issue is an error for its alias only). */
export function parseIssues(json, keys) {
  const data = json?.data;
  if (!data) return {};
  return Object.fromEntries(keys.map((k, i) => [k, data[`i${i}`] ?? null]));
}

/** The keys Linear couldn't find. One missing issue fails the whole answer (data: null), with
 *  its alias in the error's path; ask again without these. */
export function failedKeys(json, keys) {
  const out = [];
  for (const e of json?.errors ?? []) {
    const m = /^i(\d+)$/.exec(String(e?.path?.[0] ?? ""));
    if (m && keys[Number(m[1])] !== undefined) out.push(keys[Number(m[1])]);
  }
  return out;
}

const row = (issue, icon, iconTone, tone, strike = false) => ({
  kind: "linear", id: issue.identifier, url: issue.url, prefix: issue.identifier, lead: issue.title, suffix: null,
  icon, iconTone, strike, tag: { tone, parts: [{ text: issue.state?.name ?? "" }] },
});

/** The Linear row, coloured by the kind of state (custom state names show as they are). */
export function linearRow(issue) {
  if (!issue) return null;
  switch (issue.state?.type) {
    case "backlog": return row(issue, "lin-backlog", "muted", "muted");
    case "started": return /review/i.test(issue.state.name ?? "") ? row(issue, "lin-review", "green", "green") : row(issue, "lin-prog", "yellow", "yellow");
    case "completed": return row(issue, "lin-done", "purple", "purple");
    case "canceled": return row(issue, "lin-cancel", "muted", "muted", true);
    default: return row(issue, "lin-todo", "soft", "muted");
  }
}
