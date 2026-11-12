// Drawing an agent card (the model comes from cards/card.js). The look the user chose: a card
// with a 3 px left border in the agent's state colour, breathing while it works; the title row;
// then one row per fact with its state as a small tag on the right. Rows that open a panel light
// up under the pointer; the todo row shows the whole list on hover; the subagents row unfolds.

import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, HoverCard } from "gpui-base";
import { mix, solid } from "./color.js";
import { subagentLines } from "./agent.js";

const ICONS = "mods/herdr-spaces-navigation/icons";
const CLICKABLE = new Set(["git", "pr", "ci", "linear"]);
const RADIUS = 7; // the card's corners, which its left bar follows
const BAR = 5; // the left bar's width (the user asked for thicker than the mockup's 3, twice)

// Theme colours can be see-through (hover, raised): each is laid over the sidebar's own colour
// before two are mixed, or a translucent white would mix as plain white.
export function palette(t) {
  const on = (c) => solid(c, t.chrome);
  const chrome = on(t.chrome), hover = on(t.hover), raised = on(t.raised), dim = on(t.dim), muted = on(t.muted), fg = on(t.foreground);
  const tone = { green: on(t.ansi2), red: on(t.ansi1), yellow: on(t.ansi3), blue: on(t.ansi4), purple: on(t.ansi5), muted: dim, soft: muted };
  const card = mix(chrome, hover, 0.55);
  return {
    card,
    // The tab you're on: the active space row's own highlight, and a hairline around it (the
    // user found the first, barely lighter shade too close to the other cards).
    selected: raised,
    outline: mix(raised, fg, 0.1),
    cardHover: mix(card, hover, 0.5),
    // Above the selected card's background too, so a row still lights up there.
    rowHover: mix(raised, fg, 0.07),
    title: fg,
    titleMuted: muted, // the other cards' titles, as the plain tab rows do
    lead: mix(muted, fg, 0.3),
    dim,
    track: mix(chrome, raised, 0.9),
    popover: on(t.popover ?? t.raised),
    tone,
    tagBg: (name) => (name === "muted" || !tone[name] ? mix(chrome, raised, 0.75) : mix(chrome, tone[name], 0.16)),
    tagText: (name) => (name === "muted" || !tone[name] ? mix(dim, muted, 0.5) : tone[name]),
  };
}

const stop = (_e, cx) => cx.stop_propagation();

function tag(tg, p) {
  return h_flex().flex_none().h(16).px(5).rounded(4).items_center().text_size(10.5)
    .bg(p.tagBg(tg.tone)).text_color(p.tagText(tg.tone))
    .children(tg.parts.map((part) => (part.tone ? div().text_color(p.tone[part.tone]).child(part.text) : div().child(part.text))));
}

// The icon, the ID muted, the name (cut short when tight), a muted note, then the state tag. A
// row's `tint` (the model row's family colour) colours its icon and name.
function rowFace(row, p, extra = null) {
  return h_flex().h(19).px(4).mx(-4).gap(6).rounded(4).items_center().text_size(11.5)
    .child(svg(`${ICONS}/${row.icon}.svg`).size(12).flex_none().text_color(row.tint ?? p.tone[row.iconTone] ?? p.dim))
    .child(h_flex().flex_1().min_w(0).gap(4).items_center()
      .when(Boolean(row.prefix), (el) => el.child(div().flex_none().text_color(p.dim).child(row.prefix)))
      .child(div().min_w(0).flex_shrink(1).truncate().text_color(row.tint ?? (row.strike ? p.dim : p.lead)).when(Boolean(row.strike), (el) => el.line_through()).child(row.lead ?? ""))
      .when(Boolean(row.suffix), (el) => el.child(div().flex_none().text_color(p.dim).child(row.suffix))))
    .child(tag(row.tag, p))
    .when(Boolean(extra), (el) => el.child(extra));
}

function todoList(row, p, t) {
  const done = row.items.filter((x) => x.status === "completed").length;
  return v_flex().w(250).p(8).gap(2).rounded(7).bg(p.popover).border_1().border_color(t.border).text_size(11.5)
    .child(div().text_size(10.5).text_color(p.dim).mb(2).child(`Todos · ${done} of ${row.items.length} done`))
    .children(row.items.map((x) => {
      const mark = x.status === "completed" ? ["✓", p.tone.green, p.lead] : x.status === "in_progress" ? ["◐", p.tone.yellow, p.title] : ["○", p.dim, p.lead];
      return h_flex().gap(6).items_start()
        .child(div().flex_none().w(10).text_color(mark[1]).child(mark[0]))
        .child(div().flex_1().min_w(0).text_color(mark[2]).child(x.subject));
    }));
}

function bar(row, p) {
  const pct = `${Math.round(Math.max(0, Math.min(1, row.progress)) * 100)}%`;
  return div().h(2).ml(18).mt(1).mb(3).rounded(2).overflow_hidden().bg(p.track)
    .child(div().h_full().w(pct).rounded(2).bg(row.full ? p.tone.green : p.tone.yellow));
}

