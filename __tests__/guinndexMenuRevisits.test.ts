import { expect, it } from "vitest";

import { venueMenuNote } from "@/lib/menuTerms";
import { reviewListings } from "@/lib/reviewedListingRules.server";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";

it("explains what the Dungannon page read establishes on the menu", async () => {
  const id = "venue-uk-w684542220";
  const { rows } = await ukPriceBundleRowsFor(id);
  const pint = rows.find((row) => row.sourceUrl === "https://guinndex.co.uk/pub/forbes-bar-dungannon");
  if (!pint) throw new Error("The Forbes Bar listing is missing");
  expect(pint).toMatchObject({
    drinkLabel: "Guinness", priceGbp: 5.66, assumedPint: true, observedAt: "2026-12-31T18:10:06.535Z",
  });
  const reviewed = await reviewListings(id, [pint, { ...pint, observedAt: "2026-12-30" }]);
  expect(reviewed).toEqual({ rows: [0], guinnessReadOnly: true });
  const note = venueMenuNote(id);
  expect(note).not.toMatch(/guinndex|2026|december/i);
  expect(note).toContain("no report date or serving size");
  expect(note).toContain("assume a pint");
  expect(venueMenuNote("venue-uk-w326328749")).not.toBe(note);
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
