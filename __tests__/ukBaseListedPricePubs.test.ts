import { describe, expect, it } from "vitest";

import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { basePubsWithLoggedPints, knownBasePints, pintsByBasePub } from "@/lib/loggedPints";
import { buildUkBasePubListModel } from "@/lib/mapVenueList";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { parseUkBaseShard, ukBasePubsForDrawableVenues, ukBasePubsToGeoJSON } from "@/lib/ukBasePubs";
import { packUkBaseListedPints, ukBaseListedPintsMatchShard } from "@/lib/ukBaseListedPrice.mjs";

describe("listed prices on UK base pubs", () => {
  it("paints a listed pint on its own base pin, however old", () => {
    const observedAt = new Date(Date.now() - 86_400_000).toISOString();
    const pubs = parseUkBaseShard({
      pubs: [["n42", "The Anchor", "", 49.9, -6.3, ""], ["n43", "The Bell", "", 49.91, -6.3, ""]],
      listedPints: { n42: [535, observedAt], n43: [475, "2024-01-01"] },
    });
    const [feature, old] = ukBasePubsToGeoJSON(pubs).features;
    expect(feature?.properties).toMatchObject({ listedPriceGbp: 5.35, listedPriceLabel: "£5.35" });
    expect(old?.properties).toMatchObject({ listedPriceGbp: 4.75, listedPriceLabel: "£4.75" });
    expect(ukBasePubsForDrawableVenues(pubs, new Set(), 5).map((pub) => pub.id)).toEqual(["venue-uk-n43"]);
  });
  it("paints the pint that drinkers logged in place of the listed one", () => {
    const [anchor] = parseUkBaseShard({ pubs: [["n42", "The Anchor", "", 49.9, -6.3, ""]], listedPints: { n42: [535, "2026-01-01"] } });
    const pubs = basePubsWithLoggedPints([anchor!], pintsByBasePub([{ venueId: anchor!.id, price: 4.49, observedAt: "2026-12-20T20:00:00Z", confirmed: true }], []));
    expect(ukBasePubsToGeoJSON(pubs).features[0]?.properties).toMatchObject({ listedPriceGbp: 4.49, listedPriceLabel: "£4.49" });
    expect(ukBasePubsForDrawableVenues(pubs, new Set(), 5)).toHaveLength(1);
    expect(buildUkBasePubListModel(pubs, [-6.3, 49.9]).rows[0]).toMatchObject({ priceLabel: "£4.49" });
  });
  it("puts an account's newer report over an estimate, and never over a listed pint", () => {
    const pubs = parseUkBaseShard({
      pubs: [["n42", "The Anchor", "", 49.9, -6.3, ""], ["n43", "The Bell", "", 49.91, -6.3, ""]],
      listedPints: { n42: [535, "2026-01-01"] },
    });
    const at = Date.parse("2026-12-21T20:00:00Z");
    const signal = { hasPintDrops: false, latestContributorPrice: null, accountPint: { priceGbp: 4.8, at } };
    const known = knownBasePints(new Map(pubs.map((pub) => [pub.id, signal])));
    const answer = [{ venueId: "venue-uk-n43", price: 5.1, observedAt: "2026-12-20T20:00:00.000Z" }];
    expect(basePubsWithLoggedPints(pubs, pintsByBasePub(answer, known)).map((pub) => pub.loggedPint)).toEqual([undefined, [480, "2026-12-21"]]);
    const confirmed = [{ ...answer[0]!, price: 4.49, confirmed: true as const }];
    expect(basePubsWithLoggedPints(pubs, pintsByBasePub(confirmed, known))[1]?.loggedPint).toEqual([449, "2026-12-20"]);
  });
  it("retains listed prices with empty or invalid dates through the shard", () => {
    for (const date of ["", "invalid", "2999-01-01"]) {
      const shard = { pubs: [["n42", "The Anchor", "", 49.9, -6.3, ""]], listedPints: { n42: [535, date] } };
      const pubs = parseUkBaseShard(shard);
      expect(pubs[0]?.listedPint).toEqual([535, date]);
      expect(ukBaseListedPintsMatchShard(shard.listedPints, shard.pubs)).toBe(true);
      expect(ukBasePubsToGeoJSON(pubs).features[0]?.properties?.listedPriceGbp).toBe(5.35);
    }
    expect(ukBaseListedPintsMatchShard({ n42: [-1, ""] }, [["n42"]])).toBe(false);
  });
  it("shows an Irish base pub listed price in euros without a UK band", () => {
    const pubs = parseUkBaseShard({
      pubs: [["r9", "The Brazen Head", "Bridge Street, Dublin", 53.34, -6.27, "", "ie"]],
      listedPints: { r9: [550, "2026-12-25"] },
    });
    expect(pubs[0]).toMatchObject({ id: "venue-ie-r9", currency: "EUR", listedPint: [550, "2026-12-25"] });
    const feature = ukBasePubsToGeoJSON(pubs).features[0];
    expect(feature?.properties).toMatchObject({ listedPriceLabel: "€5.50", listedPriceEur: 5.5 });
    expect(feature?.properties).not.toHaveProperty("listedPriceBucket");
    expect(feature?.properties).not.toHaveProperty("listedPriceGbp");
    expect(buildUkBasePubListModel(pubs, [-6.27, 53.34]).rows[0]).toMatchObject({ priceLabel: "€5.50", rankGbp: null });
    expect(ukBasePubsForDrawableVenues(pubs, new Set(), 6)).toEqual([]);
  });

  it("validates the listed pint the parser paints on an unnamed base pub", () => {
    const observedAt = new Date(Date.now() - 86_400_000).toISOString();
    const shard = {
      pubs: [["w254807250", "", "", 53.4, -3.0, "venue-liv-1ogjkah"]],
      listedPints: { w254807250: [520, observedAt] },
    };
    expect(parseUkBaseShard(shard)[0]).toMatchObject({ unnamed: true, listedPint: [520, observedAt] });
    expect(ukBaseListedPintsMatchShard(shard.listedPints, shard.pubs)).toBe(true);
    expect(ukBaseListedPintsMatchShard({ n99: [520, observedAt] }, shard.pubs)).toBe(false);
  });
});


