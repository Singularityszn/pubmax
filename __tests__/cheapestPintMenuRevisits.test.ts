import { expect, it } from "vitest";
import { reviewListings } from "@/lib/reviewedListingRules.server";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";

it.each([
  ["bar-cahoots", "cahoots,-13-kingly-ct,-london,-england-w1b-5pw,-uk", 6.8],
  ["venue-mmdx19", "northcote-arms,-110-grove-green-rd,-london,-england-e10-6pl,-uk", 5.75],
] as const)("accepts the historical Guinness only at its reviewed pub %s", async (venueId, path, priceGbp) => {
  const sourceUrl = "https://www.cheapestpint.uk/pub/" + path;
  const { rows } = await ukPriceBundleRowsFor(venueId);
  const held = rows.find((entry) => entry.sourceUrl === sourceUrl);
  expect(held).toMatchObject({
    venueId, publisher: "Cheapest Pint", category: "beer", drinkLabel: "Guinness",
    priceGbp, servingSize: "Pint", observedAt: "2024-09-14",
  });
  if (!held) return;

  const other = venueId === "bar-cahoots" ? "venue-mmdx19" : "bar-cahoots";
  const review = await reviewListings(venueId, [
    held,
    { ...held, venueId: other },
    { ...held, sourceUrl: sourceUrl + "?another-branch" },
    { ...held, sourceUrl: "https://www.cheapestpint.uk/pub/cahoots,-5-kingly-street" },
    { ...held, servingSize: "Half pint" },
    { ...held, priceGbp: priceGbp + 0.5 },
    { ...held, observedAt: "2026-12-18" },
  ]);
  expect(review?.rows).toEqual([0]);
});
