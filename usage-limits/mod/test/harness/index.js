// Drives main.js without Herdr. "gpui-kit", "gpui-base" and "herdr" are recording stand-ins; the
// mod's own modules are the real ones. No program runs: a test answers each one (`answer`), and
// anything it doesn't answer fails as a missing program would. Files are a map (`files`), agents a
// list (`agents`). Folder watching isn't there (as when Herdr can't watch a folder) unless `watch`:
// then `changed(paths)` tells every watcher those files changed (no paths: the folder itself, as
// Herdr says "refresh everything").
import { register } from "node:module";

register(new URL("./loader.js", import.meta.url));
const { default: UsageLimits } = await import("../../main.js");

// Herdr's default dark theme (values read from the app), as the other panels' tests use it.
export const THEME = {
  background: "#17191d", raised: "#2c2e31", popover: "#25272b", canvas: "#131518", chrome: "#101114", surface: "#1d1f23",
  hover: "#ffffff0e", selected: "#ffffff17", border: "#ffffff18", input: "#ffffff24",
  foreground: "#e6e6e7", muted: "#98999b", dim: "#696a6d", accent: "#7aa2f7", accent_foreground: "#101114",
  working: "#9ece6a", blocked: "#f7768e", done: "#e0af68",
  ansi1: "#f7768e", ansi2: "#9ece6a", ansi3: "#e0af68", ansi4: "#7aa2f7",
};

export const HOME = "/home/someone";

export function harness({ answer = () => null, props = {}, terminal = null, files = {}, agents = [], watch = false } = {}) {
  const nodes = [], jobs = [];
  const state = { execs: [], shared: {}, timers: [], toasts: [], files, agents, watchers: [], focus: { terminal } };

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
        // A hover card's trigger and card are both part of the description; the card is kept apart.
        // A popover's menu is there only while it is open.
        else if (key === "trigger") data.children.push(args[0]);
        else if (key === "content" && data.hoverCard) data.card = args[0];
        else if (key === "content") { if (data.calls.open?.[0]) data.menu = args[0]; }
        else if (key.startsWith("on_")) data.events[key] = args.at(-1);
        else data.calls[key] = args;
        return proxy;
      };
    }});
    nodes.push(data);
    return proxy;
  }

  const cx = {
    notify() {},
    timer: { every(ms, fn) { state.timers.push({ ms, fn }); } },
    spawn(fn) { jobs.push(Promise.resolve().then(() => fn(cx))); },
  };
  globalThis.__herdr = {
    div: () => node(), h_flex: () => node(), v_flex: () => node(),
    svg: (src) => node({ src }), image: (src) => node({ src, image: true }),
    HoverCard: (id) => node({ hoverCard: true }).id(id),
    Popover: (id) => node({ popover: true }).id(id),
    agents: () => state.agents,
    notify: (toast) => { state.toasts.push(toast); return `toast-${state.toasts.length}`; },
    readTextFile: async (path) => state.files[path] ?? null,
    watchFolder: (path) => {
      if (!watch) return Promise.reject(new Error("no folder watch in the test harness"));
      return new Promise((resolve) => state.watchers.push((paths) => resolve(paths ?? [path])));
    },
    exec: async (program, args = [], options = {}) => {
      state.execs.push({ program, args, options });
      return answer(program, args) ?? { code: 127, stdout: "", stderr: `${program}: not answered by the test` };
    },
    focused: () => state.focus,
    theme: () => THEME,
    props: () => props,
    shared: (key) => state.shared[key] ?? null,
    setShared: (key, value) => { state.shared[key] = value; },
    home: () => HOME,
    appHome: () => `${HOME}/.config/herdr-app`,
  };

  const mod = new UsageLimits();
  // Lets every task run as far as it can; a task waiting on a folder watch stays parked.
  const drain = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
  const render = () => { nodes.length = 0; state.tree = mod.render(cx); return state.tree; };
  /** Starts the mod and waits for its first readings. */
  const start = async () => { mod.init(props, cx); await drain(); render(); await drain(); render(); await drain(); render(); };
  const byId = (id) => nodes.filter((n) => n.id === id).at(-1);
  /** The hover card's content, as the last render described it. */
  const card = () => nodes.find((n) => n.hoverCard)?.card?.__data;
  const click = async (id) => { byId(id).events.on_click({}, cx); await drain(); render(); await drain(); render(); };
  /** Opens a popover menu as a press on its face would. */
  const open = async (id) => { byId(id).events.on_open_change(true, cx); await drain(); render(); };
  /** Runs the timers that repeat every `ms`, as time passing would. */
  const elapse = async (ms) => { for (const timer of state.timers.filter((x) => x.ms === ms)) timer.fn(cx); await drain(); render(); await drain(); render(); };
  /** Something changed in a watched folder: these files (absolute paths), or the folder as a whole. */
  const changed = async (paths) => { for (const wake of state.watchers.splice(0)) wake(paths); await drain(); render(); await drain(); render(); };
  /** The person focuses another terminal. */
  const focus = async (terminal) => { state.focus = { terminal }; render(); await drain(); render(); await drain(); render(); };
  return { mod, cx, state, nodes, drain, render, start, byId, card, click, open, elapse, changed, focus };
}

/** Every element reachable from `el` (the proxies' recorded data), depth first. */
export function walk(el, out = []) {
  if (!el || typeof el !== "object") return out;
  const data = el.__data ?? el;
  out.push(data);
  for (const child of data.children ?? []) walk(child, out);
  if (data.card) walk(data.card, out);
  if (data.menu) walk(data.menu, out);
  return out;
}

/** The plain text an element holds, its children's included. */
export const text = (el) => walk(el).flatMap((n) => n.children.filter((c) => typeof c === "string" || typeof c === "number")).join(" ");
