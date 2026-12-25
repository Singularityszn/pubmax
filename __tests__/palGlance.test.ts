import { describe, expect, it } from "vitest";
import {
  cheapestGlanceReceipt,
} from "@/lib/palGlance";

describe("summary receipt dates", () => {
  it("never dates a price with an invalid or future read", () => {
    for (const read of [undefined, "not-a-date", "2026-10-14T12:00:00Z"]) {
      expect(cheapestGlanceReceipt({ name: "Arms", cheapestPrice: 4, walkMinutes: null, priceObservedAt: read })).toBe("On record");
    }
  });
});
