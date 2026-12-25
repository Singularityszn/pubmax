import { describe, expect, it } from "vitest";

import {
  MIN_PRICE_BAND_SAMPLE,
  priceBand,
  priceBandBasisFor,
  priceBandBucket,
  priceBandClass,
  priceBandThresholdsFor,
  priceBandThresholdsFrom,
  priceBandAreaAt,
  priceBandAreaForVenue,
} from "@/lib/priceBand";
import { buildPriceBandTable, readCityPintPrices } from "../scripts/build_price_bands.mjs";
import thresholdsTable from "@/public/data/price_bands/thresholds.json";

// Captain's law (2026-09-05): RED means expensive, YELLOW means affordable and
// average, GREEN means cheap. lib/priceBand.ts is the ONE rule, and this file
// holds the rule, the shipped table and the tokens to each other.

const ROOT = process.cwd();
const LONDON = { city: "london" } as const;

describe("the tercile rule", () => {
  it("cuts a sorted list into thirds at prices somebody pays, nothing interpolated", () => {
    const prices = Array.from({ length: 30 }, (_, i) => 3 + i * 0.1);
    const t = priceBandThresholdsFrom(prices);
    expect(t).not.toBeNull();
    // 30 rows: index floor(29/3) = 9 and floor(58/3) = 19.
    expect(t?.cheapMaxGbp).toBeCloseTo(3.9, 5);
    expect(t?.averageMaxGbp).toBeCloseTo(4.9, 5);
    expect(t?.sampleSize).toBe(30);
    expect(prices).toContain(t!.cheapMaxGbp);
  });

  it("answers null under the sample floor, so one row and an empty list cut nothing", () => {
    expect(priceBandThresholdsFrom([])).toBeNull();
    expect(priceBandThresholdsFrom([5.5])).toBeNull();
    expect(priceBandThresholdsFrom(Array(MIN_PRICE_BAND_SAMPLE - 1).fill(5))).toBeNull();
    expect(priceBandThresholdsFrom(Array(MIN_PRICE_BAND_SAMPLE).fill(5))).not.toBeNull();
  });
});

describe("the band a figure wears", () => {
  const { cheapMaxGbp, averageMaxGbp } = priceBandThresholdsFor(LONDON);

  it("puts a boundary price in the lower band and a penny more in the next", () => {
    expect(priceBand(cheapMaxGbp, LONDON)).toBe("cheap");
    expect(priceBand(cheapMaxGbp + 0.01, LONDON)).toBe("average");
    expect(priceBand(averageMaxGbp, LONDON)).toBe("average");
    expect(priceBand(averageMaxGbp + 0.01, LONDON)).toBe("expensive");
  });

  it("gives a pint above the London upper threshold the expensive bucket", () => {
    expect(priceBandBucket(averageMaxGbp, LONDON)).toBe(1);
    expect(priceBandBucket(averageMaxGbp + 0.01, LONDON)).toBe(2);
  });

  it("wears no band for no figure", () => {
    for (const value of [null, undefined, Number.NaN, 0, -3]) {
      expect(priceBand(value, LONDON)).toBeNull();
      expect(priceBandBucket(value, LONDON)).toBe(3);
      expect(priceBandClass(priceBand(value, LONDON))).toBe("");
    }
  });

  it("takes the dataset thresholds for a missing, unknown or thin area, and says so", () => {
    expect(priceBandBasisFor(undefined).basis).toBe("all");
    expect(priceBandBasisFor(null).basis).toBe("all");
    expect(priceBandBasisFor({ city: null }).basis).toBe("all");
    expect(priceBandBasisFor({ city: "atlantis" }).basis).toBe("all");
    expect(priceBandBasisFor(LONDON).basis).toBe("city");
    expect(priceBandBasisFor({ city: " London " }).basis).toBe("city");
    // A new collection can move any city across the sample floor.
    for (const [city, count] of Object.entries(thresholdsTable.sampleSizes)) {
      const hasLocalSample = count >= MIN_PRICE_BAND_SAMPLE;
      expect(priceBandBasisFor({ city }).basis, city).toBe(hasLocalSample ? "city" : "all");
      if (!hasLocalSample) {
        expect(priceBandThresholdsFor({ city }), city).toEqual(thresholdsTable.all);
        expect(priceBand(6.5, { city }), city).toBe(priceBand(6.5));
      }
    }
  });
});

describe("whose terciles a figure was cut against (F-21)", () => {
  // `basis` was returned and read by nothing, so a Manchester or Bristol figure
  // was coloured against London's £5.15/£6.15 and the note called them the
  // reader's own. Cities with enough recorded prices now use their own basis.
  const MANCHESTER_ID = "venue-mcr-abc12";
  const BASE_ID = "venue-uk-n251829660";
  const LONDON_ID = "venue-xjf3n0";

  // One place has one set of limits, whichever layer its pub comes from.
  const SOHO = { lat: 51.513, lng: -0.131 };
  const INVERNESS = { latitude: 57.478, longitude: -4.225 };

  it("reads a UK layer pub in the city whose map box holds it, as the key reads the view", () => {
    expect(priceBandAreaForVenue(BASE_ID, SOHO)).toEqual({ city: "london" });
    expect(priceBandAreaForVenue(BASE_ID, SOHO)).toEqual(priceBandAreaAt(SOHO.lat, SOHO.lng));
    expect(priceBandAreaForVenue(BASE_ID, INVERNESS)).toEqual({ city: null });
    // London's box ends at 0.35 east. The pub beyond it reads the whole dataset.
    expect(priceBandAreaForVenue(BASE_ID, { lat: 51.4, lng: 0.35 })).toEqual({ city: "london" });
    expect(priceBandAreaForVenue(BASE_ID, { lat: 51.4, lng: 0.351 })).toEqual({ city: null });
  });

  it("gives a UK layer pub no colour while its place is unknown", () => {
    // `venue-uk-…` carries no three-letter city prefix, so the old fallback
    // called every unpriced pub in the country London.
    expect(priceBand(4, priceBandAreaForVenue(BASE_ID))).toBeNull();
    expect(priceBandBucket(4, priceBandAreaForVenue(BASE_ID))).toBe(3);
    expect(priceBandAreaForVenue(LONDON_ID)).toEqual({ city: "london" });
    expect(priceBandAreaForVenue(MANCHESTER_ID)).toEqual({ city: "manchester" });
  });
});

describe("the shipped thresholds table", () => {
  it("is what the packs on disk cut to today, so a re-collection cannot leave it stale", async () => {
    const rebuilt = buildPriceBandTable(await readCityPintPrices(ROOT));
    expect(thresholdsTable).toEqual(rebuilt);
  });
});
