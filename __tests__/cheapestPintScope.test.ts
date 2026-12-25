import { describe, expect, it } from "vitest";

import {
  cheapestPintPoints,
  topCheapestPintRows,
  type CheapestPintPack,
  type CheapestPintRow,
} from "@/lib/cheapestPintScope";
import { livePintsToday } from "@/lib/goldenPint";
import { londonDayKey } from "@/lib/londonHour";
import { rankNearMe } from "@/lib/nearMeAnswer";
import type { Venue } from "@/lib/venues";

const TODAY = "2026-12-06";
const HERE = { lat: 51.5, lng: -0.1 };
// One degree of latitude is about 111 km.
const north = (km: number): [number, number] => [HERE.lat + km / 111.2, HERE.lng];

function row(id: string, priceGbp: number, at?: [number, number], on = "2026-11-01"): CheapestPintRow {
  return { id, name: `The ${id}`, area: "Camden", priceGbp, on, ...(at ? { at } : {}) };
}

function pack(rows: CheapestPintRow[]): CheapestPintPack {
  return { cityId: "london", cityName: "London", rows, noPrices: false };
}

describe("cheapestPintPoints", () => {
  it("leaves out a price that is no longer recent", () => {
    const city = pack([row("old", 1, north(0.2), "2025-12-05"), row("far", 2, north(12))]);
    expect(cheapestPintPoints(city, TODAY).map((point) => point.id)).toEqual(["far"]);
  });
});

describe("livePintsToday", () => {
  it("lets no single drinker's log, and no older day, reach the crown", () => {
    const now = Date.parse("2026-12-06T19:00:00Z");
    const pub = (id: string, name = id) => ({ id, name, kind: "pub", latitude: 51.5, longitude: -0.1, primaryBorough: "Camden" }) as unknown as Venue;
    const signals = new Map([
      ["confirmed", { latestContributorPrice: 4, latestContributorAt: now, pintTrust: "confirmed" as const }],
      ["once", { latestContributorPrice: 3, latestContributorAt: now, pintTrust: "logged-once" as const }],
      ["alone", { latestContributorPrice: 2, latestContributorAt: now, communityCorroborated: false }],
      ["agreed", { latestContributorPrice: 4.5, latestContributorAt: now, communityCorroborated: true }],
      ["yesterday", { latestContributorPrice: 1, latestContributorAt: now - 26 * 3_600_000, pintTrust: "confirmed" as const }],
      ["elsewhere", { latestContributorPrice: 3.5, latestContributorAt: now, pintTrust: "corroborated" as const }],
      ["members", { latestContributorPrice: 1.2, latestContributorAt: now, pintTrust: "confirmed" as const }],
      ["elsewhere-once", { latestContributorPrice: 1.5, latestContributorAt: now, pintTrust: "logged-once" as const }],
    ]);
    const pubs = [...["confirmed", "once", "alone", "agreed", "yesterday"].map((id) => pub(id)), pub("members", "The Three Tuns (LSE Student Union)")];
    const live = livePintsToday(pubs, signals, londonDayKey(now));
    expect(live.rows.map((row) => [row.id, row.priceGbp])).toEqual([["confirmed", 4], ["agreed", 4.5]]);
    expect(live.unplaced).toEqual([{ id: "elsewhere", priceGbp: 3.5 }]);
  });
});

describe("the Near me sheet", () => {
  it("ranks cheapest first, and the nearer pub on a tie", () => {
    const rows = [row("far", 2, north(12)), row("nowhere", 2.5), row("b", 3.4, north(0.8)), row("a", 3.4, north(0.3)), row("c", 4, north(0.2)), row("d", 5, north(0.6))];
    const sheet = rankNearMe(HERE.lat, HERE.lng, cheapestPintPoints(pack(rows)));
    expect(sheet.scope).toBe("walkable");
    expect(sheet.cards.map((card) => card.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("prints the live figure for a pub whose pint was confirmed today", () => {
    const rows = [row("a", 3.4, north(0.3)), row("b", 4, north(0.5)), row("c", 5, north(0.6))];
    const live = { rows: [row("a", 6, north(0.3), TODAY)], unplaced: [{ id: "c", priceGbp: 3.8 }] };
    const sheet = rankNearMe(HERE.lat, HERE.lng, cheapestPintPoints(pack(rows), TODAY, live));
    expect(sheet.cards.map((card) => [card.id, card.cheapestPrice])).toEqual([["c", 3.8], ["b", 4], ["a", 6]]);
  });
});

describe("topCheapestPintRows", () => {
  it("keeps the rows a city answer reads, so the short pack and the full pack agree", () => {
    const rows = [
      row("a", 2, north(0.1), "2025-12-06"),
      row("b", 3, north(0.1), "2026-11-01"),
      row("c", 4, north(0.1), TODAY),
      row("d", 5, north(0.1), TODAY),
    ];
    expect(topCheapestPintRows(rows).map((kept) => kept.id)).toEqual(["a", "b", "c"]);
    expect(cheapestPintPoints(pack(topCheapestPintRows(rows)), "2026-12-07")[0]?.id).toBe("b");
    for (const today of [TODAY, "2026-12-07", "2027-11-02", "2027-12-07"]) {
      expect(cheapestPintPoints(pack(topCheapestPintRows(rows)), today)[0]).toEqual(cheapestPintPoints(pack(rows), today)[0]);
    }
  });
});
