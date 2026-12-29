import { describe, expect, it } from "vitest";
import { archiveListings, PINT_PRICE_ARCHIVE } from "@/lib/harvest/pintPriceArchive";
import { hasRecordedHarvestPermission, openDataSourceUrl } from "@/lib/harvest/sourcePolicy";
import { permittedPintPricesSource } from "../scripts/refresh_pint_price_observations.mjs";
import { addListingSiteRows } from "../scripts/build_uk_price_bundle.mjs";
import { ownReadingKey } from "../scripts/lib/ownReadings.mjs";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";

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

  it("keeps the Old George's other named beer on the menu when only Guinness has a report date", () => {
    const id = "venue-uk-n3200310812";
    const rows = archiveListings([{
      osmId: "node/3200310812", name: "The Old George", postcode: "NE1 1EZ", lat: 54.9713633, lng: -1.6128381,
    }]);
    const dated = {
      listing: { sourceId: "guinness-map-uk", publisher: "The Guinness Map" },
      rows: [{
        venueId: id, venueName: "The Old George", drinkLabel: "Guinness", category: "beer", servingSize: "Pint",
        priceGbp: 3, observedAt: "2026-05-28T17:38:28.879Z",
        sourceUrl: "https://www.theguinnessmap.com/guinness-reviews/old-george-inn-newcastle-upon-tyne",
      }],
    };
    const publish = (pinnedKeys: Set<string>, archive = rows, packs = [dated]) => {
      const result: UkPriceBundleRow[] = [];
      addListingSiteRows([{ listing: PINT_PRICE_ARCHIVE, rows: archive }, ...packs], {
        owners: new Map(), servedRefs: new Set(["n3200310812"]), pinnedKeys,
        report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 },
        push: row => result.push(row),
      });
      return result;
    };
    const menu = publish(new Set());
    expect(menu).toMatchObject([
      { publisher: "The Guinness Map", drinkLabel: "Guinness", priceGbp: 3 },
      { publisher: "Pint Prices", drinkLabel: "MORETTI", priceGbp: 2.5, menuOnly: true, observedAt: "2026-07-03T23:10:47+00:00" },
    ]);
    expect(menu[1]?.servingSize).toBeUndefined();
    expect(currentBaseListedPint(menu)?.priceGbp).toBe(3);
    expect(publish(new Set([ownReadingKey(id, "beer")]))).toHaveLength(1);
    expect(publish(new Set(), rows.map((row) => ({ ...row })))).toHaveLength(1);

    const other = {
      listing: { sourceId: "pint-tracker-ni", publisher: "Pint Tracker" },
      rows: dated.rows.map((row) => ({ ...row, sourceUrl: "https://www.pinttracker.com/pubs/belfast" })),
    };
    for (const packs of [[dated, other], [other, dated], [dated, other, dated]]) {
      const result = publish(new Set(), rows, packs);
      expect(result.map((row) => row.publisher)).toEqual(packs.map((pack) => pack.listing.publisher));
    }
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
