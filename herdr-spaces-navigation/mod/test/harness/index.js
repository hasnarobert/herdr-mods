// Drives the Spaces sidebar (main.js) without Herdr. "gpui-kit", "gpui-base" and "herdr" are
// recording stand-ins (stubs.js); the mod's own modules are the real ones. Elements record their
// id, children, calls and handlers, `when` runs its branch and `hover` its styles, so a render walks
// every part a real frame would describe. Timers never fire on their own (no git, gh or linear
// runs): a test fills the cards' caches itself, as the background fetches would.
import { register } from "node:module";

register(new URL("./loader.js", import.meta.url));
const { default: Spaces } = await import("../../main.js");

export const THEME = {
  background: "#1a1b26", chrome: "#12121a", raised: "#ffffff1a", hover: "#ffffff0d", selected: "#ffffff17", popover: "#22232e",
  border: "#ffffff18", foreground: "#e6e7ee", muted: "#a9adbd", dim: "#6b6f80", accent: "#7aa2f7",
  working: "#e0af68", blocked: "#f7768e", done: "#7aa2f7", idle: "#5c5c66", unknown: "#4a4d5e",
  ansi1: "#f7768e", ansi2: "#9ece6a", ansi3: "#e0af68", ansi4: "#7aa2f7", ansi5: "#bb9af7", ansi6: "#449dab",
};

export const LAYOUT = {
  id: "root", children: [
    { id: "sidebar", size: { px: 293 }, children: [{ id: "spaces" }] },
    { id: "panel", children: [{ id: "panel-body", children: [
      { id: "files", content: { mod: "filetree" } }, { id: "git", content: { mod: "git" } },
      { id: "linear", content: { mod: "linear" } }, { id: "ci", content: { mod: "ci-dash" } }, { id: "prs", content: { mod: "pr-flow" } },
    ] }] },
  ],
};

export function harness({ spacesList = [], panesList = [], terminalsList = [], sharedState = {}, layoutTree = LAYOUT } = {}) {
  const nodes = [];
  const state = { overlays: [], runs: [], shared: { ...sharedState }, execs: [], storage: {}, notified: 0 };
  // Key commands for the mod (keys.json's "herdr-spaces-navigation.<command>"), as nextCommand() hands them over.
  const commands = [], waiting = [];
  function node() {
    const data = { children: [], events: {}, calls: {} };
    const proxy = new Proxy(data, { get(_t, key) {
      if (key === "then") return undefined;
      if (key === "__data") return data;
      return (...args) => {
        if (key === "id") data.id = args[0];
        else if (key === "child" || key === "trigger" || key === "content") data.children.push(args[0]);
        else if (key === "children") data.children.push(...args[0]);
        else if (key === "when") { if (args[0]) args[1](proxy); }
        // Mouse events name their button: on_mouse_down("left", fn) is "on_mouse_down:left".
        else if (key.startsWith("on_")) (data.events[args.length > 1 ? `${key}:${args[0]}` : key] ??= []).push(args.at(-1));
        // Hover styles go to their own record (data.hover), so they don't overwrite the resting ones.
        else if (key === "hover") {
          const rec = {};
          const sub = new Proxy({}, { get: (_t, k) => (...a) => { rec[k] = a; return sub; } });
          args[0](sub);
          data.hover = rec;
        }
        else data.calls[key] = args;
        return proxy;
      };
    } });
    nodes.push(data);
    return proxy;
  }
  const cx = {
    notify() { state.notified++; }, stop_propagation() {},
    timer: { every() {}, after(_ms, fn) { fn(cx); } },
    spawn(fn) { Promise.resolve().then(() => fn(cx)).catch((e) => { state.error = e; }); },
    sleep: async () => {},
  };
  globalThis.localStorage = { getItem: (k) => state.storage[k] ?? null, setItem: (k, v) => { state.storage[k] = String(v); } };
  globalThis.__herdr = {
    div: node, h_flex: node, v_flex: node, image: node,
    svg: (src) => { const n = node(); n.__data.src = src; return n; },
    field: (o = {}) => ({ value: () => o.value ?? "", set_value() {}, on() {}, focus() {}, set_selected_range() {} }),
    spaces: () => spacesList, machines: () => [{ name: null, layout: "ready" }], panes: () => panesList, terminals: () => terminalsList,
    run: (command, args) => { state.runs.push({ command, args }); },
    openOverlay: (o) => { state.overlays.push(o); return "overlay-1"; }, closeOverlay() {}, props: () => ({}),
    exec: async (program, args = []) => { state.execs.push({ program, args }); return { code: 1, stdout: "", stderr: "not in tests" }; },
    hc: async () => ({ code: 1, stdout: "", stderr: "" }),
    theme: () => THEME, shared: (k) => state.shared[k] ?? null, setShared: (k, v) => { state.shared[k] = v; },
    watchFolder: (path) => { (state.watched ??= []).push(path); return new Promise(() => {}); }, window: () => ({ active: true }), layout: () => layoutTree,
    pickFolder: async () => null, home: () => "/home/someone", appHome: () => "/home/someone/.config/herdr-app",
    nextCommand: () => (commands.length ? Promise.resolve(commands.shift()) : new Promise((r) => waiting.push(r))), readTextFile: async () => null,
  };
  const mod = new Spaces();
  const drain = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  const render = () => { nodes.length = 0; return mod.render(cx); };
  const start = async () => { mod.init({}, cx); await drain(); render(); };
  const byId = (id) => nodes.filter((n) => n.id === id).at(-1);
  const ids = () => nodes.map((n) => n.id).filter(Boolean);
  const click = (id, event = "on_click", e = {}) => { for (const fn of byId(id)?.events[event] ?? []) fn(e, cx); };
  /** A key bound to `command` in keys.json was pressed: the mod gets it from nextCommand(). */
  const press = async (command) => { const w = waiting.shift(); w ? w(command) : commands.push(command); await drain(); };
  return { mod, cx, state, nodes, drain, render, start, byId, ids, click, press };
}

/** The plain text inside an element and all its children. */
export function textOf(n) {
  if (n == null) return "";
  if (typeof n === "string" || typeof n === "number") return String(n);
  const d = n.__data ?? n;
  return (d.children ?? []).map(textOf).join(" ");
}