it("uses unrecorded beer servings while retaining named non-pint measures", () => {
  const row: UkPriceBundleRow = { venueId: "venue-1137z1c", name: "The Lexington", category: "beer", priceGbp: 6, lane: "site-harvest", standing: "listed", sourceUrl: "https://example.com/menu", publisher: "Menu", observedAt: "2026-11-22", basis: null, sampleSize: null, drinkLabel: "Amstel", servingSize: "unknown" };
  expect(currentBaseListedPint([row])?.priceGbp).toBe(6);
  expect(currentBaseListedPint([{ ...row, servingSize: "pt" }])?.priceGbp).toBe(6);
  expect(currentBaseListedPint([{ ...row, servingSize: "1 pt" }])?.priceGbp).toBe(6);
  expect(currentBaseListedPint([{ ...row, drinkLabel: "Coffee Stout" }])?.priceGbp).toBe(6);
  for (const changes of [{ servingSize: "half" }, { servingSize: "2pt" }, { servingSize: "bottle" }, { drinkLabel: "Amstel can" }, { drinkLabel: "BELFAST COFFEE Bán Poitín, Cold Brew Coffee, Cream, Demerara, Nutmeg" }, { drinkLabel: "Coke" }, { drinkLabel: "Beer cocktail" }, { category: "wine" }]) {
    expect(currentBaseListedPint([{ ...row, ...changes } as UkPriceBundleRow])).toBeNull();
  }
});

it("preserves a named pint and does not promote an unnamed unknown serving", () => {
  const row: UkPriceBundleRow = { venueId: "venue-h5sxc9", name: "The Shacklewell Arms", category: "beer", priceGbp: 6.8, lane: "listing-site", standing: "listed", sourceUrl: "https://example.com/menu", publisher: "Menu", observedAt: "2026-11-24", basis: null, sampleSize: null, drinkLabel: "Red Stripe", servingSize: "Pint" };
  expect(currentBaseListedPint([row])?.priceGbp).toBe(6.8);
  expect(currentBaseListedPint([{ ...row, drinkLabel: undefined, servingSize: "unknown" }])).toBeNull();
  expect(currentBaseListedPint([{ ...row, drinkLabel: undefined, servingSize: "Pint" }])?.priceGbp).toBe(6.8);
  expect(currentBaseListedPint([{ ...row, drinkLabel: undefined, servingSize: undefined }])).toBeNull();
  expect(currentBaseListedPint([{ ...row, drinkLabel: "Cold River 5.1%", servingSize: undefined }])).toBeNull();
  expect(currentBaseListedPint([{ ...row, drinkLabel: "Cold River 5.1%", servingSize: "Pint" }])).toBeNull();
});

it("a shard that stores each day once reads the same pints as one that repeats it", () => {
  const pubs = [["n1", "The Anchor", "", 53.3, -6.2, "", "ie"], ["n2", "The Bell", "", 53.3, -6.3, "", "ie"], ["n3", "The Crown", "", 53.3, -6.4, "", "ie"]];
  const listedPints = { n1: [650, "2026-06-26"], n2: [195, "2026-03-20", "pint"], n3: [700, "2026-06-26"] } as Parameters<typeof packUkBaseListedPints>[0];
  const packed = packUkBaseListedPints(listedPints);
  expect(packed.listedDays).toEqual(["2026-03-20", "2026-06-26"]);
  expect(parseUkBaseShard({ pubs, ...packed })).toEqual(parseUkBaseShard({ pubs, listedPints }));
  expect(parseUkBaseShard({ pubs, ...packed, listedDays: [] }).every((pub) => !pub.listedPint)).toBe(true);

  // Give a frequent date a one-digit index even when it is the last day.
  const older = Object.fromEntries(Array.from({ length: 10 }, (_, i) =>
    [`w${i}`, [535, `2026-01-1${i}`] as [number, string]]));
  const manyDays = packUkBaseListedPints({ ...older, ...listedPints });
  expect(manyDays.listedDays[0]).toBe("2026-06-26");
  expect(parseUkBaseShard({ pubs, ...manyDays })).toEqual(parseUkBaseShard({ pubs, listedPints }));
});
