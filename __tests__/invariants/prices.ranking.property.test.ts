// Cheapest lists, bands and comparators. Each property carries its label:
// PROVED (exhaustive over the stated domain, or checked against the code) or
// HELD (no counterexample in 2000 runs plus every real row).

import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { cheaperNearbyFor, CHEAPER_NEARBY_KM } from "@/lib/cheaperNearbyMatch";
import { buildCheapestHunt, huntCityPints, type HuntPint } from "@/lib/cheapestHunt";
import { cheapestPintPoints, topCheapestPintRows, type CheapestPintRow } from "@/lib/cheapestPintScope";
import { listEnabledCities } from "@/lib/cities";
import {
  COMMUNITY_PRICE_CORROBORATION_THRESHOLD, bestCorroboratedRow, countCorroborations, type CommunityPriceAgreementRow,
} from "@/lib/communityPrice";
import { haversineKm } from "@/lib/haversine";
import { filterVenuesByPriceBand } from "@/lib/mapPriceBandFilter";
import { pintPinBucket } from "@/lib/mapPinPrice";
import { mapPriceAreas } from "@/lib/mapPriceAreas";
import {
  PRICE_BANDS, priceBand, priceBandBucket, priceBandFromBucket, priceBandThresholdsFor, priceBandThresholdsFrom,
} from "@/lib/priceBand";
import { cheapestDrinkOfNewestReading, priceObservationSupersedes } from "@/lib/priceObservationDate";
import type { Venue } from "@/lib/venues";

import { comparatorFaults, hostileNumber, isoDay, pence, printSeed, realLondonVenues, realSlimRows, run, unicodeName } from "./pricesInvariantKit";

printSeed("prices.ranking");

const TODAY = "2026-12-28";
const NOW = Date.parse(`${TODAY}T12:00:00Z`);
const CITY_IDS = listEnabledCities().map((city) => city.id);
const cityId = fc.constantFrom(...CITY_IDS);
const price = pence.map((p) => p / 100);
const ascending = (values: readonly number[]) => values.every((value, index) => index === 0 || values[index - 1]! <= value);

// One pub stands in one city: the pub's number picks its city. Both lanes can hold the same pub.
const huntPint: fc.Arbitrary<HuntPint> = fc.record({
  pub: fc.integer({ min: 0, max: 7 }),
  pubName: unicodeName, placeName: fc.constant("Town"), priceGbp: price,
  publisher: fc.constant({ label: "Menu", url: "https://pub.example/menu" }), observedOn: isoDay,
  standing: fc.constantFrom("listed", "confirmed"), lane: fc.constantFrom("london-list", "uk-bundle"), mapHref: fc.constant("/map"),
}).map(({ pub, ...rest }) => ({ ...rest, venueId: `venue-uk-n${pub}`, cityId: CITY_IDS[pub % CITY_IDS.length]! })) as fc.Arbitrary<HuntPint>;

describe("cheapest hunt", () => {
  it("HELD: a city's pints are cheapest first, one per pub, and each pub keeps its own cheapest claim", async () => {
    await fc.assert(fc.property(fc.array(huntPint, { maxLength: 14 }), cityId, (pints, city) => {
      const list = huntCityPints(pints, city);
      expect(ascending(list.map((pint) => pint.priceGbp))).toBe(true);
      expect(new Set(list.map((pint) => pint.venueId)).size).toBe(list.length);
      for (const pint of list) {
        expect(pints).toContain(pint);
        expect(pint.priceGbp).toBe(Math.min(...pints.filter((other) => other.venueId === pint.venueId).map((other) => other.priceGbp)));
      }
    }), run);
  });

  it("HELD: the list does not depend on the order of the pints that came in", async () => {
    await fc.assert(fc.property(fc.array(huntPint, { maxLength: 10 }).chain((pints) => fc.tuple(fc.constant(pints), fc.shuffledSubarray(pints, { minLength: pints.length }))), cityId, ([pints, shuffled], city) => {
      const key = (pint: HuntPint) => `${pint.venueId}|${pint.priceGbp}|${pint.observedOn}|${pint.pubName}`;
      expect(huntCityPints(shuffled, city).map(key)).toEqual(huntCityPints(pints, city).map(key));
    }), run);
  });

  it("HELD: adding a pint never lowers a city's cheapest below the lower of the two, and a dearer pint leaves it alone", async () => {
    await fc.assert(fc.property(fc.array(huntPint, { maxLength: 10 }), huntPint, (pints, extra) => {
      const before = new Map(buildCheapestHunt(pints).cities.map((row) => [row.cityId, row.pint?.priceGbp ?? null]));
      const after = buildCheapestHunt([...pints, extra]);
      for (const row of after.cities) {
        const was = before.get(row.cityId) ?? null;
        const expected = row.cityId !== extra.cityId ? was : was === null ? extra.priceGbp : Math.min(was, extra.priceGbp);
        expect(row.pint?.priceGbp ?? null).toBe(expected);
      }
      const winners = after.cities.flatMap((row) => (row.pint ? [row.pint.priceGbp] : []));
      expect(after.britain?.priceGbp ?? null).toBe(winners.length ? Math.min(...winners) : null);
    }), run);
  });
});

