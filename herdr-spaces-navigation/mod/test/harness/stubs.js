// What the mod imports from "gpui-kit", "gpui-base" and "herdr": each call goes to the harness the
// running test set up (globalThis.__herdr), so every test gets fresh recorders.
const h = () => globalThis.__herdr;
const to = (name) => (...args) => h()[name](...args);

export class View {}
export const div = to("div"), svg = to("svg"), image = to("image"), h_flex = to("h_flex"), v_flex = to("v_flex");
export const HoverCard = { new: (id) => h().div().id(id) };
export const InputState = { new: (o) => h().field(o) };
export const Input = { new: () => h().div().id("input") };
// A scroll handle that counts the times the mod scrolls the list itself.
export const ScrollHandle = { new: () => ({ jumps: 0, scroll_to_item() { this.jumps++; }, scroll_to_bottom() { this.jumps++; } }) };
export const spaces = to("spaces"), machines = to("machines"), panes = to("panes"), terminals = to("terminals"), run = to("run");
export const openOverlay = to("openOverlay"), closeOverlay = to("closeOverlay"), props = to("props"), exec = to("exec"), hc = to("hc");
export const theme = to("theme"), shared = to("shared"), setShared = to("setShared"), watchFolder = to("watchFolder");
export const window = to("window"), layout = to("layout"), pickFolder = to("pickFolder"), home = to("home"), appHome = to("appHome");
export const nextCommand = to("nextCommand"), readTextFile = to("readTextFile");
