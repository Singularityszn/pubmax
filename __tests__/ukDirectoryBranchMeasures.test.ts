import { expect, it } from "vitest";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { venueMenuForInspector } from "@/lib/venueMenu";
import { reviewListings } from "@/lib/reviewedListingRules.server";
import { branchMenuRows } from "@/lib/harvest/branchMenuListings";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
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

it("keeps prior scores on the linked map pub as well as the city menu", async () => {
  const id = "venue-mcr-1i5dod4";
  const { rows } = await ukPriceBundleRowsFor(id);
  const selected = venueMenuForInspector({ id, prices: [] }, venueDisplayMenuUpdates(rows));
  const expected = selected.filter((drink) => drink.previousRatings?.length);
  expect(expected).toHaveLength(3);
  const base = basePubMenu("venue-uk-n1279869959", rows);
  for (const drink of expected) {
    expect(base.find((d) => d.id === drink.id)?.previousRatings).toEqual(drink.previousRatings);
  }
  expect(basePubMenu("venue-uk-n1", rows).every((d) => !d.previousRatings)).toBe(true);
});

it("recognises a later operator price for the same rated can without moving the earlier score", async () => {
  const id = "venue-mcr-1i5dod4";
  const { rows } = await ukPriceBundleRowsFor(id);
  const can = rows.find((d) => d.drinkLabel === "BuzzBallz Berry cherry limeade")!;
  const newer = { ...can, lane: "site-harvest" as const, observedAt: "2026-12-30", priceGbp: 6.7,
    publisher: "menu.example.org", sourceUrl: "https://menu.example.org/bishop-blaize/" };
  const menu = venueMenuForInspector({ id, prices: [] }, venueDisplayMenuUpdates([can, newer]));
  const expected = [{ id: "drink-item-c4e01fb868761f18", name: can.drinkLabel }];
  expect(menu).toHaveLength(1);
  expect(menu[0]?.priceGbp).toBe(6.7);
  expect(menu[0]?.previousRatings).toEqual(expected);
  expect(basePubMenu("venue-uk-n1279869959", [newer])[0]?.previousRatings).toEqual(expected);
  expect(basePubMenu("venue-uk-n1279869959", [{ ...newer, servingSize: "Bottle" }])[0]?.previousRatings).toBeUndefined();
});

it("retains the earlier score when another verified receipt supplies the same can", () => {
  const venue = { id: "venue-mcr-1i5dod4", prices: [] };
  const label = "BuzzBallz Berry cherry limeade";
  const name = "The Bishop Blaize";
  const product = { category: "cocktail", drinkLabel: label, servingSize: "Not stated", printedPortion: "Standard" };
  const observedAt = "2026-12-29";
  const sourceId = "spooners-uk";
  const pricesAt = (pence: number) => branchMenuRows({
    sourceId, source: "Spooners", currency: "GBP", readAt: observedAt,
    sourceUrl: "https://chneau.github.io/spooners/data.json", sourceSha256: "a".repeat(64),
    products: [product], branches: [{
      venueRef: 1473, venueId: venue.id, venueName: name, publisherName: name, postcode: "M32 0SF",
      observedAt, prices: [0, 620],
    }],
    standardPackages: { 0: { label, description: "13.5% ABV 200ml can, 2.7 units", prices: { 1473: pence } } },
  }, sourceId);
  expect(pricesAt(500)[0]?.servingSize).toBe("Not stated");
  const [price] = pricesAt(620);
  expect(price?.servingSize).toBe("200ml can");
  const receipt = {
    ...price!, category: "cocktail", lane: "listing-site", standing: "listed",
    name, publisher: "Spooners", basis: null, sampleSize: null,
  } as const;
  const updates = venueDisplayMenuUpdates([receipt]);
  expect(basePubMenu("venue-uk-n1279869959", [receipt])[0]?.previousRatings)
    .toEqual([{ id: "drink-item-c4e01fb868761f18", name: label }]);
  const [item] = venueMenuForInspector(venue, updates);
  expect(item?.priceGbp).toBe(6.2);
  expect(item?.previousRatings).toEqual([{ id: "drink-item-c4e01fb868761f18", name: label }]);
});
