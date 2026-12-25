import { describe, expect, it } from "vitest";

import {
  getCityCapabilityProfile,
} from "@/lib/cityCapabilities";
import { listEnabledCities } from "@/lib/cities";

describe("city capability profiles", () => {
  it("describes non-London coverage without claiming prices are absent", () => {
    for (const city of listEnabledCities()) {
      if (city.id === "london") continue;
      const profile = getCityCapabilityProfile(city.id);
      expect(profile.prices.availability).toBe("unavailable");
      expect(profile.prices.asOf).toBeNull();
      expect(profile.prices.explanation).toBe(
        "Price coverage varies by place.",
      );
    }
  });
});
