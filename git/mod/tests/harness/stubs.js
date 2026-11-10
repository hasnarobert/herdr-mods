// What the mod imports from "gpui-kit", "gpui-base" and "herdr": each call goes to the harness the
// running test set up (globalThis.__herdr), so every test gets fresh recorders.
const h = () => globalThis.__herdr;
const to = (name) => (...args) => h()[name](...args);

export class View {}
export const div = to("div"), svg = to("svg"), image = to("image"), h_flex = to("h_flex"), v_flex = to("v_flex");
export const v_virtual_list = to("v_virtual_list");
export const Scrollbar = { vertical: (...a) => h().div().id(`scrollbar-${a[0]}`) };
export const VirtualListScrollHandle = { new: () => ({ scroll_to_item() {} }) };
export const PathBuilder = { stroke: () => { const p = { move_to: () => p, line_to: () => p, cubic_bezier_to: () => p, dash_array: () => p, build: () => ({}) }; return p; } };
export const InputState = { new: (o) => h().field(o) };
export const TextareaState = { new: (o) => h().field(o, true) };
export const Input = { new: (state) => h().div().id(`input-${state.placeholder ?? ""}`) };
export const Textarea = { new: (state) => h().div().id("textarea") };
export const spaces = to("spaces"), panes = to("panes"), focused = to("focused"), exec = to("exec"), watchFolder = to("watchFolder");
export const readTextFile = to("readTextFile"), theme = to("theme"), settings = to("settings"), props = to("props");
export const shared = to("shared"), setShared = to("setShared"), openOverlay = to("openOverlay"), closeOverlay = to("closeOverlay");
export const home = to("home"), notify = to("notify"), knownAgents = to("knownAgents"), updates = to("updates");
export const nextCommand = to("nextCommand"), run = to("run");
