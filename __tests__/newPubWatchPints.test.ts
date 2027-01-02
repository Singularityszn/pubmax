import { expect, it } from "vitest";
import { reviewListings } from "@/lib/reviewedListingRules.server";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { isListedMenuRow } from "@/lib/ukPriceBundle";

const listings = [
  ["venue-c1quxr", "london/venue/london--the-raglan--w219045183", "Guinness", 6.9],
  ["venue-uk-w365149560", "east-of-england/venue/colchester--the-playhouse--w365149560", "Lager", 4.1],
] as const;

it.each(listings)("adds the dated PubWatch pint for %s to its own pub only", async (id, path, drinkLabel, priceGbp) => {
  const { rows } = await ukPriceBundleRowsFor(id);
  const sourceUrl = "https://pubwatchuk.co.uk/" + path;
  const added = rows.filter((row) => row.sourceUrl === sourceUrl && row.observedAt === "2026-12-30");
  expect(added).toHaveLength(1);
  const price = added[0]!;
  expect(price).toMatchObject({
    venueId: id, publisher: "PubWatch UK", lane: "listing-site", standing: "listed",
    category: "beer", drinkLabel, priceGbp, servingSize: "Pint",
  });
  expect(isListedMenuRow(price)).toBe(true);
  if (!id.startsWith("venue-uk-")) {
    const rival = "venue-mcr-kfotkk";
    const check = await reviewListings(id, [price, { ...price, priceGbp: priceGbp + 1 }]);
    expect(check?.rows).toEqual([0]);
    expect((await reviewListings(rival, [{ ...price, venueId: rival }]))?.rows).not.toContain(0);
  }
});
