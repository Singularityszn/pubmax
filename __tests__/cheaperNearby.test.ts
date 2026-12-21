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
import { cheaperListedPint } from "@/lib/cheaperListedPint";
import type { VenuePriceLane } from "@/lib/venuePriceLane";
import type { Venue } from "@/lib/venues";

const NOW = new Date("2026-12-05T18:00:00.000Z");

// Covent Garden. A kilometre north is 1/111.2 of a degree of latitude.
const HERE = { latitude: 51.5098, longitude: -0.1251 };

function venue(id: string, northKm: number, kind: Venue["kind"] = "pub"): Venue {
  return { id, name: `The ${id}`, kind, latitude: HERE.latitude + northKm / 111.2, longitude: HERE.longitude } as Venue;
}

function evidence(priceGbp: number): CheaperNearbyEvidence {
  return { priceGbp, source: "drinker report" };
}

function priced(prices: Record<string, number | null>) {
  return (v: Venue) => (prices[v.id] == null ? null : evidence(prices[v.id] as number));
}

describe("cheaperNearbyFor", () => {
  const harp = venue("harp", 0);

  it("compares the page's listed pint with recent, located pints at other pubs", () => {
    const row = { id: "here", name: "Here", priceGbp: 3, area: "Camden", on: "2026-12-01", at: [51.51, -0.1251] as [number, number] };
    const here = { ...HERE, id: row.id, name: row.name, priceGbp: 5 };
    const rows = [
      row, { ...row, id: "old", on: "2023-01-01" }, { ...row, id: "unknown", at: undefined },
      { ...row, id: "small", priceGbp: 4.81 }, { ...row, id: "missing", priceGbp: 0 },
    ];
    expect(cheaperListedPint(here, rows, "2026-12-05")).toBeNull();
    expect(cheaperListedPint(here, [...rows, { ...row, id: "other", priceGbp: 4.8 }], "2026-12-05"))
      .toMatchObject({ venueId: "other", evidence: { priceGbp: 4.8 } });
  });

  it("does not recommend a permanently closed pub", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T18:00:00Z"));
    const closed = venue("venue-1fabngq", 0.1);
    const open = venue("open", 0.3);
    expect(cheaperNearbyFor(harp, [harp, closed, open], priced({ harp: 6, [closed.id]: 2, open: 4 }))?.venueId).toBe("open");
  });

  it("names the closest pub that is strictly cheaper, not the cheapest one", () => {
    const pubs = [harp, venue("dearer", 0.1), venue("same", 0.2), venue("close", 0.7), venue("far", 1.2)];
    const answer = cheaperNearbyFor(harp, pubs, priced({ harp: 5.9, dearer: 6.4, same: 5.9, close: 5.2, far: 3.1 }));
    expect(answer?.venueId).toBe("close");
    expect(answer?.label).toBe("Cheaper nearby");
    expect(answer?.km).toBeCloseTo(0.7, 1);
    expect(answer?.evidence).toEqual(evidence(5.2));
  });

  it("compares listed wine only with the same named serving", () => {
    const small = venue("small", 0.1);
    const same = venue("same-serving", 0.3);
    const rows = new Map([
      [harp.id, { venueId: harp.id, category: "wine" as const, categoryLabel: "Wine", source: "listed-menu" as const, priceGbp: 6, drinkLabel: "Chenin Blanc", servingSize: "175ml" }],
      [small.id, { venueId: small.id, category: "wine" as const, categoryLabel: "Wine", source: "listed-menu" as const, priceGbp: 4, drinkLabel: "Pinot Grigio", servingSize: "125ml" }],
      [same.id, { venueId: same.id, category: "wine" as const, categoryLabel: "Wine", source: "listed-menu" as const, priceGbp: 5, drinkLabel: "Merlot", servingSize: "175ml" }],
    ]);
    const answer = cheaperNearbyFor(harp, [harp, small, same], laneEvidenceFor(rows, new Map(), null));
    expect(answer?.venueId).toBe(same.id);
    expect(answer?.evidence).toMatchObject({ drinkLabel: "Merlot", servingSize: "175ml" });
  });

  it("does not suggest a pub beyond walking range", () => {
    const answer = cheaperNearbyFor(harp, [harp, venue("far", CHEAPER_NEARBY_KM + 0.4)], priced({ harp: 5.9, far: 4.5 }));
    expect(answer).toBeNull();
  });

  it("does not suggest a small saving, even nearby", () => {
    expect(cheaperNearbyFor(harp, [harp, venue("cheap", 0.2)], priced({ harp: 2.49, cheap: 2.43 }))).toBeNull();
  });

  it("does not suggest a verified closed pub", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const closed = venue("venue-1fabngq", 0.2);
    expect(cheaperNearbyFor(harp, [harp, closed], priced({ harp: 5.9, [closed.id]: 4 }))).toBeNull();
    vi.useRealTimers();
  });

  it("compares nothing when this pub has no figure", () => {
    expect(cheaperNearbyFor(harp, [harp, venue("cheap", 0.3)], priced({ harp: null, cheap: 3 }))).toBeNull();
  });

  it("never names an unpriced pub, a bar, or a pub across the city", () => {
    const pubs = [harp, venue("unpriced", 0.1), venue("bar", 0.2, "bar"), venue("across-town", 12)];
    expect(cheaperNearbyFor(harp, pubs, priced({ harp: 5.9, unpriced: null, bar: 3, "across-town": 3 }))).toBeNull();
  });
});

describe("pintLaneEvidence", () => {
  it("names a drinker's pint and a published one with their sources", () => {
    expect(pintLaneEvidence({ lane: "contributor", contributorPrice: 4.8 })).toEqual({
      priceGbp: 4.8,
      source: "drinker report",
    });
    const listed: VenuePriceLane = {
      lane: "listed",
      listed: { priceGbp: 5.1, sourceUrl: "https://example.test/menu", observedAt: "2026-12-01", publisher: "The pub's menu" },
    };
    expect(pintLaneEvidence(listed)).toEqual({
      priceGbp: 5.1,
      source: "The pub's menu",
    });
  });

  it("names no figure that has not earned the map", () => {
    const unearned = [
      { lane: "provisional", provisionalPrice: 3, observedAt: "2026-12-04T18:00:00.000Z" },
      { lane: "estimate", estimate: { priceGbp: 3 } },
    ] as VenuePriceLane[];
    for (const lane of unearned) expect(pintLaneEvidence(lane)).toBeNull();
    expect(pintLaneEvidence(null)).toBeNull();
  });

  it("keeps a figure that carries no date", () => {
    const undated: VenuePriceLane = {
      lane: "listed",
      listed: { priceGbp: 5.1, sourceUrl: "https://example.test/menu", observedAt: "", publisher: "The pub's menu" },
    };
    expect(pintLaneEvidence(undated)).toEqual({ priceGbp: 5.1, source: "The pub's menu" });
  });
});

describe("lensCheaperEvidence", () => {
  it("names a lens figure's source and keeps one with no date", () => {
    const base = { venueId: "harp", category: "wine" as const, categoryLabel: "Wine", priceGbp: 7 };
    expect(lensCheaperEvidence({ ...base, source: "community", submittedAt: Date.parse("2026-12-04T18:00:00.000Z") })?.source)
      .toBe("drinker report");
    expect(lensCheaperEvidence({ ...base, source: "sourced-anchor" })).toEqual({ priceGbp: 7, source: "listed price" });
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
