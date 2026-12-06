import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CHEAPER_NEARBY_KM,
  cheaperNearbyFor,
  laneEvidenceFor,
  lensCheaperEvidence,
  pintLaneEvidence,
  type CheaperNearbyEvidence,
} from "@/lib/cheaperNearby";
import { slimVenueToPin } from "@/lib/slimPins";
import type { VenuePriceLane } from "@/lib/venuePriceLane";
import type { Venue } from "@/lib/venues";

const NOW = new Date("2026-12-05T18:00:00.000Z");

// Covent Garden. A kilometre north is 1/111.2 of a degree of latitude.
const HERE = { latitude: 51.5098, longitude: -0.1251 };

function venue(id: string, northKm: number, kind: Venue["kind"] = "pub"): Venue {
  return { id, name: `The ${id}`, kind, latitude: HERE.latitude + northKm / 111.2, longitude: HERE.longitude } as Venue;
}

function evidence(priceGbp: number): CheaperNearbyEvidence {
  return { priceGbp, source: "drinker report", dated: "logged 2 days ago" };
}

function priced(prices: Record<string, number | null>) {
  return (v: Venue) => (prices[v.id] == null ? null : evidence(prices[v.id] as number));
}

describe("cheaperNearbyFor", () => {
  const harp = venue("harp", 0);

  it("names the closest pub that is strictly cheaper, not the cheapest one", () => {
    const pubs = [harp, venue("dearer", 0.1), venue("same", 0.2), venue("close", 0.7), venue("far", 1.2)];
    const answer = cheaperNearbyFor(harp, pubs, priced({ harp: 5.9, dearer: 6.4, same: 5.9, close: 5.2, far: 3.1 }));
    expect(answer?.venueId).toBe("close");
    expect(answer?.label).toBe("Cheaper nearby");
    expect(answer?.km).toBeCloseTo(0.7, 1);
    expect(answer?.evidence).toEqual(evidence(5.2));
  });

  it("calls a pub past the walk the cheapest closest one", () => {
    const answer = cheaperNearbyFor(harp, [harp, venue("far", CHEAPER_NEARBY_KM + 0.4)], priced({ harp: 5.9, far: 4.5 }));
    expect(answer?.label).toBe("Cheapest closest");
  });

  it("compares nothing when this pub has no dated figure", () => {
    expect(cheaperNearbyFor(harp, [harp, venue("cheap", 0.3)], priced({ harp: null, cheap: 3 }))).toBeNull();
  });

  it("never names an unpriced pub, a bar, or a pub across the city", () => {
    const pubs = [harp, venue("unpriced", 0.1), venue("bar", 0.2, "bar"), venue("across-town", 12)];
    expect(cheaperNearbyFor(harp, pubs, priced({ harp: 5.9, unpriced: null, bar: 3, "across-town": 3 }))).toBeNull();
  });
});

describe("pintLaneEvidence", () => {
  it("dates a drinker's pint and a published one with their sources", () => {
    expect(pintLaneEvidence({ lane: "contributor", contributorPrice: 4.8 }, "2026-12-03T18:00:00.000Z", NOW)).toEqual({
      priceGbp: 4.8,
      source: "drinker report",
      dated: expect.stringMatching(/^logged /),
    });
    const listed: VenuePriceLane = {
      lane: "listed",
      listed: { priceGbp: 5.1, sourceUrl: "https://example.test/menu", observedAt: "2026-12-01", publisher: "The pub's menu" },
    };
    expect(pintLaneEvidence(listed, null, NOW)).toEqual({
      priceGbp: 5.1,
      source: "The pub's menu",
      dated: expect.stringMatching(/read/),
    });
  });

  it("names no figure that has not earned the map", () => {
    const unearned = [
      { lane: "provisional", provisionalPrice: 3, observedAt: "2026-12-04T18:00:00.000Z" },
      { lane: "aged", agedPrice: 3, observedAt: "2026-01-04T18:00:00.000Z" },
      { lane: "estimate", estimate: { priceGbp: 3 } },
      { lane: "old", old: { priceGbp: 3, observedAt: "2025-01-04" } },
    ] as VenuePriceLane[];
    for (const lane of unearned) expect(pintLaneEvidence(lane, "2026-12-04T18:00:00.000Z", NOW)).toBeNull();
    expect(pintLaneEvidence(null, null, NOW)).toBeNull();
  });

  it("names no figure without a date", () => {
    expect(pintLaneEvidence({ lane: "contributor", contributorPrice: 4.8 }, null, NOW)).toBeNull();
  });
});

describe("lensCheaperEvidence", () => {
  it("dates a lens figure and refuses one with no date", () => {
    const base = { venueId: "harp", category: "wine" as const, categoryLabel: "Wine", priceGbp: 7 };
    expect(lensCheaperEvidence({ ...base, source: "community", submittedAt: Date.parse("2026-12-04T18:00:00.000Z") }, NOW)?.source)
      .toBe("drinker report");
    expect(lensCheaperEvidence({ ...base, source: "sourced-anchor" }, NOW)).toBeNull();
  });
});

describe("laneEvidenceFor", () => {
  afterEach(() => vi.useRealTimers());

  it("reads the selected favourite pint's price, as its pin prints it, not the pub's cheapest pint", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const pin = slimVenueToPin({
      id: "new-moon", name: "The New Moon", lat: 51.5, lng: -0.1, borough: "Camden",
      cheapestPrice: 4.2, cheapestPint: "Guinness", measure: "pint", priceSource: "Guinndex", priceObservedAt: "2026-11-20",
    });
    expect(laneEvidenceFor(null, new Map(), null)(pin)?.priceGbp).toBe(4.2);
    expect(laneEvidenceFor(null, new Map(), null, "guinness")(pin)).toMatchObject({ priceGbp: 4.2, source: "Guinndex" });
    expect(laneEvidenceFor(null, new Map(), null, "carling")(pin)).toBeNull();
  });
});
