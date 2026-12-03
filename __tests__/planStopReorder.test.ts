import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { dropIndex, moveItem, reorderShifts, type StopSlot } from "@/lib/planStopReorder";

// Three cards, 100px tall with a 12px gap: tops 0, 112, 224.
const SLOTS: StopSlot[] = [
  { top: 0, height: 100 },
  { top: 112, height: 100 },
  { top: 224, height: 100 },
];

describe("dragging a stop card", () => {
  it("settles in the slot its middle is over", () => {
    expect(dropIndex(SLOTS, 2, 0)).toBe(2);
    expect(dropIndex(SLOTS, 2, -130)).toBe(1);
    expect(dropIndex(SLOTS, 2, -230)).toBe(0);
    expect(dropIndex(SLOTS, 0, 500)).toBe(2);
    expect(dropIndex(SLOTS, 0, -500)).toBe(0);
  });

  it("moves every card exactly as far as the dragged one is tall", () => {
    // Card 2 goes to the top: cards 0 and 1 each move down one card and a gap.
    expect(reorderShifts(SLOTS, 2, 0)).toEqual([112, 112, -224]);
    expect(reorderShifts(SLOTS, 0, 2)).toEqual([224, -112, -112]);
    expect(reorderShifts(SLOTS, 1, 1)).toEqual([0, 0, 0]);
  });

  it("measures cards of different heights instead of assuming one", () => {
    const tall: StopSlot[] = [
      { top: 0, height: 100 },
      { top: 112, height: 140 },
      { top: 264, height: 100 },
    ];
    // Moving the 100px card past the 140px card moves the tall one up by 112
    // and the small one down by 152.
    expect(reorderShifts(tall, 0, 1)).toEqual([152, -112, 0]);
  });

  it("moves an item without touching the input", () => {
    const input = ["a", "b", "c"];
    expect(moveItem(input, 2, 0)).toEqual(["c", "a", "b"]);
    expect(input).toEqual(["a", "b", "c"]);
    expect(moveItem(input, 1, 1)).toEqual(["a", "b", "c"]);
    expect(moveItem(input, 0, 9)).toEqual(["a", "b", "c"]);
  });
});

describe("generated stop orders", () => {
  it("preserves every stop and reverses each valid move without changing the input", () => {
    fc.assert(fc.property(
      fc.array(fc.string(), { minLength: 1, maxLength: 20 }), fc.nat(), fc.nat(),
      (items, source, target) => {
        const from = source % items.length;
        const to = target % items.length;
        const original = [...items];
        const moved = moveItem(items, from, to);
        expect(moved[to]).toBe(items[from]);
        expect(moved.toSorted()).toEqual(items.toSorted());
        expect(moveItem(moved, to, from)).toEqual(original);
        expect(items).toEqual(original);
      },
    ), { seed: 20261203, numRuns: 1000 });
  });

  it("packs variable-height cards in the same order as the saved route", () => {
    fc.assert(fc.property(
      fc.array(fc.integer({ min: 1, max: 500 }), { minLength: 1, maxLength: 20 }),
      fc.integer({ min: 0, max: 40 }), fc.nat(), fc.nat(),
      (heights, gap, source, target) => {
        let cursor = 0;
        const slots = heights.map((height) => {
          const slot = { top: cursor, height };
          cursor += height + gap;
          return slot;
        });
        const from = source % slots.length;
        const to = target % slots.length;
        const shifts = reorderShifts(slots, from, to);
        const order = moveItem(slots.map((_, index) => index), from, to);
        cursor = 0;
        for (const index of order) {
          expect(slots[index]!.top + shifts[index]!).toBe(cursor);
          cursor += slots[index]!.height + gap;
        }
        expect(dropIndex(slots, from, 0)).toBe(from);
      },
    ), { seed: 20261203, numRuns: 1000 });
  });
});
