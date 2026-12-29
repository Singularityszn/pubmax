import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { dropIndex, moveItem, reorderShifts } from "@/lib/planStopReorder";

// Three cards, 100px tall with a 12px gap: tops 0, 112, 224.

describe("generated stop orders", () => {
  it("preserves every stop and reverses each valid move without changing the input", async () => {
    await fc.assert(fc.property(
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

  it("packs variable-height cards in the same order as the saved route", async () => {
    await fc.assert(fc.property(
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
