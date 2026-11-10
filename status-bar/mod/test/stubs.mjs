// What main.js imports from Herdr: each call goes to the running test's stand-ins.
const to = (name) => (...args) => globalThis.__herdr[name](...args);
export class View {}
export const div = to("div"), svg = to("svg"), h_flex = to("h_flex");
export const spaces = to("spaces"), agents = to("agents"), theme = to("theme"), run = to("run"), window = to("window"), keys = to("keys"), props = to("props");
