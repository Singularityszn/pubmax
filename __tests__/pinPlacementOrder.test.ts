import { createExpression } from "@maplibre/maplibre-gl-style-spec";
import { describe, expect, it } from "vitest";

import { pinSortKeyExpr, UK_BASE_SORT_KEY_EXPR } from "@/components/map/canvas/filters";

// MapLibre places the lowest key first, and a placed pin keeps its room.
function keyOf(expression: unknown, properties: Record<string, unknown>): number {
  const compiled = createExpression(expression, "layers.pin.layout.symbol-sort-key");
  if (compiled.result !== "success") throw new Error("Sort key did not compile");
  return compiled.value.evaluate({ zoom: 15 } as never, { type: 1, properties } as never) as number;
}

function expectQueue(expression: unknown, queue: Record<string, unknown>[]) {
  queue.reduce((before, properties) => {
    const key = keyOf(expression, properties);
    expect(key, JSON.stringify(properties)).toBeGreaterThan(before);
    return key;
  }, -1);
}

describe("which of two pins keeps its room", () => {
  it("goes by level, and by the shown price only inside a level", () => {
    expectQueue(pinSortKeyExpr("open"), [
      { id: "open", story: false, bucket: 2, figureGbp: 9 },
      { story: true, bucket: 0, figureGbp: 1.99 },
      { story: true, bucket: 2, figureGbp: 8 },
      { story: true, bucket: 3 },
      { story: false, bucket: 0, figureGbp: 1.99 },
      { story: false, bucket: 2, figureGbp: 6.85 },
      { story: false, bucket: 2 },
      { story: true, bucket: 0, estimated: true, estimateGbp: 2 },
      { story: false, bucket: 0, estimated: true, estimateGbp: 2 },
      { story: false, bucket: 0, estimated: true, estimateGbp: 5 },
      { story: false, bucket: 3 },
    ]);
  });

  it("follows the same rule for the pubs outside the listed cities", () => {
    expectQueue(UK_BASE_SORT_KEY_EXPR, [
      { listedPriceBucket: 0, listedPriceGbp: 1.99 },
      { listedPriceBucket: 2, listedPriceGbp: 6.85 },
      { estimateLabel: "£2.00", estimatePrice: 2 },
      { estimateLabel: "£5.00", estimatePrice: 5 },
      { estimatePrice: 2 },
    ]);
    // An estimate the pin does not show gives it no place.
    expect(keyOf(UK_BASE_SORT_KEY_EXPR, { estimatePrice: 2 })).toBe(keyOf(UK_BASE_SORT_KEY_EXPR, {}));
  });
});
