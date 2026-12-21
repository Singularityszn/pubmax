import { afterEach, expect, it, vi } from "vitest";
import { publicPubDetails, searchPublicPubs } from "@/lib/chatgpt/data.server";
import { __resetCommunityPrices, resetCommunityPriceCategoryIndexMemo, submitMemoryCommunityPrice } from "@/lib/communityPriceStore";
import * as bundleReader from "@/lib/ukPriceBundle.server";
import * as updatesReader from "@/lib/priceUpdates.server";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

const id = "venue-133bdp8";
afterEach(() => { vi.restoreAllMocks(); });

it("uses a corroborated pint for the public route and keeps the pub menu separate", async () => {
  const report = { venueId: id, drinkCategory: "beer" as const, priceGbp: 5 };
  const now = Date.now() - 1_000;
  try {
    const menu = await publicPubDetails(id, false, "menu");
    submitMemoryCommunityPrice({ ...report, actor: "guest-a" }, now - 1);
    expect((await publicPubDetails(id, false))?.prices[0]?.priceGbp).toBe(6.2);
    submitMemoryCommunityPrice({ ...report, actor: "guest-b" }, now);
    resetCommunityPriceCategoryIndexMemo();
    expect((await publicPubDetails(id, false))?.prices[0]).toMatchObject({
      measure: "pint", priceGbp: 5, observedAt: new Date(now).toISOString(),
    });
    expect((await publicPubDetails(id, false, "menu"))?.prices).toEqual(menu?.prices);
  } finally {
    __resetCommunityPrices();
  }
});

it("returns the selected pint's name when a half pint has the same price", async () => {
  const pint: UkPriceBundleRow = {
    venueId: id, name: "Fox and Pheasant", category: "beer", priceGbp: 5,
    lane: "site-harvest", standing: "listed", sourceUrl: "https://pub.example/menu",
    publisher: "Pub menu", observedAt: "2026-11-22T12:00:00Z", basis: null, sampleSize: null,
    drinkLabel: "Lager pint", servingSize: "pint",
  };
  vi.spyOn(bundleReader, "ukPriceBundleRowsFor").mockResolvedValue({ status: "ready", rows: [
    { ...pint, drinkLabel: "Premium half", servingSize: "half pint" },
    { ...pint, drinkLabel: "Cheaper half", servingSize: "half pint", priceGbp: 2.5 },
    pint,
  ] });
  vi.spyOn(updatesReader, "venuePriceUpdatesFor").mockResolvedValue({ food: [], drink: [] });
  const pub = await publicPubDetails(id, false);
  expect(pub?.prices).toContainEqual(expect.objectContaining({ drink: "Lager pint", priceGbp: 5 }));
  expect(pub?.prices.some((price) => price.drink === "Premium half" || price.drink === "Cheaper half")).toBe(false);
});

