// Controls drawn the way the Linear, PR and CI panels draw theirs: a copy of mods/annotator/ui.js
// (a mod can only import its own files), the same apart from the folder its icons come from.
// tests/filetree.test.mjs checks that the two stay the same.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";

/** One of this mod's icons. */
export const icon = name => `mods/filetree/${name}.svg`;

/** A 26 px icon button: dim, a hover background, the text colour on hover (Linear's). */
export function iconButton(id, name, t, onClick, { enabled = true, tooltip = null, size = 13, spin = false } = {}) {
  return div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6)
    .text_color(enabled ? t.dim : t.border)
    .when(enabled, el => el.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(onClick))
    .when(Boolean(tooltip), el => el.tooltip(tooltip))
    .child(spin ? svg(icon(name)).size(size).spin(900) : svg(icon(name)).size(size));
}

/** The face of an icon button that opens a menu: the menu (a Popover) handles the press. */
export function iconTrigger(id, name, t, open, tooltip = null) {
  return div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
    .text_color(open ? t.foreground : t.dim).when(open, el => el.bg(t.hover))
    .hover(s => s.bg(t.hover).text_color(t.foreground))
    .when(Boolean(tooltip), el => el.tooltip(tooltip))
    .child(svg(icon(name)).size(14));
}

/** The refresh button every panel shares: Linear's icon, a spinner while loading. */
export function refreshButton(id, t, loading, onClick, tooltip = "Refresh") {
  return iconButton(id, loading ? "spinner" : "refresh", t, onClick, { spin: loading, tooltip });
}

/**
 * Linear's segmented switch. `options`: [{ value, label, enabled?, tooltip?, menu? }].
 * Every segment is the same width and keeps its label, whatever is selected. An option with
 * `menu` opens it while selected: `menu(face)` wraps that segment's face in a Popover. Its
 * chevron's room is kept even while unselected, so the label never shifts.
 * `track`: the switch's own colour, one step lighter than what it sits on. The default suits the
 * page background; on a raised box pass `t.selected`, or the track vanishes into the box.
 */
export function segmented(id, options, value, onPick, t, height = 26, track = t.raised) {
  return h_flex().id(id).h(height).flex_none().p(2).rounded(7).bg(track).children(options.map(option => {
    const on = option.value === value, enabled = option.enabled !== false, menu = on && Boolean(option.menu);
    // An explicit height: inside a Popover the face cannot take its slot's height, and would
    // sit higher and shorter than the other segments.
    const face = div().id(option.id ?? `${id}-${option.value}`).min_w(0).w_full().h(height - 4).px(6).gap(5).flex().items_center().justify_center()
      .rounded(5).text_size(11.5)
      .when(on, el => el.bg(t.background).text_color(t.foreground))
      .when(menu, el => el.cursor_pointer())
      .when(!on && enabled, el => el.text_color(t.muted).cursor_pointer().hover(s => s.text_color(t.foreground))
        .on_click((_e, cx) => onPick(option.value, cx)))
      .when(!on && !enabled, el => el.text_color(t.border))
      .when(Boolean(option.tooltip), el => el.tooltip(option.tooltip))
      .child(div().min_w(0).truncate().child(option.label))
      .when(Boolean(option.menu), el => el.child(menu ? svg(icon("chevron-down")).size(10).flex_none() : div().w(10).flex_none()));
    // A plain block slot: inside a flex box a Popover's trigger shrinks to its content, inside a
    // block it takes the slot's width. The face's explicit height is the slot's (switch − 2×2 px).
    const slot = div().flex_1().min_w(0).h_full();
    return slot.child(menu ? option.menu(face) : face);
  }));
}

/** Linear's dropdown face: bordered, a chevron, the accent border while its menu is open. */
export function dropdown(id, content, open, t) {
  return h_flex().id(id).h(26).min_w(0).px(8).gap(6).items_center().rounded(7).cursor_pointer().text_size(11.5)
    .border_1().border_color(open ? t.accent : t.border).text_color(t.muted)
    .hover(s => s.bg(t.hover).text_color(t.foreground))
    .children(content).child(div().flex_1()).child(svg(icon("chevron-down")).size(11).flex_none());
}

/** The box a menu sits in (the popover's content). */
export function menuBox(id, t, width = 220) {
  return v_flex().id(id).w(width).p(4).gap(1).rounded(9).bg(t.popover).border_1().border_color(t.border).shadow_lg()
    .text_color(t.foreground);
}

export const menuSeparator = t => div().mx(6).my(4).h(1).flex_none().bg(t.border);
export const menuHeading = (text, t) => div().px(8).pt(6).pb(2).text_size(10.5).font_semibold().text_color(t.dim).child(text);

/** A CI-panel tab: raised while active, an optional count. */
export function tab(id, label, count, active, onClick, t) {
  return h_flex().id(id).h(26).px(9).gap(6).flex_none().items_center().rounded(7).text_size(12)
    .bg(active ? t.raised : t.background).border_1().border_color(active ? t.border : t.background)
    .text_color(active ? t.foreground : t.muted).cursor_pointer().hover(s => s.bg(active ? t.raised : t.hover))
    .on_click((_e, cx) => onClick(cx))
    .child(label)
    .when(count != null, el => el.child(div().h(16).px(6).rounded(8).flex().items_center().text_size(10)
      .bg(active ? t.hover : t.raised).text_color(t.dim).child(String(count))));
}

/** A small on/off filter, such as "Unread". */
export function toggleChip(id, label, on, onClick, t, tooltip = null) {
  return h_flex().id(id).h(24).px(8).gap(5).flex_none().items_center().rounded(6).text_size(11.5).cursor_pointer()
    .border_1().border_color(on ? t.accent : t.border).text_color(on ? t.accent : t.muted)
    .hover(s => s.bg(t.hover))
    .when(Boolean(tooltip), el => el.tooltip(tooltip))
    .on_click((_e, cx) => onClick(cx))
    .child(label);
}

/** A pane's own title row (Files, Comments) with its controls on the right. */
export function paneHeader(id, title, count, t, controls = []) {
  return h_flex().id(id).h(34).flex_none().pl(12).pr(4).gap(6).items_center().border_b(1).border_color(t.border)
    .child(div().text_size(12).font_semibold().child(title))
    .when(count != null, el => el.child(div().text_size(11).text_color(t.dim).child(String(count))))
    .child(div().flex_1())
    .children(controls);
}