describe("cheaper nearby", () => {
  type Pub = { id: string; name: string; kind: "pub"; latitude: number; longitude: number; pence: number | null };
  const pub: fc.Arbitrary<Pub> = fc.record({
    id: fc.integer({ min: 1, max: 12 }).map((n) => `venue-uk-n${n}`), name: unicodeName, kind: fc.constant("pub" as const),
    latitude: fc.double({ min: 53.34, max: 53.37, noNaN: true }), longitude: fc.double({ min: -6.28, max: -6.24, noNaN: true }),
    pence: fc.option(fc.integer({ min: 100, max: 1200 }), { nil: null }),
  });
  const evidence = (candidate: Pub) => (candidate.pence === null ? null : { priceGbp: candidate.pence / 100, source: "listed pint" });

  it("HELD: the answer is another priced pub, at least 20p cheaper, within 1.5 km, and no closer pub qualifies", async () => {
    await fc.assert(fc.property(pub, fc.uniqueArray(pub, { selector: (p) => p.id, maxLength: 8 }), (here, others) => {
      const answer = cheaperNearbyFor(here, others, evidence);
      const km = (other: Pub) => haversineKm([here.longitude, here.latitude], [other.longitude, other.latitude]);
      const qualifies = others.filter((other) => other.id !== here.id && here.pence !== null && other.pence !== null
        && here.pence - other.pence >= 20 && km(other) <= CHEAPER_NEARBY_KM);
      if (answer === null) {
        expect(qualifies).toEqual([]);
        return;
      }
      const chosen = others.find((other) => other.id === answer.venueId)!;
      expect(qualifies).toContain(chosen);
      expect(answer.evidence.priceGbp).toBe(chosen.pence! / 100);
      expect(km(chosen)).toBe(Math.min(...qualifies.map(km)));
    }), run);
  });
});

