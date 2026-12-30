import { expect, it } from "vitest";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { venueMenuForInspector } from "@/lib/venueMenu";
import { reviewListings } from "@/lib/reviewedListingRules.server";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";

it("recognises the printed £1.99 Greene King IPA pint without pricing the pin at the half-pint rate", async () => {
  const { rows } = await ukPriceBundleRowsFor("venue-uk-n291304778");
  const ipa = rows.filter((row) => row.drinkLabel === "Greene King IPA" &&
    row.sourceUrl === "https://chneau.github.io/spooners/?venue=5639");
  expect(ipa).toHaveLength(2);
  const half = ipa.filter((r) => r.servingSize === "Half pint");
  expect(half).toEqual([expect.objectContaining({ priceGbp: 1 })]);
  expect(currentBaseListedPint(half)).toBeNull();
  expect(currentBaseListedPint(ipa)).toMatchObject({ servingSize: "Pint", priceGbp: 1.99 });
  const guest = rows.filter((r) => r.drinkLabel === "Greene King - IPA (3.6%)");
  expect(guest).toHaveLength(2);
  expect(guest).toEqual(expect.arrayContaining([
    expect.objectContaining({ servingSize: "Half pint", priceGbp: 1.2 }),
    expect.objectContaining({ servingSize: "Pint", priceGbp: 2.4 }),
  ]));
  expect(currentBaseListedPint([...guest, ...ipa])?.priceGbp).toBe(1.99);
  expect(rows).toContainEqual(expect.objectContaining({
    drinkLabel: "Greene King - IPA", servingSize: "Third pint", priceGbp: 0.8,
  }));
});

it("uses the newer quote for each of three 200ml cans at The Bishop Blaize", async () => {
  const { rows } = await ukPriceBundleRowsFor("venue-mcr-1i5dod4");
  for (const flavour of ["Berry cherry limeade", "Strawberry 'Rita", "Lime 'rita"]) {
    expect(rows.filter((row) => row.drinkLabel === "BuzzBallz " + flavour)).toEqual([
      expect.objectContaining({
        sourceUrl: "https://pintchecker.co.uk/venue/1473", observedAt: "2026-12-27",
        priceGbp: 6, servingSize: "200ml can",
      }),
    ]);
  }
});

it("distinguishes a directory default from a printed pint and keeps like-priced brands separate", async () => {
  const tap = await ukPriceBundleRowsFor("venue-1ypdg15");
  expect(tap.rows).toContainEqual(expect.objectContaining({
    drinkLabel: "Guinness", priceGbp: 6.35, servingSize: "Pint", assumedPint: true,
    sourceUrl: "https://guinndex.co.uk/pub/millers-tap-uxbridge",
  }));
  const tapPint = tap.rows.find((row) => row.publisher === "Guinndex")!;
  const approved = await reviewListings(tapPint.venueId, [
    tapPint, { ...tapPint, assumedPint: undefined }, { ...tapPint, servingSize: "Half pint" },
  ]);
  expect(approved?.rows).toEqual([0]);
  expect(currentBaseListedPint([tapPint])?.priceGbp).toBe(6.35);
  expect(currentBaseListedPint([{ ...tapPint, priceGbp: 1.99 }])).toBeNull();
  const previous = await ukPriceBundleRowsFor("venue-uk-n259248888");
  expect(previous.rows).toContainEqual(expect.objectContaining({
    publisher: "Guinndex", priceGbp: 7.8, assumedPint: true,
  }));
  const alchemist = await ukPriceBundleRowsFor("venue-uk-n1707454487");
  for (const drinkLabel of ["Peroni", "Estrella"]) {
    const pint = alchemist.rows.find((r) => r.drinkLabel === drinkLabel && r.publisher === "The Pub Exchange");
    expect(pint).toMatchObject({ priceGbp: 6.5, servingSize: "Pint", observedAt: "2026-06-01" });
    expect(pint?.assumedPint).not.toBe(true);
  }
});

it("retains named glasses of the same size and colour from a PubWatch revisit", async () => {
  const { rows } = await ukPriceBundleRowsFor("venue-uk-n10847456174");
  for (const drinkLabel of ["Viognier-Grenache (Les Lauriers, Coteaux de Béziers)", "Baccolo Rosso (Cielo e Terra, Veneto)"]) {
    expect(rows).toContainEqual(expect.objectContaining({
      drinkLabel, priceGbp: 12, servingSize: "175ml", observedAt: "2026-12-15", category: "wine",
    }));
  }
});

it("keeps the former unspecified scores separate and readable only on the matching cans", async () => {
  const venue = { id: "venue-mcr-1i5dod4", prices: [] };
  const { rows } = await ukPriceBundleRowsFor(venue.id);
  const updates = venueDisplayMenuUpdates(rows);
  const menu = venueMenuForInspector(venue, updates);
  const previous = [
    ["BuzzBallz Berry cherry limeade", "drink-item-c4e01fb868761f18"],
    ["BuzzBallz Strawberry 'Rita", "drink-item-8cb6bc44d291b6a4"],
    ["BuzzBallz Lime 'rita", "drink-item-900e64a4c2912f84"],
  ] as const;
  for (const [name, id] of previous) {
    const current = menu.find((item) => item.name === name)!;
    expect(current.servingSize).toBe("200ml can");
    expect(current.previousRatings).toEqual([{ id, name }]);
    expect(menu.some((item) => item.id === id)).toBe(false);
  }
  expect(menu.filter((item) => item.previousRatings?.length)).toHaveLength(3);
  const can = updates.find((item) => item.drinkName === previous[0][0])!;
  const later = { ...can, priceGbp: 6.1, observedAt: "2026-12-30" };
  expect(venueMenuForInspector(venue, [later])[0]?.previousRatings).toEqual([
    { id: previous[0][1], name: can.drinkName },
  ]);
  const old = { ...can, servingSize: "Not stated", itemId: previous[0][1] };
  const both = venueMenuForInspector(venue, [can, old]);
  expect(both).toHaveLength(2);
  expect(both.every((item) => !item.previousRatings)).toBe(true);
  const changed = { ...can, source: { ...can.source, url: "https://pintchecker.co.uk/venue/1474" } };
  expect(venueMenuForInspector(venue, [changed])[0]?.previousRatings).toBeUndefined();
});
