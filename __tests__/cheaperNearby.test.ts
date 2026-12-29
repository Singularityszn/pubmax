import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cheaperNearbyFor,
  laneEvidenceFor,
  pintLaneEvidence,
  type CheaperNearbyEvidence,
} from "@/lib/cheaperNearby";
import { slimVenueToPin } from "@/lib/slimPins";
import { cheaperListedPint, findCheaperListedPint } from "@/lib/cheaperListedPint";
import { londonDayKey } from "@/lib/londonHour";
import * as basePubs from "@/lib/ukBasePubsNear";
import type { UkBasePub } from "@/lib/ukBasePubs";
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

  it("finds a saving of at least 20 cents or pence only in the starting pub's currency", async () => {
    const read = vi.spyOn(basePubs, "readBasePubsNear");
    const day = londonDayKey(Date.now());
    try {
      await fc.assert(fc.asyncProperty(fc.boolean(), fc.integer({ min: 300, max: 1200 }), fc.constantFrom(19, 20, 21),
        async (irish, amount, saving) => {
          const here = { id: irish ? "venue-ie-n1" : "venue-uk-n1", name: "Here", latitude: 54.11, longitude: -6.32, priceGbp: amount / 100 };
          const pub = (euro: boolean, lat: number, price: number): UkBasePub => ({
            id: euro ? "venue-ie-n2" : "venue-uk-n2", name: "Nearby", kind: "pub", address: "", curatedVenueId: "",
            lat, lng: here.longitude, listedPint: [price, day], ...(euro ? { currency: "EUR" } : {}),
          });
          const local = pub(irish, 54.111, amount - saving);
          read.mockResolvedValueOnce([pub(!irish, 54.1105, amount - 100), local]);
          const match = await findCheaperListedPint(here);
          if (saving < 20) expect(match).toBeNull();
          else expect(match).toMatchObject({ venueId: local.id, evidence: { priceGbp: (amount - saving) / 100 } });
        }));
    } finally {
      read.mockRestore();
    }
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

  it("does not suggest a verified closed pub", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const closed = venue("venue-1fabngq", 0.2);
    expect(cheaperNearbyFor(harp, [harp, closed], priced({ harp: 5.9, [closed.id]: 4 }))).toBeNull();
    vi.useRealTimers();
  });
});

describe("pintLaneEvidence", () => {
  it("names no figure that has not earned the map", () => {
    const unearned = [
      { lane: "provisional", provisionalPrice: 3, observedAt: "2026-12-04T18:00:00.000Z" },
      { lane: "estimate", estimate: { priceGbp: 3 } },
    ] as VenuePriceLane[];
    for (const lane of unearned) expect(pintLaneEvidence(lane)).toBeNull();
    expect(pintLaneEvidence(null)).toBeNull();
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
