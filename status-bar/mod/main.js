// Herdr's status bar (a clone of the shipped workspace-status), split so the layout can put other
// blocks between its parts. props.part: "info" draws the machine and branch (against the right end
// with props.align "end"), no agents count: the Spaces cards show the agents; "hint" only the
// palette hint, against the right edge; none, the whole bar as shipped. main-navigation shows the
// usage limits (with the focused Claude session), then a narrow fixed info block at the right end,
// so the limits get the rest of the row.
import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, agents, theme, run, window, keys, props } from "herdr";

export default class WorkspaceStatus extends View {
  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint(t) {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  commands` : "commands";
  }

  render() {
    const t = theme();
    const part = props()?.part ?? null;
    const bar = h_flex().size_full().items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted);
    const hint = () => div().id("palette").text_color(t.dim).on_click(() => run("app.palette")).child(this.hint(t));
    if (part === "hint") return bar.pr(14).justify_end().child(hint());
    const space = spaces().find(s => s.active);
    const list = agents();
    const needs = list.filter(a => a.status === "blocked").length;
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);
    if (part === "info") {
      // A fixed-width block: the machine stays whole, a long branch shortens with an ellipsis.
      const branch = () => h_flex().gap(6).items_center().min_w(0)
        .child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none())
        .child(div().min_w(0).truncate().child(space.branch));
      return bar.px(14).gap(16).when(props()?.align === "end", el => el.justify_end())
        .child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer").flex_none())
        .when(Boolean(space?.branch), el => el.child(branch()));
    }
    return bar.px(14).gap(16)
      .child(label(space?.machine ? "server" : "monitor", space?.machine ?? "This computer"))
      .when(Boolean(space?.branch), el => el.child(label("branch", space.branch)))
      .child(h_flex().gap(6).items_center().child(div().size(6).rounded(3).bg(t.dim)).child(`${list.length} agents`)
        .when(needs > 0, el => el.child(div().text_color(t.blocked).child(`· ${needs} needs you`))))
      .child(div().flex_1()).child(hint());
  }
}