function subLines(card, row, p, t, now, onSub) {
  return v_flex().ml(18).mb(2).pl(6).border_l_1().border_color(t.border)
    .children(subagentLines(row.subs, now).map((s) => {
      const dot = s.status === "working" ? div().size(7).rounded(4).flex_none().bg(p.tone.yellow).loop("opacity", { from: 1, to: 0.25, period: 2200 })
        : s.status === "blocked" ? div().size(7).rounded(4).flex_none().bg(t.blocked)
        : s.status === "done" ? div().size(7).rounded(4).flex_none().bg(t.done)
        : div().size(7).rounded(4).flex_none().border_1().border_color(t.idle ?? p.dim);
      return h_flex().id(`card-${card.id}-sub-${s.id}`).h(18).px(4).mx(-4).gap(6).rounded(4).items_center().text_size(11)
        .when(Boolean(s.terminal), (el) => el.cursor_pointer().hover((st) => st.bg(p.rowHover))
          .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); onSub(s); }))
        .child(dot)
        .child(div().flex_none().max_w(110).truncate().text_color(p.title).child(s.name))
        .child(div().flex_1().min_w(0).truncate().text_color(p.dim).child(s.summary))
        .child(div().flex_none().text_color(p.dim).child(s.age));
    }));
}

// The program's icon, as the tab row draws it.
function programIcon(program, t) {
  if (!program?.icon) return svg("mods/workspace-chrome/terminal.svg").size(14).flex_none().text_color(t.dim);
  return program.tint ? svg(program.icon).size(14).flex_none().text_color(t.muted) : image(program.icon).size(14).flex_none();
}

/**
 * @param card    cardModel(...)
 * @param o.decorate  adds the tab row's own handlers (select, rename, menu, drag) to the card
 * @param o.onRow     (row, cx) for the Git, PR, CI and Linear rows
 * @param o.unfolded  whether the subagents are unfolded; o.onToggle flips it
 * @param o.onSub     a subagent line that runs in its own terminal was clicked
 */
export function agentCard(card, { t, ml, program, now, unfolded, onRow, onToggle, onSub, decorate }) {
  const p = palette(t);
  // The left bar, as in the user's chosen mockup (D): rounded where it meets the card's edge,
  // straight on the inside. GPUI doesn't clip children to rounded corners, so it's two layers:
  // the whole card's rounded shape in the state colour, and over it the body (background and
  // content) starting BAR px in with square left corners. Only the bar layer breathes.
  const edge = card.state === "unknown"
    ? v_flex().absolute().inset_0().rounded(RADIUS).gap(4).overflow_hidden()
      .children(Array.from({ length: 30 }, () => div().h(4).w(BAR).flex_none().bg(t.unknown ?? p.dim)))
    : div().absolute().inset_0().rounded(RADIUS).bg(t[card.state] ?? t.idle)
      .when(card.state === "working", (el) => el.loop("opacity", { from: 1, to: 0.25, period: 2200 }));
  const title = h_flex().h(20).gap(7).items_center()
    .child(programIcon(program, t))
    .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(card.selected ? p.title : p.titleMuted).child(card.title))
    .child(div().flex_none().text_size(11).text_color(p.dim).child(card.age));
  const rows = [];
  for (const row of card.rows) {
    const id = `card-${card.id}-${row.kind}`;
    if (CLICKABLE.has(row.kind)) {
      rows.push(rowFace(row, p).id(id).cursor_pointer().hover((s) => s.bg(p.rowHover))
        .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); onRow(row, cx); }));
    } else if (row.kind === "todo") {
      rows.push(HoverCard.new(id).anchor("top_left").open_delay(250).close_delay(150)
        .trigger(rowFace(row, p).id(`${id}-face`).hover((s) => s.bg(p.rowHover)))
        .content(todoList(row, p, t)));
      rows.push(bar(row, p));
    } else if (row.kind === "subs") {
      const chevron = svg(`${ICONS}/chevron-${unfolded ? "down" : "right"}.svg`).size(11).flex_none().text_color(p.dim);
      rows.push(rowFace(row, p, chevron).id(id).cursor_pointer().hover((s) => s.bg(p.rowHover))
        .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); onToggle(cx); }));
      if (unfolded) rows.push(subLines(card, row, p, t, now, onSub));
    } else {
      rows.push(rowFace(row, p).id(id)); // the model row: nothing to open
    }
  }
  // The body holds everything, so pointing anywhere on the card is pointing at it (its hover).
  // Every card has the hairline (top, right, bottom; the left is the bar), so nothing shifts when
  // the selection moves; only the selected one's is seen, the others' match their background.
  const body = v_flex().ml(BAR).rounded_r(RADIUS).border_t(1).border_r(1).border_b(1)
    .pl(10 - BAR).pr(7).py(card.settled ? 2 : 4)
    .bg(card.selected ? p.selected : p.card)
    .border_color(card.selected ? p.outline : p.card)
    .when(!card.selected, (e) => e.hover((s) => s.bg(p.cardHover).border_color(p.cardHover)))
    .child(title)
    .when(rows.length > 0, (e) => e.child(v_flex().mt(3).children(rows)));
  const el = div().id(`card-${card.id}`).relative().flex_none().ml(ml).mt(2).mb(3).rounded(RADIUS).cursor_pointer()
    .when(card.settled, (e) => e.opacity(0.5))
    .child(edge)
    .child(body);
  return decorate(el);
}
