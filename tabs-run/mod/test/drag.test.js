// Tests for drag.js, where a dragged tab is drawn and where it lands. Run from the mod folder: node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { DRAG_START, dragPlan, moveArgs } from "../drag.js";

test("a short move keeps the tab in its place: it follows the pointer, nothing else moves", () => {
  assert.deepEqual(dragPlan([100, 100, 100], 0, 40), { x: 40, target: 0, shifts: [0, 0, 0], slot: 0 });
});

test("once its right edge passes the middle of the next tab, that tab slides left by its width", () => {
  assert.deepEqual(dragPlan([100, 100, 100], 0, 60), { x: 60, target: 1, shifts: [0, -100, 0], slot: 100 });
  assert.deepEqual(dragPlan([100, 100, 100], 0, 160), { x: 160, target: 2, shifts: [0, -100, -100], slot: 200 });
});

test("dragged left, a tab it passes slides right by the dragged tab's width", () => {
  // The tab at 180 (120 wide), 70 px left: its left edge (110) is past the middle of the 80 px tab at 100 (140).
  assert.deepEqual(dragPlan([100, 80, 120], 2, -70), { x: 110, target: 1, shifts: [0, 120, 0], slot: 100 });
  // Not yet past the first tab's middle (50), then past it.
  assert.deepEqual(dragPlan([100, 80, 120], 2, -120), { x: 60, target: 1, shifts: [0, 120, 0], slot: 100 });
  assert.deepEqual(dragPlan([100, 80, 120], 2, -140), { x: 40, target: 0, shifts: [120, 120, 0], slot: 0 });
});

test("a narrow tab over a wide one swaps at the wide one's middle, not halfway along it", () => {
  assert.equal(dragPlan([50, 200], 0, 99).target, 0);
  assert.deepEqual(dragPlan([50, 200], 0, 101), { x: 101, target: 1, shifts: [0, -50], slot: 200 });
});

test("the tab stays within the row, however far the pointer goes", () => {
  assert.equal(dragPlan([100, 100], 0, -50).x, 0);
  assert.deepEqual(dragPlan([100, 100], 0, 500), { x: 100, target: 1, shifts: [0, -100], slot: 100 });
  assert.deepEqual(dragPlan([100], 0, 30), { x: 0, target: 0, shifts: [0], slot: 0 });
});

test("unknown widths (not laid out yet) count as 0 and move nothing", () => {
  assert.deepEqual(dragPlan([100, undefined, 100], 0, 0), { x: 0, target: 0, shifts: [0, 0, 0], slot: 0 });
});

test("tab.move gets the tab's new place counted from 1, and nothing when it lands where it was", () => {
  assert.deepEqual(moveArgs(["a", "b", "c"], 0, 2), { id: "a", index: 3 });
  assert.deepEqual(moveArgs(["a", "b", "c"], 2, 0), { id: "c", index: 1 });
  assert.equal(moveArgs(["a", "b", "c"], 1, 1), null);
});

test("a press becomes a drag after a few px, so a click still selects", () => {
  assert.ok(DRAG_START >= 3 && DRAG_START <= 8);
});
