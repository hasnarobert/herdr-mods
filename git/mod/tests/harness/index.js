// Drives the mod (main.js and every part it picks by props.role) without Herdr. "gpui-kit",
// "gpui-base" and "herdr" are recording stand-ins (stubs.js); the mod's own modules are the real
// ones, and git runs for real in the folder a test gives. Folder watching and key commands never
// arrive. Elements record their id, children and handlers, and `when` runs its branch, so a render
// walks every part a real frame would describe.
import { register } from "node:module";
import { spawnSync } from "node:child_process";

register(new URL("./loader.js", import.meta.url));
const { default: GitMod } = await import("../../main.js");

export const THEME = {
  background: "#17191d", raised: "#2c2e31", popover: "#25272b", canvas: "#131518", chrome: "#101114", surface: "#1d1f23",
  hover: "#ffffff0e", selected: "#ffffff17", border: "#ffffff18", input: "#ffffff24", solid: "#e6e6e7", solid_foreground: "#101114",
  foreground: "#e6e6e7", muted: "#98999b", dim: "#696a6d", accent: "#7aa2f7", accent_foreground: "#101114",
  working: "#9ece6a", blocked: "#f7768e", done: "#e0af68", idle: "#696a6d",
  ansi1: "#f7768e", ansi2: "#9ece6a", ansi3: "#e0af68", ansi4: "#7aa2f7", ansi5: "#bb9af7", ansi6: "#7dcfff",
  ansi9: "#f7768e", ansi10: "#9ece6a", ansi11: "#e0af68", ansi12: "#7aa2f7", ansi13: "#bb9af7", ansi14: "#7dcfff",
};

export function harness({ props = {}, env = process.env, spacesList = [], panesList = [], sharedState = {} } = {}) {
  const nodes = [];
  const state = { overlays: [], closed: [], runs: [], toasts: [], shared: { ...sharedState }, execs: [], storage: {} };

  function node() {
    const data = { children: [], events: {}, calls: {} };
    const proxy = new Proxy(data, { get(_t, key) {
      if (key === "then") return undefined;
      if (key === "__data") return data;
      return (...args) => {
        if (key === "id") data.id = args[0];
        else if (key === "child") data.children.push(args[0]);
        else if (key === "children") data.children.push(...args[0]);
        else if (key === "when") { if (args[0]) args[1](proxy); }
        else if (key.startsWith("on_")) data.events[key] = args.at(-1);
        else if (key === "hover") args[0](proxy);
        else data.calls[key] = args;
        return proxy;
      };
    } });
    nodes.push(data);
    return proxy;
  }
  // InputState / TextareaState: a value, its events, and what the mod calls on them.
  function field(options = {}, multiline = false) {
    const handlers = {};
    let value = options.value ?? "";
    return { multiline, placeholder: options.placeholder, value: () => value, set_value: (v) => { value = v; }, replace: (t) => { value += t; },
      on: (e, fn) => { handlers[e] = fn; return true; }, emit: (e, cx) => handlers[e]?.({}, cx), focus() {}, set_selected_range() {}, set_auto_grow() {}, set_rows() {} };
  }
  const cx = {
    notify() {}, stop_propagation() {}, open_url() {}, write_to_clipboard: (t) => { state.clipboard = t; }, read_from_clipboard: () => state.clipboard,
    // focusedPanel: the panel holds the keyboard (a click in it, a popup over it closing).
    focus_handle: () => ({ focus() {}, is_focused: () => Boolean(state.focusedPanel) }),
    timer: { every() {}, after(_ms, fn) { fn(cx); } },
    spawn(fn) { Promise.resolve().then(() => fn(cx)).catch((e) => { state.error = e; }); },
  };
  globalThis.window = { paint_path: () => node() };
  globalThis.localStorage = { getItem: (k) => state.storage[k] ?? null, setItem: (k, v) => { state.storage[k] = String(v); } };
  globalThis.__herdr = {
    div: node, h_flex: node, v_flex: node, svg: (src) => { const n = node(); n.__data.src = src; return n; }, image: node, field,
    v_virtual_list: (id, count, _h, _key, render) => { const n = node().id(id); const rows = render({ start: 0, end: Math.min(count, 60) }, cx); n.__data.children.push(...rows); return n; },
    spaces: () => spacesList, panes: () => panesList, focused: () => ({ space: "s1", tab: "t1", pane: "p1", terminal: "t1", cwd: props.folder }),
    exec: async (program, args = [], options = {}) => {
      state.execs.push({ program, args, cwd: options.cwd });
      const r = spawnSync(program, args, { cwd: options.cwd, env, encoding: "utf8" });
      return { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? String(r.error ?? "") };
    },
    watchFolder: () => new Promise(() => {}), nextCommand: () => new Promise(() => {}),
    readTextFile: async () => null, theme: () => THEME, settings: () => ({ zoom: 1, font_family: "mono" }), props: () => props,
    shared: (k) => state.shared[k] ?? null, setShared: (k, v) => { state.shared[k] = v; },
    openOverlay: (o) => { state.overlays.push(o); return "overlay-1"; }, closeOverlay: (id) => { state.closed.push(id); },
    run: (command, args) => { state.runs.push({ command, args }); }, notify: (t) => { state.toasts.push(t); },
    home: () => "/home/someone", knownAgents: async () => [], updates: () => ({ app: { version: "0.1.13" } }),
  };
  const mod = new GitMod();
  const drain = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
  const render = () => { nodes.length = 0; return mod.render(cx); };
  const start = async () => { mod.init(props, cx); await drain(); render(); await drain(); render(); };
  const byId = (id) => nodes.filter((n) => n.id === id).at(-1);
  const ids = () => nodes.map((n) => n.id).filter(Boolean);
  return { mod, cx, state, nodes, drain, render, start, byId, ids };
}

/** The plain text of every element the last render described. */
export const texts = (nodes) => nodes.flatMap((n) => n.children.filter((c) => typeof c === "string"));
