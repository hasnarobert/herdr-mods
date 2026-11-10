// Drives the panel (main.js and full.js) without Herdr: the two files run in a fresh realm
// whose imports are replaced by recording stand-ins. `harness({ engine })` uses a real review
// engine; without one, every request is answered from `state.reply` or a canned snapshot.
import vm from "node:vm";
import { readFileSync } from "node:fs";
import * as review from "../review.js";
import * as syntax from "../syntax.js";
import { DraftLifecycle } from "../draft.js";

export function harness(options = {}) {
  const nodes = [], requests = [], jobs = [];
  const state = { scope: { repo: "/checkout", machine: null }, revision: "r1", reply: null,
    tab: "tab1", focus: { terminal: "t7", pane: "p7" }, commands: [], props: {}, shared: {}, layout: null, machines: [],
    agents: [{ address: "t7", pane: "p7", space: "space1", tab: "tab1", status: "idle" }] };
  function node() {
    const data = { children: [], events: {} };
    const proxy = new Proxy(data, { get(_target, key) {
      if (key === "then") return undefined;
      return (...args) => {
        if (key === "id") data.id = args[0];
        else if (key === "selectable") data.selectable = args[0];
        else if (key === "opacity") data.opacity = args[0];
        else if (key === "transition") data.transition = args;
        else if (key === "h") data.height = args[0];
        else if (key === "pr" || key === "border_l" || key === "tooltip" || key === "flex_grow" || key === "bg") data[key] = args[0];
        // A Popover: its content is part of the tree only while it is open.
        else if (key === "open") data.open = args[0];
        else if (key === "trigger") data.children.push(args[0]);
        else if (key === "content") { if (data.open) data.children.push(args[0]); }
        else if (key === "child") data.children.push(args[0]);
        else if (key === "children") data.children.push(...args[0]);
        else if (key === "when" && args[0]) args[1](proxy);
        else if (key.startsWith("on_")) data.events[key] = args.at(-1);
        return proxy;
      };
    }});
    nodes.push(data); return proxy;
  }
  function input(options) {
    if (state.forbidNewInputs) throw new Error("Native input state cannot be created during render");
    let value = options.value ?? "";
    const events = {};
    // Like Herdr's: replace() swaps the selection for the text (the cursor is a selection of
    // nothing); without a selection the stand-in appends.
    let selection = null;
    const input = { value: () => value, set_value(v) { value = v; selection = null; },
      set_selected_range(range) { selection = { ...range }; },
      replace(text) {
        if (!selection) value += text;
        else { value = value.slice(0, selection.start) + text + value.slice(selection.end); selection = { start: selection.start + text.length, end: selection.start + text.length }; }
        events.change?.({}, cx);
      },
      selection: () => selection,
      on(name, fn) { events[name] = fn; },
      focus() {
        state.focusedInput?.emit("blur", {}); state.focusedInput = input; state.reviewFocused = false;
        events.focus?.({}, cx);
      }, emit(name, event) { events[name]?.(event, cx); }, release() {} };
    return input;
  }
  const snapshot = () => ({
    snapshot: { scope: { ...state.scope }, branch: "main", head: "head1", revision: state.revision,
      files: [{ path: "a.rs", status: " M", rows: [{ kind: "add", old: null, new: 2, text: "changed" }], loaded: true, truncated: false }], limited: false },
    comments: [{ id: "note1", path: "a.rs", body: "Inline note", stale: false, resolved: false, delivery: null, position: { side: "new", start: 2, end: 2 } }],
  });
  const cx = { notify() {}, stop_propagation() { state.stopped = true; }, read_from_clipboard: () => state.clipboard, write_to_clipboard: text => { state.clipboard = text; }, focus_handle: () => ({
    focus() { state.focusedInput?.emit("blur", {}); state.focusedInput = null; state.reviewFocused = true; },
    is_focused: () => Boolean(state.reviewFocused),
  }), timer: { every() {}, after(_ms, fn) {
    const timer = { cancelled: false, fire: () => { if (!timer.cancelled) fn(cx); }, cancel() { timer.cancelled = true; } };
    (state.timers ??= []).push(timer); return timer;
  } },
  // As in Herdr: a spawned task starts at once, inside whatever called spawn (render included).
  spawn(fn) { jobs.push(Promise.resolve(fn(cx))); } };
  const context = {
    ...review, ...syntax, DraftLifecycle,
    notify: toast => { (state.toasts ??= []).push(toast); return `toast-${state.toasts.length}`; },
    View: class {}, div: node, svg: node, Popover: { new: id => node().id(id) }, h_flex: node, v_flex: node, v_resizable: node, h_resizable: node,
    resizable_panel: () => { state.panelCalls = (state.panelCalls ?? 0) + 1; return node(); },
    shared: key => state.shared[key] ?? null, setShared: (key, value) => { state.saved = { key, value }; state.shared[key] = value; },
    layout: () => state.layout,
    machines: () => state.machines,
    appHome: () => "/app-home", watchFolder: async path => {
      const events = path === "/app-home" ? state.watchEvents : state.checkoutEvents?.[path];
      if (events?.length) return events.shift();
      throw new Error("Native file events unavailable in unit harness");
    },
    v_virtual_list: (id, count, size, key, render) => {
      const result = node().id(id);
      state.virtual = { id, count, size, key, render };
      return result;
    },
    Scrollbar: { vertical: node },
    list: (id, count, key, render) => {
      const result = node().id(id);
      // gpui-shell 0.7.1 splices 0..old_count when the native item count changes.
      // GPUI moves a scroll position within that replaced range to its start.
      const previous = state.diffList;
      const scroll = previous?.id === id && previous.count === count ? previous.scroll : { index: 0, offset: 0 };
      state.diffList = { id, count, key, render, scroll }; return result;
    },
    run: (name, args) => { state.commands.push({ name, args }); },
    TextareaState: { new: input }, Textarea: { new: node },
    InputState: { new: input }, Input: { new: node },
    TextView: { html: (id, html) => { state.textViews ??= []; state.textViews.push({ id, html }); return node().id(id); } },
    props: () => ({ scope: state.scope, space: "space1", tab: state.tab, ...state.props }),
    // Herdr's colours for the default dark theme (raised is opaque; selected is a white overlay).
    theme: () => ({ dim: "#666666", ansi1: "#ff0000", ansi2: "#00ff00", background: "#17191d", raised: "#2c2e31", selected: "#ffffff17" }), settings: () => ({}),
    agents: () => state.agents, focused: () => state.focus,
    spaces: () => [{ id: "space1", tabs: [{ id: state.tab }, ...(state.reviewTabs ?? [])] }],
    panes: () => state.reviewPanes ?? [],
    home: () => "/home/me", exec: async (program, args, options) => {
      if (program === "herdr-app") {
        state.commands.push({ name: args[1], args: JSON.parse(args[2]) });
        return { code: 0, stdout: JSON.stringify({ tab: "review-tab", pane: "review-pane" }) };
      }
      (state.execs ??= []).push({ program, args, options });
      return state.exec ? state.exec(program, args, options) : { code: 1, stdout: "", stderr: `unexpected program: ${program}` };
    },
    // The engine runs in-process. Replies keep the shape the helper process had (an exit
    // code and one JSON line), so every test states both the outcome and its data.
    reviewEngine: () => ({ handle: async raw => {
      const request = JSON.parse(JSON.stringify(raw)); requests.push(request);
      if (options.engine) return options.engine.handle(raw);
      const result = state.reply ? await state.reply(request) : { code: 0, stdout: JSON.stringify({ ok: true, data: snapshot() }) };
      let response;
      try { response = JSON.parse(result.stdout); }
      catch { throw new Error(result.stderr || "Review engine returned no JSON"); }
      if (result.code !== 0 || !response.ok) throw new Error(response.error ?? result.stderr ?? "Review operation failed");
      return response.data;
    } }),
  };
  const source = readFileSync(process.env.HERDR_ANNOTATOR_TEST_MAIN ?? new URL("../main.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace("export default class Annotator", "globalThis.Annotator = class Annotator");
  const full = readFileSync(new URL("../full.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace("export function renderFull", "function renderFull");
  const ui = readFileSync(new URL("../ui.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace(/^export (function|const) /gm, "$1 ");
  vm.runInNewContext(ui, context);
  vm.runInNewContext(full, context);
  vm.runInNewContext(source, context);
  const mod = new context.Annotator();
  // As in Herdr: native editor state cannot be created while rendering.
  const render = mod.render;
  mod.render = function (...args) {
    const before = state.forbidNewInputs; state.forbidNewInputs = true;
    try { return render.apply(this, args); } finally { state.forbidNewInputs = before; }
  };
  const drain = async () => { while (jobs.length) await Promise.all(jobs.splice(0)); };
  return { mod, nodes, requests, state, cx, drain, snapshot };
}
