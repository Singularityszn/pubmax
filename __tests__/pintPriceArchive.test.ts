import { describe, expect, it } from "vitest";
import { archiveListings, PINT_PRICE_ARCHIVE } from "@/lib/harvest/pintPriceArchive";
import { hasRecordedHarvestPermission, openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { permittedPintPricesSource } from "../scripts/refresh_pint_price_observations.mjs";
import { addListingSiteRows } from "../scripts/build_uk_price_bundle.mjs";
import { ownReadingKey } from "../scripts/lib/ownReadings.mjs";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

const pub = { osmId: "way/240043312", name: "Anglesey Arms", postcode: "LL55 1SG", lat: 53.1396835, lng: -4.2783703 };

describe("reviewed individual pint archive", () => {
  it("reads only the matched pub, retaining the original date without inventing a size", () => {
    const rows = archiveListings([pub]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      venueId: "venue-uk-w240043312", drinkLabel: "WREXHAM LAGER", priceGbp: 5,
      dateBasis: "read", observedAt: "2026-07-03T23:10:47+00:00",
    });
    expect(rows[0]).not.toHaveProperty("servingSize");
    for (const update of [{ name: "Different pub" }, { postcode: "LL55 1SE" }, { lat: 53.15 }, { osmId: "way/35" }]) {
      expect(archiveListings([{ ...pub, ...update }])).toEqual([]);
    }
  });

  it("keeps the July archive offline under the separate live collection permission", () => {
    const live = permittedPintPricesSource();
    expect(live.id).toBe("pint-prices-com");
    expect(live.id).not.toBe(PINT_PRICE_ARCHIVE.sourceId);
    expect(() => permittedPintPricesSource({ ...live, id: PINT_PRICE_ARCHIVE.sourceId })).toThrow();
    expect(() => permittedPintPricesSource({ ...live, url: "https://example.com/" })).toThrow();
    expect(() => openDataSourceUrl(PINT_PRICE_ARCHIVE.sourceId, "/")).toThrow();
    expect(hasRecordedHarvestPermission(live.url)).toBe(true);
    expect(hasRecordedHarvestPermission(live.url + "add-your-local")).toBe(false);
  });

  it("uses a read-dated entry only when no pint has priority", () => {
    const rows = archiveListings([pub]);
    const published = (pinnedKeys: Set<string>, candidates = rows) => {
      const result: UkPriceBundleRow[] = [];
      addListingSiteRows([{ listing: PINT_PRICE_ARCHIVE, rows: candidates }], {
        owners: new Map(), servedRefs: new Set(["w240043312"]), pinnedKeys,
        report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 },
        push: r => result.push(r),
      });
      return result;
    };
    expect(published(new Set(), rows.map(r => ({ ...r, priceGbp: 2.12 })))).toEqual([]);
    expect(published(new Set())).toMatchObject([{ standing: "listed", publisher: "Pint Prices", priceGbp: 5 }]);
    expect(published(new Set([ownReadingKey("venue-uk-w240043312", "beer")]))).toEqual([]);
  });
});

it("binds the reviewed Nottingham bar once and respects the current pin owner", () => {
  const bar = {
    osmId: "way/252425014", name: "The Blind Rabbit", postcode: "NG1 2GB",
    kind: "bar", amenity: "bar", address: "9, Weekday Cross, Nottingham, NG1 2GB",
    lat: 52.9515094, lng: -1.1456872,
  };
  const rows = archiveListings([], [bar]);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    venueId: "venue-uk-w252425014", drinkLabel: "MAHOU", priceGbp: 3.95,
    observedAt: "2026-07-03T23:10:47+00:00", dateBasis: "read",
  });
  expect(rows[0]).not.toHaveProperty("servingSize");
  for (const change of [
    { kind: "restaurant" }, { amenity: "pub" }, { name: "Rabbit" }, { osmId: "way/1" },
    { address: "19, Weekday Cross, Nottingham, NG1 2GB" }, { postcode: "NG1 2GA" }, { lat: 52.96 },
  ]) expect(archiveListings([], [{ ...bar, ...change }])).toEqual([]);
  expect(archiveListings([bar])).toEqual([]);
  expect(archiveListings([], [bar, bar])).toEqual([]);
  expect(archiveListings([bar], [bar])).toEqual([]);
  const publish = (pinnedKeys: Set<string>) => {
    const result: UkPriceBundleRow[] = [];
    addListingSiteRows([{ listing: PINT_PRICE_ARCHIVE, rows }], {
      owners: new Map([["w252425014", "venue-previous"]]), servedRefs: new Set(["w252425014"]),
      venueAliases: { "venue-previous": "venue-current" }, pinnedKeys,
      report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 },
      push: row => result.push(row),
    });
    return result;
  };
  expect(publish(new Set())).toMatchObject([{ venueId: "venue-current", priceGbp: 3.95 }]);
  expect(publish(new Set([ownReadingKey("venue-current", "beer")]))).toEqual([]);
});
