// The status bar split in two, so the layout can put other blocks between its parts: the left part
// (machine, branch, agents) and the palette hint, each drawn by its own copy (props.part).
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register(new URL("./loader.mjs", import.meta.url));
const { default: StatusBar } = await import("../main.js");

const THEME = { chrome: "#101114", border: "#ffffff18", muted: "#98999b", dim: "#696a6d", blocked: "#f7768e" };

function render(props) {
  const node = (init = {}) => {
    const data = { children: [], calls: {}, ...init };
    const proxy = new Proxy(data, { get(_t, key) {
      if (key === "__data") return data;
      return (...args) => {
        if (key === "id") data.id = args[0];
        else if (key === "child") data.children.push(args[0]);
        else if (key === "when") { if (args[0]) args[1](proxy); }
        else data.calls[key] = args;
        return proxy;
      };
    } });
    return proxy;
  };
  globalThis.__herdr = {
    div: () => node(), h_flex: () => node(), svg: (src) => node({ src }),
    spaces: () => [{ active: true, machine: null, branch: "main" }],
    agents: () => [{ status: "idle" }, { status: "working" }, { status: "idle" }],
    theme: () => THEME, run: () => {}, window: () => ({ platform: "linux" }),
    keys: () => [{ section: "global", action: "app.palette", keys: "ctrl-shift-p" }],
    props: () => props,
  };
  return new StatusBar().render().__data;
}

const walk = (n, out = []) => { out.push(n); for (const c of n.children) if (c?.__data) walk(c.__data, out); return out; };
const text = (n) => walk(n).flatMap((m) => m.children.filter((c) => typeof c === "string")).join(" | ");

test("without a part it is the whole bar, as Herdr ships it", () => {
  assert.equal(text(render({})), "This computer | main | 3 agents | Ctrl+Shift+P  commands");
});

test("the info part is the machine, branch and agents, without the hint", () => {
  assert.equal(text(render({ part: "info" })), "This computer | main | 3 agents");
});

test("the hint part is only the palette hint, against the right edge", () => {
  const root = render({ part: "hint" });
  assert.equal(text(root), "Ctrl+Shift+P  commands");
  assert.ok(root.calls.justify_end, "the hint sits at the right end");
  assert.deepEqual(root.calls.pr, [14], "with the bar's own right padding");
});

test("every part has the bar's own look, so the parts read as one bar", () => {
  for (const part of [undefined, "info", "hint"]) {
    const c = render({ part }).calls;
    assert.deepEqual([c.bg, c.border_t, c.border_color, c.text_size, c.text_color], [[THEME.chrome], [1], [THEME.border], [11.8], [THEME.muted]], String(part));
  }
});

test("the info part can sit against the right end (align: end), next to the hint", () => {
  const root = render({ part: "info", align: "end" });
  assert.equal(text(root), "This computer | main | 3 agents");
  assert.ok(root.calls.justify_end, "against the right end");
  assert.equal(render({ part: "info" }).calls.justify_end, undefined, "left, as before, without align");
});
