// The back button inside a run (the user's ask, 2026-11-10): at the top of the panel, where the
// title is, and drawn like the PRs panel's (a borderless chevron and a dim label). Everything
// else stays: the repository, refresh, the tabs, and Open / Investigate / Cancel / Rerun.
import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register(new URL("./loader.mjs", import.meta.url));
const { nodes } = await import("./stubs.mjs");
const { default: CiDash } = await import("../main.js");

const t = new Proxy({}, { get: (_t, key) => `#${String(key)}` });
const text = (n) => (typeof n === "string" ? n : (n?.kids ?? []).map(text).join(" "));
const find = (root, id) => { if (root?.key === id) return root; for (const c of root?.kids ?? []) { const f = typeof c === "object" && find(c, id); if (f) return f; } return null; };
const run = { id: 812, name: "CI", display_title: "Build and test", run_number: 812, status: "completed", conclusion: "failure",
  created_at: "2026-11-10T10:00:00Z", updated_at: "2026-11-10T10:04:00Z", head_branch: "develop", event: "push", actor: { login: "me" } };

function panel(detail) {
  const p = new CiDash();
  Object.assign(p, { props: { panel: true }, tab: "runs", repo: { slug: "acme/orchard" }, gh: {}, runsLoaded: true, runs: [run],
    art: { groups: [], loaded: false }, dsp: { loaded: false, workflows: [] }, detail, confirming: null, investigating: false, note: "" });
  p.shownRuns = () => [run];
  return p;
}
const draw = (p) => { nodes.length = 0; return { header: p.header(t, {}), body: p.detail ? p.detailView(t) : null }; };

test("inside a run, the back button sits at the top, where the title is, without a border", () => {
  const p = panel({ id: 812, run, jobs: [], artifacts: [], error: null });
  const { header, body } = draw(p);
  const back = find(header, "back");
  assert.ok(back, "back is in the header");
  assert.match(text(back), /svg:mods\/ci-dash\/back\.svg/);
  assert.match(text(back), /\bRuns\b/);
  assert.doesNotMatch(text(header), /CI runs/, "the title makes room for it");
  assert.equal(find(body, "back"), null, "no second back button under the tabs");
  // Everything else is still there.
  for (const id of ["refresh", "tab-runs", "tab-dispatch", "tab-artifacts"]) assert.ok(find(header, id), id);
  for (const id of ["web", "rerun"]) assert.ok(find(body, id), id);
  assert.match(text(header), /acme\/orchard/);
  // It goes back to the list.
  back.events.on_click({}, { notify() {} });
  assert.equal(p.detail, null);
});

test("on the list, the title shows and there is no back button", () => {
  const { header } = draw(panel(null));
  assert.match(text(header), /CI runs/);
  assert.equal(find(header, "back"), null);
});
