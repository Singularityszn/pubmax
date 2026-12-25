import { describe, expect, it } from "vitest";

import {
  LATE_FOOD_RESULT_BANDS,
  sanitizeEvent,
} from "@/lib/analyticsEvents";

describe("what the sanitizer lets out of the device", () => {
  it("keeps the food band and drops everything that names a place", () => {
    for (const resultBand of LATE_FOOD_RESULT_BANDS) {
      expect(
        sanitizeEvent("late_food_viewed", {
          resultBand,
          venueId: "venue-1",
          terminalId: "kebab-1",
          area: "clapham-high-street",
          latitude: 51.46,
          longitude: -0.13,
        }),
      ).toEqual({ name: "late_food_viewed", props: { resultBand } });
    }
  });
});
