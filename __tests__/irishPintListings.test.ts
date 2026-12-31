import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { harvestSource, openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { iePriceRow } from "@/lib/iePriceRow";
import { isBeerPintBundleRow } from "@/lib/beerPintServing";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { encodeUkBaseListedPint, packUkBaseListedPints, readUkBaseListedPint } from "@/lib/ukBaseListedPrice.mjs";

const prices = readFileSync("data/ie_prices/batches/2026-12-31-irish-pint-listings.jsonl", "utf8")
  .trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);

it("preserves the directory's day, amount and pint on the Irish map", () => {
  expect(prices).toHaveLength(23);
  expect(new Set(prices.map((entry) => entry.venueId)).size).toBe(23);
  for (const entry of prices) {
    const row = iePriceRow(entry)!;
    expect(row).toMatchObject({
      lane: "listing-site", standing: "listed", observedAt: entry.observedAt, priceGbp: entry.priceEur,
      publisher: entry.host, sourceUrl: entry.sourceUrl, servingSize: "Pint",
    });
    expect(row.assumedPint).toBeFalsy();
    expect(isBeerPintBundleRow(row)).toBe(true);
    expect(basePubMenu(row.venueId, [row])).toMatchObject([{
      name: "Guinness", priceGbp: entry.priceEur,
      provenance: { source: entry.host, sourceUrl: entry.sourceUrl, licence: "Third-party price report" },
    }]);
  }
});

it("keeps the source in the selected pub detail and sends only the amount and date to the pin", () => {
  for (const entry of prices) {
    const row = iePriceRow(entry)!;
    const selected = currentBaseListedPint([row])!;
    expect(selected).toMatchObject({
      priceGbp: entry.priceEur, observedAt: entry.observedAt, publisher: entry.host,
      provenance: "third-party-reported", sourceUrl: entry.sourceUrl,
    });
    const cents = Math.round(selected.priceGbp * 100);
    const ref = row.venueId.slice("venue-ie-".length);
    const pin = encodeUkBaseListedPint(cents, selected.observedAt!);
    const pack = packUkBaseListedPints({ [ref]: pin });
    expect(readUkBaseListedPint(pack.listedPints[ref], pack.listedDays)).toEqual([cents, entry.observedAt]);
  }
});

it("keeps the pub's own menu attribution separate", () => {
  const row = iePriceRow(prices[0])!;
  const menu = { ...row, lane: "site-harvest" as const, publisher: "example.ie", sourceUrl: "https://example.ie/drinks" };
  expect(basePubMenu(row.venueId, [menu])).toMatchObject([{
    provenance: { source: menu.publisher, sourceUrl: menu.sourceUrl, licence: "Published menu price facts" },
  }]);
});

it("limits each listing to its public pub price page", () => {
  for (const entry of prices) {
    const id = String(entry.sourceType);
    const url = String(entry.sourceUrl);
    expect(harvestSource(id)).toMatchObject({ kind: "price-listing", firstParty: false });
    expect(openDataSourceUrl(id, url).href).toBe(url);
    for (const path of ["/", "/search", "/county/cavan", "/profile/test", "/api/pub/bar", url + "#reviews", url + "?other"]) {
      expect(() => openDataSourceUrl(id, path)).toThrow();
    }
  }
});

it("rejects false dates, sources and measures instead of turning them into operator prices", () => {
  for (const entry of prices) {
    for (const patch of [
      { sourceType: "official_menu" }, { host: "example.org" }, { sourceUrl: "https://example.org/pub/one" },
      { sourceUrl: "https://" + entry.host + "/profile/test" }, { currency: "GBP" }, { country: "GB" },
      { observedAt: null }, { observedAt: "2026-02-30" }, { observedAt: "2027-02-01" },
      { servingSize: "Half pint" }, { originalServing: "Bottle" }, { assumedPint: true }, { drinkLabel: "Lager" },
      { category: "wine" }, { priceEur: 0 }, { readAt: "not a date" }, { terms: "Members only" },
      { priceEur: 5.001 }, { priceGbp: entry.priceEur }, { confidence: "operator" }, { name: "" },
      { osmId: "node/99999999999" }, { venueId: "venue-ie-w99999999999" },
    ]) expect(iePriceRow({ ...entry, ...patch }), JSON.stringify(patch)).toBeNull();
  }
});
