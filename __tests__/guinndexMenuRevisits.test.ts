import { expect, it } from "vitest";

import { reviewListings } from "@/lib/reviewedListingRules.server";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";

it("shows a dated Guinness observation only on its own reviewed London menu", async () => {
  for (const [id, slug] of [
    ["venue-14vp9id", "the-iron-horse-sidcup"], ["venue-1rlon1q", "the-toucan-london"],
    ["venue-1ho4ruu", "the-crown-london-poplar"], ["venue-hbtda7", "lord-wargrave-london"],
    ["venue-253zqn", "the-tap-on-the-line-kew-richmond"],
  ] as const) {
    const sourceUrl = "https://guinndex.co.uk/pub/" + slug;
    const prices = await ukPriceBundleRowsFor(id);
    const row = prices.rows.find((price) => price.sourceUrl === sourceUrl);
    expect(row, id).toBeDefined();
    if (!row) continue;
    const reviewed = await reviewListings(id, [
      row, { ...row, sourceUrl: "https://guinndex.co.uk/pub/another-branch" },
      { ...row, venueId: "different" }, { ...row, servingSize: "Half pint" },
      { ...row, priceGbp: row.priceGbp + 0.2 }, { ...row, observedAt: "2026-12-26T00:00:00Z" },
    ]);
    expect(reviewed?.rows, id).toEqual([0]);
    expect(reviewed?.guinnessReadOnly).toBeUndefined();
  }
});
