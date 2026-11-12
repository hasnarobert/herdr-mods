// What main.js imports from Herdr. Elements record what they were given (the `key` from .id(),
// the `kids` from .child()/.children(), the `events` from .on_*(), the `tip` from .tooltip()), so
// a test can read the tree a view draws; the rest answers as an empty Herdr would. (The CI
// panel's test/stubs.mjs, with what this mod imports besides.)
const RECORDS = new Set(["kind", "key", "kids", "events", "tip"]);
function element(kind, content = null) {
  const data = { kind, key: null, kids: content ? [content] : [], events: {}, tip: null };
  const proxy = new Proxy(data, { get(target, name) {
    if (RECORDS.has(name)) return target[name];
    if (name === "then") return undefined;
    return (...args) => {
      if (name === "id") data.key = args[0];
      else if (name === "child") data.kids.push(args[0]);
      else if (name === "children") data.kids.push(...args[0]);
      else if (name === "when" && args[0]) args[1](proxy);
      else if (String(name).startsWith("on_")) data.events[name] = args.at(-1);
      else if (name === "tooltip") data.tip = args[0];
      return proxy;
    };
  } });
  return proxy;
}
const stateful = () => new Proxy({}, { get: () => () => undefined });
export class View {}
export const div = () => element("div"), h_flex = () => element("h_flex"), v_flex = () => element("v_flex");
export const svg = (path) => element("svg", `svg:${path}`);
export const image = (path) => element("image", `image:${path}`);
export const Scrollbar = { new: () => element("scrollbar") }, TextView = { markdown: () => element("markdown") };
export const v_virtual_list = () => element("list"), Textarea = { new: () => element("textarea") };
export const TextareaState = { new: stateful }, Popover = { new: () => element("popover") };
export const agents = () => [], panes = () => [], spaces = () => [];
// A test can stand in for the focused terminal, the layout and shared state through globalThis.__herdr.
export const focused = () => globalThis.__herdr?.focused ?? null;
export const layout = () => globalThis.__herdr?.layout ?? null;
export const shared = (key) => globalThis.__herdr?.shared?.[key] ?? null;
export const props = () => ({}), settings = () => ({}), setShared = () => {}, theme = () => ({});
export const nextCommand = () => new Promise(() => {}), notify = () => {}, run = () => {}, window = { active: true };
export const exec = async () => ({ code: 1, stdout: "", stderr: "not in a test" });
export const hc = async () => ({ code: 1, stdout: "", stderr: "not in a test" });
// Herdr gives mods a localStorage (the merge button remembers its way per repo); an empty one.
globalThis.localStorage ??= (() => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; })();
