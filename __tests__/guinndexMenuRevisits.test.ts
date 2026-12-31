import { expect, it } from "vitest";

import { menuServingLabel } from "@/lib/menuServingLabel";
import { venueMenuNote } from "@/lib/menuTerms";
import { reviewListings } from "@/lib/reviewedListingRules.server";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";

it("keeps the Dungannon retrieval timestamp internal and labels the pint assumption on the drink", async () => {
  const id = "venue-uk-w684542220";
  const { rows } = await ukPriceBundleRowsFor(id);
  const pint = rows.find((row) => row.sourceUrl === "https://guinndex.co.uk/pub/forbes-bar-dungannon");
  if (!pint) throw new Error("The Forbes Bar listing is missing");
  expect(pint).toMatchObject({
    drinkLabel: "Guinness", priceGbp: 5.66, assumedPint: true, observedAt: "2026-12-31T18:10:06.535Z",
  });
  const reviewed = await reviewListings(id, [pint, { ...pint, observedAt: "2026-12-30" }]);
  expect(reviewed).toEqual({ rows: [0], guinnessReadOnly: true });
  expect(menuServingLabel(pint.category, pint.servingSize ?? null, pint.drinkLabel, pint.publisher, "menu", pint.assumedPint, id))
    .toBe("Pint (assumed)");
  expect(venueMenuNote(id)).toBeNull();
});

it("drops the page-read flag if a dated pint displaces the Dungannon listing", async () => {
  const id = "venue-uk-w684542220";
  const { rows } = await ukPriceBundleRowsFor(id);
  const pint = rows.find((row) => row.publisher === "Guinndex");
  if (!pint) throw new Error("The Forbes Bar listing is missing");
  const later = { ...pint, priceGbp: 5.8, observedAt: "2027-01-02", publisher: "PubWatch UK" };
  expect(await reviewListings(id, [later])).toEqual({ rows: [] });
  expect(await reviewListings(id, [{ ...pint, priceGbp: 5.8 }])).toEqual({ rows: [] });
  expect(await reviewListings(id, [later, pint])).toEqual({ rows: [1], guinnessReadOnly: true });
});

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