describe("cheapest pint list", () => {
  const row: fc.Arbitrary<CheapestPintRow> = fc.record({
    id: fc.integer({ min: 1, max: 9 }).map((n) => `venue-${n}`), name: unicodeName, area: fc.constant("Camden"), priceGbp: price,
    on: fc.oneof(isoDay, fc.constantFrom(TODAY, "2025-12-28", "2025-12-27", "2026-12-29", "not a day")),
    at: fc.option(fc.constant([51.5, -0.1] as [number, number]), { nil: undefined }),
  }) as fc.Arbitrary<CheapestPintRow>;
  const rows = fc.uniqueArray(row, { selector: (r) => r.id, maxLength: 9 }).map((list) => [...list].sort((a, b) => a.priceGbp - b.priceGbp));

  it("HELD: the short list keeps the cheapest row and then only rows with a newer day, in the same order", async () => {
    await fc.assert(fc.property(rows, (list) => {
      const top = topCheapestPintRows(list);
      expect(top[0]).toBe(list[0]);
      expect(top.every((kept, index) => index === 0 || kept.on > top[index - 1]!.on)).toBe(true);
      expect(list.filter((candidate) => top.includes(candidate))).toEqual(top);
      expect(ascending(top.map((kept) => kept.priceGbp))).toBe(true);
    }), run);
  });

  it("HELD: the points are cheapest first, one per pub, placed, and read in the last 12 months", async () => {
    await fc.assert(fc.property(rows, fc.uniqueArray(row, { selector: (r) => r.id, maxLength: 4 }), (list, live) => {
      const pack = { cityId: "london" as const, cityName: "London", rows: list, noPrices: false };
      const points = cheapestPintPoints(pack, TODAY, { rows: live.map((r) => ({ ...r, on: TODAY })), unplaced: [] });
      expect(ascending(points.map((point) => point.cheapestPrice as number))).toBe(true);
      expect(new Set(points.map((point) => point.id)).size).toBe(points.length);
      for (const point of points) {
        expect(point.priceObservedAt! >= "2025-12-28" && point.priceObservedAt! <= TODAY).toBe(true);
        const liveRow = live.find((r) => r.id === point.id);
        expect(point.cheapestPrice).toBe((liveRow ?? list.find((r) => r.id === point.id))!.priceGbp);
      }
    }), run);
  });

  it("HELD: the areas a zoomed-out map lists are cheapest first and keep every priced pub once", async () => {
    const point = fc.record({
      lat: fc.double({ min: 50, max: 58, noNaN: true }), lng: fc.double({ min: -6, max: 1.5, noNaN: true }),
      pint: fc.option(fc.record({ area: fc.constantFrom("Newport", "Leeds", "Bath", "Ayr"), pence: fc.integer({ min: 150, max: 900 }), priced: fc.integer({ min: 1, max: 40 }) }), { nil: undefined }),
    });
    await fc.assert(fc.property(fc.array(point, { maxLength: 12 }), (points) => {
      const areas = mapPriceAreas(points as never);
      expect(ascending(areas.map((area) => area.pence))).toBe(true);
      expect(areas.reduce((sum, area) => sum + area.priced, 0)).toBe(points.reduce((sum, p) => sum + (p.pint?.priced ?? 0), 0));
      if (areas.length) expect(areas[0]!.pence).toBe(Math.min(...points.flatMap((p) => (p.pint ? [p.pint.pence] : []))));
    }), run);
  });
});