it("returns the real Fox and Pheasant listing through details and search", async () => {
  const expected = {
    priceGbp: 6.2, observedAt: "2026-11-02",
    publisher: { label: "PubWatch UK", url: "https://pubwatchuk.co.uk/london/venue/london--the-fox-and-pheasant--w879574206" },
  };
  expect((await publicPubDetails(id, false))?.prices).toEqual(expect.arrayContaining([expect.objectContaining(expected)]));
  expect((await searchPublicPubs("Fox and Pheasant", 8)).find((pub) => pub.id === id)?.prices)
    .toEqual(expect.arrayContaining([expect.objectContaining(expected)]));
});
it("keeps a failed public price read distinct from an empty read", async () => {
  vi.spyOn(bundleReader, "ukPriceBundleRowsFor").mockResolvedValue({ status: "unavailable", rows: [] });
  vi.spyOn(updatesReader, "venuePriceUpdatesFor").mockResolvedValue(null);
  expect(await publicPubDetails(id, false)).toMatchObject({ priceReads: { bundle: "unavailable", updates: "unavailable" } });
});
it("uses a newer menu observation without exposing demo or unsafe publisher links", async () => {
  vi.spyOn(updatesReader, "venuePriceUpdatesFor").mockResolvedValue({ food: [], drink: [{
    venueKey: id, drinkName: "New lager", category: "beer", servingSize: "pint", priceGbp: 7,
    source: { label: "Pub menu", url: "https://pub.example/menu", licence: "Public facts" },
    observedAt: "2026-11-20T12:00:00Z", lane: "publisher",
  }, {
    venueKey: id, drinkName: "Demo lager", category: "beer", servingSize: "pint", priceGbp: 1,
    source: { label: "Demo", url: "https://pub.example/demo", licence: "Demo" },
    observedAt: "2026-11-21T12:00:00Z", lane: "demo",
  }, {
    venueKey: id, drinkName: "Unsafe link lager", category: "beer", servingSize: "pint", priceGbp: 8,
    source: { label: "Unsafe menu link", url: "https://user:password@pub.example/menu", licence: "Public facts" },
    observedAt: "2026-11-19T12:00:00Z", lane: "publisher",
  }] });
  const pub = await publicPubDetails(id, false);
  expect(pub?.prices[0]).toMatchObject({ drink: "New lager", priceGbp: 7, observedAt: "2026-11-20T12:00:00Z", publisher: { label: "Pub menu", url: "https://pub.example/menu" } });
  expect(pub?.prices.some((price) => price.drink === "Demo lager")).toBe(false);
  expect(pub?.prices.find((price) => price.drink === "Unsafe link lager")?.publisher).toEqual({ label: "Unsafe menu link", url: null });
});
it("keeps a model calculation date separate from source observations", async () => {
  vi.spyOn(bundleReader, "ukPriceBundleRowsFor").mockResolvedValue({ status: "ready", rows: [{
    venueId: id, name: "Fox and Pheasant", category: "beer", priceGbp: 6.73,
    lane: "estimate", standing: "estimate", sourceUrl: null, publisher: null,
    observedAt: "2026-10-05T23:53:08.357Z", basis: "regional_baseline:kensington-and-chelsea", sampleSize: 102,
  }] });
  vi.spyOn(updatesReader, "venuePriceUpdatesFor").mockResolvedValue({ food: [], drink: [] });
  expect((await publicPubDetails(id, false))?.prices).toContainEqual({
    drink: "Pint", priceGbp: 6.73, observedAt: null, computedAt: "2026-10-05T23:53:08.357Z", basis: "Typical prices in the region", status: "estimate", publisher: null,
  });
});
it("labels an undated listed pint as recorded, not as an estimate", async () => {
  vi.spyOn(bundleReader, "ukPriceBundleRowsFor").mockResolvedValue({ status: "ready", rows: [{
    venueId: id, name: "Fox and Pheasant", category: "beer", priceGbp: 5.9,
    lane: "site-harvest", standing: "listed", sourceUrl: "https://pub.example/menu",
    publisher: "Pub menu", observedAt: "", basis: null, sampleSize: null,
    drinkLabel: "Undated lager", servingSize: "pint",
  }] });
  vi.spyOn(updatesReader, "venuePriceUpdatesFor").mockResolvedValue({ food: [], drink: [] });
  expect((await publicPubDetails(id, false))?.prices).toContainEqual(expect.objectContaining({
    drink: "Undated lager", priceGbp: 5.9, status: "recorded",
    publisher: { label: "Pub menu", url: "https://pub.example/menu" },
  }));
});

it("returns a listed beer whose serving was not recorded", async () => {
  vi.spyOn(bundleReader, "ukPriceBundleRowsFor").mockResolvedValue({ status: "ready", rows: [{
    venueId: id, name: "Fox and Pheasant", category: "beer", priceGbp: 5,
    lane: "site-harvest", standing: "listed", sourceUrl: "https://pub.example/menu",
    publisher: "Pub menu", observedAt: "2026-11-22T12:00:00Z", basis: null, sampleSize: null,
    drinkLabel: "Amstel", servingSize: "unknown",
  }] });
  vi.spyOn(updatesReader, "venuePriceUpdatesFor").mockResolvedValue({ food: [], drink: [{
    venueKey: id, drinkName: "Amstel", category: "beer", servingSize: "unknown", priceGbp: 5,
    lane: "publisher", source: { label: "Pub menu", url: "https://pub.example/menu", licence: "Public facts" },
    observedAt: "2026-11-22T12:00:00Z",
  }] });
  const prices = (await publicPubDetails(id, false))?.prices ?? [];
  expect(prices).toContainEqual(expect.objectContaining({ drink: "Amstel", priceGbp: 5, status: "recorded" }));
  expect(prices.filter((price) => price.drink === "Amstel")).toHaveLength(1);
});
