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

  it("allows no network harvest of the archive publisher", () => {
    expect(() => permittedPintPricesSource()).toThrow();
    expect(() => openDataSourceUrl(PINT_PRICE_ARCHIVE.sourceId, "/")).toThrow();
    expect(hasRecordedHarvestPermission(PINT_PRICE_ARCHIVE.url)).toBe(false);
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
