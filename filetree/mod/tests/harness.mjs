// Drives the panel (main.js) without Herdr: main.js and ui.js run in a fresh realm whose imports
// are recording stand-ins. Programs (sh, git, du) and file reads are real, on a throwaway folder,
// so listing and git behave as they do in Herdr on this machine.
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import ICONS from "../icons.js";

// Herdr's default dark theme (values read from the app); chrome is the sidebars' darker colour.
export const THEME = {
  background: "#17191d", raised: "#2c2e31", popover: "#25272b", canvas: "#131518", chrome: "#101114", surface: "#1d1f23",
  hover: "#ffffff0e", selected: "#ffffff17", border: "#ffffff18", input: "#ffffff24",
  foreground: "#e6e6e7", muted: "#98999b", dim: "#696a6d", accent: "#7aa2f7",
  ansi1: "#f7768e", ansi2: "#9ece6a", ansi3: "#e0af68", ansi4: "#7aa2f7", ansi5: "#bb9af7", ansi6: "#7dcfff", ansi11: "#e0d068", ansi14: "#7dcfff",
};

function run(program, args, options = {}) {
  return new Promise(resolve => {
    execFile(program, args, { cwd: options.cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 127) : 0, stdout, stderr });
    });
  });
}

export function harness({ root, home, props = {} }) {
  const nodes = [], jobs = [];
  const state = { clipboard: undefined, toasts: [], commands: [], overlays: [], shared: {}, storage: new Map(), timers: [], stopped: false,
    focus: { pane: "p1", tab: "tab1", terminal: "t1" },
    panes: [{ pane: "p1", tab: "tab1", terminal: "t1", cwd: root }],
    agents: [{ address: "t1", tab: "tab1", focused: true, status: "idle" }] };

  // Every builder call is recorded on the element: `calls.<name>` holds the last arguments.
  function node(init = {}) {
    const data = { children: [], events: {}, calls: {}, ...init };
    const proxy = new Proxy(data, { get(_target, key) {
      if (key === "then") return undefined;
      if (key === "__data") return data;
      return (...args) => {
        if (key === "id") data.id = args[0];
        else if (key === "child") data.children.push(args[0]);
        else if (key === "children") data.children.push(...args[0]);
        else if (key === "when") { if (args[0]) args[1](proxy); }
        // A Popover: its content is part of the tree only while it is open.
        else if (key === "open") data.open = args[0];
        else if (key === "trigger") data.children.push(args[0]);
        else if (key === "content") { if (data.open) data.children.push(args[0]); }
        else if (key.startsWith("on_")) data.events[key] = args.at(-1);
        else data.calls[key] = args;
        return proxy;
      };
    }});
    nodes.push(data);
    return proxy;
  }
  function input(options = {}) {
    let value = options.value ?? "", selection = null;
    const events = {};
    const field = {
      value: () => value,
      set_value(v) { value = v; selection = null; },
      set_selected_range(range) { selection = { ...range }; },
      // Like Herdr's: replace() swaps the selection for the text; with no selection it appends.
      replace(text) {
        if (!selection) value += text;
        else { value = value.slice(0, selection.start) + text + value.slice(selection.end); selection = { start: selection.start + text.length, end: selection.start + text.length }; }
        events.change?.({}, cx);
      },
      on(name, fn) { events[name] = fn; },
      focus() { state.focused = field; events.focus?.({}, cx); },
      blur() { if (state.focused === field) state.focused = null; events.blur?.({}, cx); },
      emit(name) { events[name]?.({}, cx); },
    };
    return field;
  }
  const cx = {
    notify() {}, stop_propagation() { state.stopped = true; },
    read_from_clipboard: () => state.clipboard, write_to_clipboard: text => { state.clipboard = text; },
    focus_handle: () => ({ focus() { state.focused?.blur?.(); state.focused = "list"; } }),
    timer: {
      every(ms, fn) { state.timers.push({ ms, fn, every: true }); },
      after(ms, fn) { const timer = { ms, fn, fire: () => fn(cx) }; state.timers.push(timer); return timer; },
    },
    // As in Herdr: a spawned task starts at once, inside whatever called spawn (render included).
    spawn(fn) { jobs.push(Promise.resolve().then(() => fn(cx))); },
  };
  const context = {
    console, ICONS,
    localStorage: { getItem: key => state.storage.get(key) ?? null, setItem: (key, value) => { state.storage.set(key, String(value)); } },
    View: class {}, div: () => node(), h_flex: () => node(), v_flex: () => node(),
    svg: src => node({ src }), image: src => node({ src, image: true }),
    Popover: { new: id => node().id(id) },
    Editor: { new: s => node({ editor: s }) }, EditorState: { new: opts => ({ opts, release() {} }) },
    TextView: { markdown: (id, text) => node({ markdown: text }).id(id) },
    InputState: { new: input }, Input: { new: s => node({ input: s }) },
    Scrollbar: { vertical: id => node({ scrollbar: id }) },
    VirtualListScrollHandle: { new: () => ({ scroll_to_item(i, how) { state.scrolledTo = { i, how }; } }) },
    v_virtual_list: (id, count, size, key, render) => { const list = node().id(id); state.virtual = { id, count, size, key, render }; return list; },
    spaces: () => [{ id: "space1", active: true, machine: null, folder: root }],
    panes: () => state.panes, agents: () => state.agents, focused: () => state.focus,
    exec: (program, args, options) => run(program, args, options),
    readTextFile: async path => { try { return await readFile(path, "utf8"); } catch (e) { if (e.code === "ENOENT") return null; throw e; } },
    watchFolder: async () => { throw new Error("no folder watch in the test harness"); },
    theme: () => THEME, settings: () => ({ dark: true, font_family: "JetBrains Mono" }),
    window: () => ({ platform: "linux" }), layout: () => ({ type: "row", children: [] }),
    home: () => home, appHome: () => `${home}/app-home`,
    props: () => props,
    run: (name, args) => { state.commands.push({ name, args }); },
    notify: toast => { state.toasts.push(toast); },
    openOverlay: overlay => { state.overlays.push(overlay); return `overlay-${state.overlays.length}`; },
    closeOverlay: id => { state.closed = id; },
    shared: key => state.shared[key] ?? null, setShared: (key, value) => { state.shared[key] = value; },
  };
  const strip = text => text.replace(/^import [^;]*;.*\n/gm, "");
  const ui = strip(readFileSync(new URL("../ui.js", import.meta.url), "utf8")).replace(/^export (function|const) /gm, "$1 ");
  const main = strip(readFileSync(new URL("../main.js", import.meta.url), "utf8")).replace("export default class FileTree", "globalThis.FileTree = class FileTree");
  vm.createContext(context);
  vm.runInContext(ui, context);
  vm.runInContext(main, context);
  const mod = new context.FileTree();

  const drain = async () => { while (jobs.length) await Promise.all(jobs.splice(0)); };
  const render = () => { nodes.length = 0; state.tree = mod.render(cx); return state.tree; };
  /** The rows the virtual list would draw now, as elements. */
  const rows = () => state.virtual ? state.virtual.render({ start: 0, end: state.virtual.count }) : [];
  /** Starts the panel and waits until the folder and git are read. */
  const start = async () => { mod.init(props, cx); await drain(); render(); await drain(); render(); };
  const byId = id => nodes.filter(n => n.id === id).at(-1);
  return { mod, cx, state, nodes, drain, render, rows, start, byId };
}

/** Every element reachable from `el` (the proxies' recorded data), depth first. */
export function walk(el, out = []) {
  if (!el || typeof el !== "object") return out;
  const data = el.__data ?? el;
  out.push(data);
  for (const child of data.children ?? []) walk(child, out);
  return out;
}
/** The plain text an element holds, its children's included. */
export const text = el => walk(el).flatMap(n => n.children.filter(c => typeof c === "string" || typeof c === "number")).join(" ");
