import { describe, expect, it } from "vitest";

import { messageVenuePriceLine } from "@/lib/messageAttachments";
import { priceStamp } from "@/lib/ogBrand";
import { formatZoneGbp } from "@/lib/zones";

describe("displayed GBP values", () => {
  it("retains each consumer's absent-price policy", () => {
    expect(formatZoneGbp(null)).toBe("–");
    expect(priceStamp(null)).toBeNull();
    expect(priceStamp(undefined)).toBeNull();
    expect(messageVenuePriceLine(null)).toBeNull();
    for (const value of [0, -1, NaN, Infinity]) {
      expect(priceStamp(value)).toBeNull();
      expect(messageVenuePriceLine(value)).toBeNull();
    }
  });
});
