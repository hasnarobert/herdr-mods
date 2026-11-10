// What the mod imports from Herdr. Elements record what they were given (the `key` from .id(),
// the `kids` from .child()/.children(), the `events` from .on_*()), so a test can read the tree a
// view draws; the rest answers as an empty Herdr would.
export const nodes = [];
const RECORDS = new Set(["kind", "key", "kids", "events", "tip"]);
function element(kind, content = null) {
  const data = { kind, key: null, kids: content ? [content] : [], events: {}, tip: null };
  nodes.push(data);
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
export class View {}
export const div = () => element("div"), h_flex = () => element("h_flex"), v_flex = () => element("v_flex");
export const svg = (path) => element("svg", `svg:${path}`);
export const image = (path) => element("image", `image:${path}`);
export const InputState = { new: () => ({ value: () => "", set_value() {}, on() {}, focus() {} }) };
export const Input = { new: () => element("input") };
export const spaces = () => [], panes = () => [], focused = () => null, home = () => "/home/me", layout = () => null;
export const props = () => ({}), shared = () => null, setShared = () => {}, knownAgents = () => [], settings = () => ({});
export const theme = () => ({}), notify = () => {}, run = () => {};
export const exec = async () => ({ code: 1, stdout: "", stderr: "not in a test" });
