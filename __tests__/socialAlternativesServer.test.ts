
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadSocialAlternatives } from "@/lib/socialAlternatives.server";
import { resetUkPriceBundleForTests } from "@/lib/ukPriceBundle.server";

afterEach(() => {
  vi.restoreAllMocks();
  resetUkPriceBundleForTests();
});

describe("Social alternatives from committed public packs", () => {
  it("offers the newest London pint menu fact and leaves Silver Fox's newer wine out", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-03T12:00:00Z"));
    const answer = await loadSocialAlternatives();
    expect(answer.priceRead).toBe("ready");
    expect(answer.prices.map((price) => price.venueId)).not.toContain("venue-uk-w770044829");
    expect(answer.prices[0]).toMatchObject({
      venueId: "venue-19mn6ss", name: "Small Beer", serving: "pint", priceGbp: 6.2,
      observedOn: "2026-10-23",
    });
  });
});