describe("price bands", () => {
  const area = fc.constantFrom(undefined, null, { city: "london" }, { city: "manchester" }, { city: "birmingham" }, { city: null }, { city: "atlantis" }, { unplaced: true as const });

  it("PROVED: every whole price from 0.01 to 30.00 is in exactly one band, in every area, and the band never falls as the price rises", () => {
    const areas = [undefined, { city: null }, { city: "atlantis" }, ...CITY_IDS.map((city) => ({ city }))];
    for (const where of areas) {
      const { cheapMaxGbp, averageMaxGbp } = priceBandThresholdsFor(where);
      expect(cheapMaxGbp).toBeLessThanOrEqual(averageMaxGbp);
      let last = 0;
      for (let minor = 1; minor <= 3000; minor += 1) {
        const value = minor / 100;
        const bucket = priceBandBucket(value, where);
        const band = priceBand(value, where);
        if (bucket < last || bucket > 2 || band !== (PRICE_BANDS as readonly string[])[bucket] || priceBandFromBucket(bucket) !== band) throw new Error(`${value} in ${JSON.stringify(where)}: bucket ${bucket}, band ${band}`);
        if ((value <= cheapMaxGbp) !== (bucket === 0) || (value > averageMaxGbp) !== (bucket === 2)) throw new Error(`${value} is on the wrong side of a limit`);
        last = bucket;
      }
    }
  });

  it("HELD: a figure that is not a positive amount, or a pub with no place, has no band and no colour", async () => {
    await fc.assert(fc.property(fc.oneof(hostileNumber, fc.constant(null), fc.constant(undefined)), area, (value, where) => {
      const band = priceBand(value, where);
      const real = typeof value === "number" && Number.isFinite(value) && value > 0 && !(where && "unplaced" in where);
      expect(band === null).toBe(!real);
      expect(priceBandBucket(value, where)).toBe(band === null ? 3 : PRICE_BANDS.indexOf(band));
    }), run);
  });

  it("HELD: the limits cut from a list are two of its own prices, in order, and do not depend on the list's order", async () => {
    await fc.assert(fc.property(fc.array(hostileNumber, { maxLength: 60 }), fc.integer({ min: 0, max: 40 }), (prices, minSample) => {
      const limits = priceBandThresholdsFrom(prices, minSample);
      const real = prices.filter((value) => Number.isFinite(value) && value > 0);
      expect(limits === null).toBe(real.length < Math.max(1, minSample));
      if (!limits) return;
      expect(real).toContain(limits.cheapMaxGbp);
      expect(real).toContain(limits.averageMaxGbp);
      expect(limits.cheapMaxGbp).toBeLessThanOrEqual(limits.averageMaxGbp);
      expect(limits.sampleSize).toBe(real.length);
      expect(priceBandThresholdsFrom([...prices].reverse(), minSample)).toEqual(limits);
      const cheap = real.filter((value) => value <= limits.cheapMaxGbp).length;
      expect(cheap).toBeGreaterThanOrEqual(Math.floor((real.length - 1) / 3) + 1);
    }), run);
  });

  it("HELD: the three band chips split the priced pubs with no pub in two bands and no unpriced pub in any", async () => {
    const venue = fc.record({ id: fc.uuid(), bucket: fc.constantFrom(0, 1, 2, 3, Number.NaN, -1, 4) });
    await fc.assert(fc.property(fc.array(venue, { maxLength: 30 }), (list) => {
      const venues = list as unknown as Venue[];
      const bucketFor = (candidate: Venue) => (candidate as unknown as { bucket: number }).bucket;
      const chips = PRICE_BANDS.map((band) => filterVenuesByPriceBand(venues, band, bucketFor));
      expect(filterVenuesByPriceBand(venues, "all", bucketFor)).toBe(venues);
      expect(chips.flat().length).toBe(new Set(chips.flat()).size);
      expect(new Set(chips.flat())).toEqual(new Set(venues.filter((candidate) => [0, 1, 2].includes(bucketFor(candidate)))));
    }), run);
  });

  it("HELD: the chips split every real London venue by the colour of its own pin, and an unpriced venue is in none", () => {
    const venues = realLondonVenues(NOW);
    expect(venues.length).toBeGreaterThan(1500);
    const bucketFor = (venue: Venue) => pintPinBucket(venue, undefined);
    const chips = PRICE_BANDS.map((band) => filterVenuesByPriceBand(venues, band, bucketFor));
    expect(chips.flat().length).toBe(new Set(chips.flat()).size);
    const priced = venues.filter((venue) => bucketFor(venue) !== 3);
    expect(chips.flat().length).toBe(priced.length);
    expect(priced.length).toBeGreaterThan(700);
    for (const [index, chip] of chips.entries()) {
      for (const venue of chip) {
        expect(venue.cheapestPrice, venue.id).not.toBeNull();
        expect(priceBandBucket(venue.cheapestPrice, { city: "london" }), venue.id).toBe(venue.priceBand ?? index);
      }
    }
    for (const venue of venues) if (venue.cheapestPrice === null) expect(bucketFor(venue), venue.id).toBe(3);
  });
});

describe("the London list and the slim index never invent a price", () => {
  it("HELD: every real London venue's cheapest price is the price of one of its own rows, and is a positive amount", () => {
    let priced = 0;
    for (const venue of realLondonVenues(NOW)) {
      if (venue.cheapestPrice === null) continue;
      priced += 1;
      expect(Number.isFinite(venue.cheapestPrice) && venue.cheapestPrice > 0, venue.id).toBe(true);
      expect(venue.prices.some((row) => row.price_gbp === venue.cheapestPrice), venue.id).toBe(true);
    }
    expect(priced).toBeGreaterThan(700);
  });

  it("HELD: the slim index holds no duplicate venue and no price that is not a positive whole number of pence", () => {
    const rows = realSlimRows();
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    for (const row of rows) {
      if (row.cheapestPrice === null || row.cheapestPrice === undefined) continue;
      expect(Number.isFinite(row.cheapestPrice) && row.cheapestPrice > 0, row.id).toBe(true);
      expect(Math.abs(row.cheapestPrice * 100 - Math.round(row.cheapestPrice * 100)), row.id).toBeLessThan(1e-6);
    }
  });
});

