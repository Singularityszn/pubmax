import { expect, it, vi } from "vitest";
import { listingServingFields } from "@/lib/bundleDrinkFields";
import { menuServingLabel } from "@/lib/menuServingLabel";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";
import * as bundle from "@/lib/ukPriceBundle.server";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { venueMenuForInspector } from "@/lib/venueMenu";
import { reviewListings } from "@/lib/reviewedListingRules.server";
import { branchMenuRows } from "@/lib/harvest/branchMenuListings";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { currentBaseListedPint, ukBasePriceRows } from "@/lib/ukBasePublishedPrices";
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
  for (const quote of [{ ...newer, drinkLabel: "BuzzBallz Berry Cherry Limeade" }, { ...newer, servingSize: "200ml Can" }]) {
    expect(basePubMenu("venue-uk-n1279869959", [quote])[0]?.previousRatings).toEqual(expected);
  }
  expect(basePubMenu("venue-uk-n1279869959", [{ ...newer, servingSize: "Bottle" }])[0]?.previousRatings).toBeUndefined();
});

it("preserves the original name and earlier score when an operator changes the case of the label", async () => {
  const venue = { id: "venue-mcr-1i5dod4", prices: [] };
  const { rows } = await ukPriceBundleRowsFor(venue.id);
  const original = rows.find((row) => row.drinkLabel === "BuzzBallz Berry cherry limeade")!;
  const operator = {
    ...original, lane: "site-harvest" as const, observedAt: "2026-12-30", priceGbp: 6.7,
    publisher: "menu.example.org", sourceUrl: "https://menu.example.org/bishop-blaize/",
    drinkLabel: "BuzzBallz Berry Cherry Limeade", servingSize: "200ml Can",
  };
  const older = { ...operator, observedAt: "2026-12-20", priceGbp: 6.9 };
  const other = { ...operator, drinkLabel: "Unrelated drink" };
  const expected = { name: operator.drinkLabel, priceGbp: 6.7, servingSize: "200ml Can",
    previousRatings: [{ id: "drink-item-c4e01fb868761f18", name: original.drinkLabel }] };
  const id = "drink-item-96f1b7dbbbe4e7bb";
  const oldId = expected.previousRatings[0]!.id;
  const check = (items: ReturnType<typeof basePubMenu>) => {
    expect(items.filter((d) => d.id === id)).toMatchObject([expected]);
    expect(items.some((d) => d.id === oldId)).toBe(false);
  };
  for (const held of [[original, operator, older, other], [other, older, operator, original]]) {
    const spy = vi.spyOn(bundle, "ukPriceBundleRowsByVenue").mockResolvedValue({
      status: "ready", byVenue: new Map([[venue.id, held]]),
    });
    try {
      const updates = await curatedVenuePriceUpdatesFor(venue);
      const city = venueMenuForInspector(venue, updates?.drink);
      check(city);
      const unrelated = city.find((item) => item.name === other.drinkLabel);
      expect(unrelated?.priceGbp).toBe(other.priceGbp);
      expect(unrelated?.previousRatings).toBeUndefined();
      check(basePubMenu("venue-uk-n1279869959", held));
    } finally {
      spy.mockRestore();
    }
  }
});

it("keeps the measured item and the prior score across the linked IDs and equivalent can labels", async () => {
  const id = "venue-uk-n1279869959";
  const city = { id: "venue-mcr-1i5dod4", prices: [] };
  const pub = { id, sourceName: "The Bishop Blaize", address: "", lat: 0, lng: 0, curatedVenueId: city.id };
  const { rows } = await ukPriceBundleRowsFor(city.id);
  const cans = rows.filter((row) => row.drinkLabel?.startsWith("BuzzBallz") && row.servingSize === "200ml can");
  expect(cans).toHaveLength(3);
  for (const can of cans) {
    const original = basePubMenu(id, [can])[0]!;
    const measured = { id: original.id, previousRatings: original.previousRatings };
    expect(measured.previousRatings).toHaveLength(1);
    for (const servingSize of ["200 ml can", "200ML CAN", "Can 20cl", "0.2 litre can"]) {
      const direct = { ...can, lane: "site-harvest" as const, servingSize, priceGbp: 6.7,
        sourceUrl: "https://menu.example.org/bishop-blaize/", publisher: "menu.example.org", observedAt: "2026-12-30" };
      const expected = { ...measured, priceGbp: 6.7, servingSize };
      const list = venueMenuForInspector(city, venueDisplayMenuUpdates([can, direct]));
      expect(list).toMatchObject([expected]);
      const joined = ukBasePriceRows(pub, (key) => key === id ? [{ ...direct, venueId: id }] : [can]);
      expect(basePubMenu(id, joined)).toMatchObject([expected]);
      for (const size of ["200ml bottle", "250ml can", "200ml", "2 x 200ml can"]) {
        const other = basePubMenu(id, [{ ...direct, servingSize: size, venueId: id }])[0];
        expect(other?.id).not.toBe(measured.id);
        expect(other?.previousRatings).toBeUndefined();
      }
    }
  }
});

it("keeps an assumed cider pint labelled in the drink menu and the basket", () => {
  const row = { drinkLabel: "Thatchers Gold Cider", servingSize: "Pint", assumedPint: true };
  const fields = listingServingFields(row, "other");
  expect(fields.assumedPint).toBe(true);
  expect(menuServingLabel("other", "Pint", row.drinkLabel, "Pintchecker", "menu", fields.assumedPint)).toBe("Pint (assumed)");
  expect(menuServingLabel("other", "Pint", row.drinkLabel, "Pintchecker", "basket", fields.assumedPint)).toBe("Pint, assumed");
  expect(listingServingFields({ servingSize: "Pint" }, "beer")).toEqual({ servingSize: "Pint" });
  expect(listingServingFields({ ...row, servingSize: "Bottle" }, "other")).toEqual({ servingSize: "Bottle" });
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
