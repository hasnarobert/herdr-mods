// What main.js and ui.js import from "gpui-kit", "gpui-base" and "herdr": each call goes to the
// harness the running test set up (globalThis.__herdr), so every test gets fresh recorders.
const to = (name) => (...args) => globalThis.__herdr[name](...args);

export class View {}
export const div = to("div"), image = to("image"), svg = to("svg"), h_flex = to("h_flex"), v_flex = to("v_flex");
export const HoverCard = { new: (...args) => globalThis.__herdr.HoverCard(...args) };
export const Popover = { new: (...args) => globalThis.__herdr.Popover(...args) };
export const exec = to("exec"), focused = to("focused"), theme = to("theme"), props = to("props");
export const shared = to("shared"), setShared = to("setShared"), appHome = to("appHome"), home = to("home");
export const agents = to("agents"), notify = to("notify"), readTextFile = to("readTextFile"), watchFolder = to("watchFolder");
