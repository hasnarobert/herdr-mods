// Drawing an agent card (the model comes from cards/card.js), in the user's design "C2" (chosen
// from browser mockups, 2026-12-16): one rounded block inside its space's card; the agent's state
// is a 4 px bar set inside its left edge, breathing while it works; then the title row, the model
// line, and git, PR, CI and Linear as chips that wrap (each opens its panel; a PR's or an issue's
// title shows on hover). Todos and subagents keep their rows under the chips: the todo row shows
// the whole list on hover, the subagents row unfolds.

import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, HoverCard } from "gpui-base";
import { mix, solid } from "./color.js";
import { subagentLines } from "./agent.js";

const ICONS = "mods/herdr-spaces-navigation/icons";
const CHIPS = new Set(["git", "pr", "ci", "linear"]);
const RADIUS = 8; // the card's corners
const BAR = 4; // the state bar's width (C had 3; the user asked for a bit thicker)

// Theme colours can be see-through (hover, raised): each is laid over the sidebar's own colour
// before two are mixed, or a translucent white would mix as plain white.
export function palette(t) {
  const on = (c) => solid(c, t.chrome);
  const chrome = on(t.chrome), hover = on(t.hover), raised = on(t.raised), dim = on(t.dim), muted = on(t.muted), fg = on(t.foreground);
  const border = on(t.border);
  const tone = { green: on(t.ansi2), red: on(t.ansi1), yellow: on(t.ansi3), blue: on(t.ansi4), purple: on(t.ansi5), muted: dim, soft: muted };
  const card = hover;
  const outline = mix(raised, fg, 0.1);
  return {
    // A space's card, and its border: quiet, or outlined for the space you're in.
    space: mix(chrome, hover, 0.42),
    spaceBorder: mix(chrome, border, 0.75),
    spaceHover: mix(mix(chrome, border, 0.75), outline, 0.4),
    spaceOutline: outline,
    rule: border,
    // An agent's card in it.
    card,
    // The tab you're on: lighter, and a hairline around it.
    selected: raised,
    outline,
    cardHover: mix(card, raised, 0.35),
    chip: mix(chrome, raised, 0.7),
    chipOnSelected: mix(raised, fg, 0.055),
    // Above the selected card's background too, so a row or chip still lights up there.
    rowHover: mix(raised, fg, 0.07),
    title: fg,
    titleMuted: muted, // the other cards' titles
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
  return h_flex().flex_none().h(16).px(6).rounded(4).items_center().text_size(10.5)
    .bg(p.tagBg(tg.tone)).text_color(p.tagText(tg.tone))
    .children(tg.parts.map((part) => (part.tone ? div().text_color(p.tone[part.tone]).child(part.text) : div().child(part.text))));
}

const iconColor = (row, p) => row.tint ?? p.tone[row.iconTone] ?? p.dim;

// A full-width row (todos, subagents): the icon, the ID muted, the name (cut short when tight), a
// muted note, then the state tag.
function rowFace(row, p, extra = null) {
  return h_flex().h(22).px(4).mx(-4).gap(7).rounded(4).items_center().text_size(11.5)
    .child(svg(`${ICONS}/${row.icon}.svg`).size(12).flex_none().text_color(iconColor(row, p)))
    .child(h_flex().flex_1().min_w(0).gap(4).items_center()
      .when(Boolean(row.prefix), (el) => el.child(div().flex_none().text_color(p.dim).child(row.prefix)))
      .child(div().min_w(0).flex_shrink(1).truncate().text_color(row.strike ? p.dim : p.lead).when(Boolean(row.strike), (el) => el.line_through()).child(row.lead ?? ""))
      .when(Boolean(row.suffix), (el) => el.child(div().flex_none().text_color(p.dim).child(row.suffix))))
    .child(tag(row.tag, p))
    .when(Boolean(extra), (el) => el.child(extra));
}

// The model line: the sparkle and the model's name in its family's colour, the effort quiet, and
// the context tag on the right.
function modelLine(row, p) {
  return h_flex().h(20).mt(5).gap(6).items_center().text_size(11.5)
    .child(svg(`${ICONS}/${row.icon}.svg`).size(12).flex_none().text_color(iconColor(row, p)))
    .child(h_flex().flex_1().min_w(0).gap(4).items_center()
      .child(div().min_w(0).flex_shrink(1).truncate().text_color(row.tint ?? p.lead).child(row.lead ?? ""))
      .when(Boolean(row.suffix), (el) => el.child(div().flex_none().text_color(p.dim).child(row.suffix))))
    .child(tag(row.tag, p));
}

// A git, PR, CI or Linear chip: its icon, then a few words. Git: the branch and its state (as the
// row's tag, each part in its own colour). PR and Linear: the number or key, then the state in its
// colour, on the state's tint. CI: "CI 12 passed" in its colour, on its tint.
function chip(row, p, selected) {
  const tinted = row.kind !== "git" && row.tag.tone !== "muted" && Boolean(p.tone[row.tag.tone]);
  const bg = tinted ? p.tagBg(row.tag.tone) : selected ? p.chipOnSelected : p.chip;
  const words = p.tagText(row.tag.tone);
  const el = h_flex().h(20).px(7).gap(5).rounded(6).items_center().flex_none().text_size(11).bg(bg)
    .child(svg(`${ICONS}/${row.icon}.svg`).size(11).flex_none().text_color(iconColor(row, p)));
  if (row.kind === "git") {
    return el.child(div().max_w(150).truncate().text_color(p.lead).child(row.lead ?? ""))
      .when(Boolean(row.suffix), (e) => e.child(div().flex_none().text_color(p.dim).child(row.suffix)))
      .child(h_flex().flex_none().text_color(words)
        .children(row.tag.parts.map((part) => (part.tone ? div().text_color(p.tone[part.tone]).child(part.text) : div().child(part.text)))));
  }
  if (row.kind === "ci") return el.child(div().text_color(words).child(`CI ${row.chip ?? row.tag.parts.map((x) => x.text).join("")}`));
  return el.child(div().flex_none().text_color(p.dim).when(Boolean(row.strike), (e) => e.line_through()).child(row.prefix ?? ""))
    .child(div().flex_none().text_color(words).child(row.tag.parts.map((x) => x.text).join("")));
}

// What a chip's hover says: the PR's or issue's title; a failing check's name.
function chipTip(row) {
  if (row.kind === "pr" || row.kind === "linear") return row.lead ? `${row.prefix} ${row.lead}` : null;
  if (row.kind === "ci" && row.tag.tone === "red") return `${row.lead}${row.suffix ? ` ${row.suffix}` : ""}`;
  return null;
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
  return div().h(2).ml(19).mt(1).mb(3).rounded(2).overflow_hidden().bg(p.track)
    .child(div().h_full().w(pct).rounded(2).bg(row.full ? p.tone.green : p.tone.yellow));
}

function subLines(card, row, p, t, now, onSub) {
  return v_flex().ml(19).mb(2).pl(6).border_l_1().border_color(t.border)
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

// The state bar, set inside the card's left edge: the state's colour, breathing while the agent
// works; dashes before it has said anything.
function stateBar(state, t, p) {
  const place = (el) => el.absolute().left(5).top(10).bottom(10).w(BAR);
  if (state === "unknown") {
    return place(v_flex()).gap(3).overflow_hidden()
      .children(Array.from({ length: 12 }, () => div().h(4).w(BAR).flex_none().rounded(1).bg(t.unknown ?? p.dim)));
  }
  return place(div()).rounded(2).bg(t[state] ?? t.idle)
    .when(state === "working", (el) => el.loop("opacity", { from: 1, to: 0.25, period: 2200 }));
}

/**
 * @param card    cardModel(...)
 * @param o.decorate  adds the tab row's own handlers (select, rename, menu, drag) to the card
 * @param o.onRow     (row, cx) for the Git, PR, CI and Linear chips
 * @param o.unfolded  whether the subagents are unfolded; o.onToggle flips it
 * @param o.onSub     a subagent line that runs in its own terminal was clicked
 */
export function agentCard(card, { t, program, now, unfolded, onRow, onToggle, onSub, decorate }) {
  const p = palette(t);
  const title = h_flex().h(20).gap(8).items_center()
    .child(programIcon(program, t))
    .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(card.selected ? p.title : p.titleMuted).child(card.title))
    .child(div().flex_none().text_size(11).text_color(p.dim).child(card.age));
  const model = card.rows.find((r) => r.kind === "model");
  const modelEl = model ? modelLine(model, p).id(`card-${card.id}-model`) : null;
  const chips = card.rows.filter((r) => CHIPS.has(r.kind)).map((row) => {
    const tip = chipTip(row);
    return chip(row, p, card.selected).id(`card-${card.id}-${row.kind}`).cursor_pointer()
      .hover((s) => s.bg(mix(row.kind !== "git" && row.tag.tone !== "muted" && p.tone[row.tag.tone] ? p.tagBg(row.tag.tone) : card.selected ? p.chipOnSelected : p.chip, p.title, 0.07)))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); onRow(row, cx); });
  });
  const rows = [];
  for (const row of card.rows) {
    const id = `card-${card.id}-${row.kind}`;
    if (row.kind === "todo") {
      rows.push(HoverCard.new(id).anchor("top_left").open_delay(250).close_delay(150)
        .trigger(rowFace(row, p).id(`${id}-face`).hover((s) => s.bg(p.rowHover)))
        .content(todoList(row, p, t)));
      rows.push(bar(row, p));
    } else if (row.kind === "subs") {
      const chevron = svg(`${ICONS}/chevron-${unfolded ? "down" : "right"}.svg`).size(11).flex_none().text_color(p.dim);
      rows.push(rowFace(row, p, chevron).id(id).cursor_pointer().hover((s) => s.bg(p.rowHover))
        .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); onToggle(cx); }));
      if (unfolded) rows.push(subLines(card, row, p, t, now, onSub));
    }
  }
  // The card holds everything, so pointing anywhere on it is pointing at it (its hover). Every card
  // has the hairline, so nothing shifts when the selection moves; only the selected one's is seen.
  const el = v_flex().id(`card-${card.id}`).relative().flex_none().rounded(RADIUS).border_1().cursor_pointer()
    .pl(15).pr(9).pt(9).pb(card.settled ? 9 : 10)
    .bg(card.selected ? p.selected : p.card)
    .border_color(card.selected ? p.outline : p.card)
    .when(!card.selected, (e) => e.hover((s) => s.bg(p.cardHover).border_color(p.cardHover)))
    .when(card.settled, (e) => e.opacity(0.5))
    .child(stateBar(card.state, t, p))
    .child(title)
    .when(Boolean(modelEl), (e) => e.child(modelEl))
    .when(chips.length > 0, (e) => e.child(h_flex().flex_wrap().gap(5).mt(8).children(chips)))
    .when(rows.length > 0, (e) => e.child(v_flex().mt(6).children(rows)));
  return decorate(el);
}
