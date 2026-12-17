// Dragging a tab along the bar, as a browser does: the tab follows the pointer, and a tab it
// passes slides aside to open the gap where it will land. Pure arithmetic, so main.js only
// draws it. Widths and distances are in the bar's px, the tabs in the bar's order.

// How far (px) a pressed tab moves before it is dragged: less is a click.
export const DRAG_START = 5;

const sum = (list) => list.reduce((a, b) => a + b, 0);

// Where the tab at `from`, dragged `dx` px, is drawn and where it would land.
// x: its left edge, kept within the row. target: the place it would take. shifts: how far each
// tab slides aside (the dragged one's is 0). slot: the left edge of the place it would take.
// It passes a tab once its leading edge is past that tab's middle (dragged right, its right
// edge; dragged left, its left edge), so it never swaps back and forth on one spot.
export function dragPlan(widths, from, dx) {
  const ws = widths.map((w) => w ?? 0), w = ws[from];
  const left = sum(ws.slice(0, from));
  const x = Math.min(Math.max(left + dx, 0), sum(ws) - w);
  let target = from, at = 0;
  for (let i = 0; i < ws.length; i++) {
    const middle = at + ws[i] / 2;
    if (i > from && x + w > middle) target = i;
    if (i < from && x < middle && target === from) target = i;
    at += ws[i];
  }
  const shifts = ws.map((_, i) => (target > from && i > from && i <= target ? -w : target < from && i >= target && i < from ? w : 0));
  const slot = target >= from ? left + sum(ws.slice(from + 1, target + 1)) : sum(ws.slice(0, target));
  return { x, target, shifts, slot };
}

// The `tab.move` arguments that put the tab at `from` in place `target` (its new place counted
// from 1, as tab.move takes it), or null when it lands where it was.
export function moveArgs(order, from, target) {
  return target === from ? null : { id: order[from], index: target + 1 };
}