describe("which of two prices stands", () => {
  const observation = fc.record({ observedAt: fc.oneof(isoDay, fc.constantFrom(TODAY, "2027-06-01", "", "never", null, undefined)), priceGbp: price });

  it("HELD: one price never supersedes itself, two prices never supersede each other, and three never go round in a ring", async () => {
    await fc.assert(fc.property(observation, observation, observation, (a, b, c) => {
      expect(priceObservationSupersedes(a, a, NOW)).toBe(false);
      expect(priceObservationSupersedes(a, b, NOW) && priceObservationSupersedes(b, a, NOW)).toBe(false);
      if (priceObservationSupersedes(a, b, NOW) && priceObservationSupersedes(b, c, NOW)) expect(priceObservationSupersedes(a, c, NOW)).toBe(true);
      const order = (left: typeof a, right: typeof a) => (priceObservationSupersedes(left, right, NOW) ? 1 : priceObservationSupersedes(right, left, NOW) ? -1 : 0);
      expect(comparatorFaults([a, b, c], order)).toBeNull();
    }), run);
  });

  // On a full tie of day and price between two drinks, the NAME follows row order. That case is in prices.counterexamples.
  it("HELD: the cheapest drink of the newest reading is one of the rows, keeps one price per drink, and its price does not depend on row order", async () => {
    const drink = fc.record({ drink: fc.constantFrom("Guinness", "Carling", "Peroni"), observedAt: fc.constantFrom("2026-12-01", "2026-11-01", "2026-10-01", "2027-06-01", ""), priceGbp: price });
    await fc.assert(fc.property(fc.array(drink, { maxLength: 8 }), (rows) => {
      const pick = (list: readonly { drink: string; observedAt: string; priceGbp: number }[]) => cheapestDrinkOfNewestReading(list, (row) => row.drink, (row) => row, NOW);
      const best = pick(rows);
      expect(best === undefined).toBe(rows.length === 0);
      if (!best) return;
      expect(rows).toContain(best);
      const reversed = pick([...rows].reverse())!;
      expect([reversed.observedAt, reversed.priceGbp]).toEqual([best.observedAt, best.priceGbp]);
      // No cheaper duplicate of the same drink sets the figure: the kept price for a drink is its newest, then its dearest.
      for (const row of rows) if (row.drink === best.drink) expect(priceObservationSupersedes(row, best, NOW)).toBe(false);
      // A dearer price for another drink never lowers the answer.
      const dearer = { drink: "Extra", observedAt: best.observedAt, priceGbp: best.priceGbp + 1 };
      expect(pick([...rows, dearer])!.priceGbp).toBe(best.priceGbp);
    }), run);
  });
});

describe("community agreement", () => {
  const report = fc.record({
    drinkCategory: fc.constantFrom("beer", "wine"), priceGbp: fc.oneof(price, fc.integer({ min: 380, max: 520 }).map((p) => p / 100), fc.constant(Number.NaN)),
    submittedAt: fc.integer({ min: NOW - 10_000_000, max: NOW }), actor: fc.constantFrom("a", "b", "c", "pub:venue-1", null),
  }) as fc.Arbitrary<CommunityPriceAgreementRow>;

  // Domain: every report has its own millisecond, none later than now. Two reports in one millisecond are in prices.counterexamples.
  it("HELD: the map candidate's count is the count the sheet gives the same row, and a corroborated row beats a lone newer one", async () => {
    await fc.assert(fc.property(fc.uniqueArray(report, { selector: (row) => row.submittedAt, maxLength: 9 }), (rows) => {
      const best = bestCorroboratedRow(rows, NOW);
      const pricedRows = rows.filter((row) => Number.isFinite(row.priceGbp));
      expect(best === null).toBe(pricedRows.length === 0);
      if (!best) return;
      expect(rows).toContain(best.row);
      expect(best.corroborations).toBe(countCorroborations(rows, best.row));
      const counts = pricedRows.map((row) => countCorroborations(rows, row));
      const anyCorroborated = counts.some((count) => count >= COMMUNITY_PRICE_CORROBORATION_THRESHOLD);
      expect(best.corroborations >= COMMUNITY_PRICE_CORROBORATION_THRESHOLD).toBe(anyCorroborated);
      expect(bestCorroboratedRow([...rows].reverse(), NOW)?.row).toBe(best.row);
    }), run);
  });

  it("HELD: one account never corroborates itself, however many times it reports", async () => {
    await fc.assert(fc.property(fc.array(price, { minLength: 1, maxLength: 8 }), fc.constantFrom("a", null), (prices, actor) => {
      const rows = prices.map((priceGbp, index) => ({ drinkCategory: "beer" as const, priceGbp, submittedAt: NOW - index, actor }));
      expect(bestCorroboratedRow(rows, NOW)!.corroborations).toBe(1);
    }), run);
  });
});
