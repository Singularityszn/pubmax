import { describe, expect, it } from "vitest";

import {
  CHEAPEST_NEAR_KM,
  cheapestPintAnswer,
  cheapestPintLead,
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

describe("cheapestPintAnswer", () => {
  const rows = [row("far", 2, north(12)), row("nowhere", 2.5), row("close", 3.4, north(0.8)), row("closer", 4.1, north(0.2))];

  it("answers for the whole city when no location is shared", () => {
    expect(cheapestPintAnswer(pack(rows), null, TODAY)).toMatchObject({ scope: "city", golden: false, row: { id: "far" } });
  });

  it("answers for the pints inside the near radius when a location is shared", () => {
    expect(cheapestPintAnswer(pack(rows), HERE, TODAY)).toMatchObject({ scope: "near", row: { id: "close" } });
  });

  it("never calls a pub with no point near", () => {
    const answer = cheapestPintAnswer(pack([row("nowhere", 1), row("close", 3, north(0.8))]), HERE, TODAY);
    expect(answer).toMatchObject({ scope: "near", row: { id: "close" } });
  });

  it("falls back to the city, and says so, when no pint is inside the radius", () => {
    const city = pack([
      row("old", 1, north(0.2), "2025-12-05"),
      row("far", 2, north(CHEAPEST_NEAR_KM + 0.1)),
    ]);
    const answer = cheapestPintAnswer(city, HERE, TODAY);
    expect(answer).toMatchObject({ scope: "city", row: { id: "far" } });
    expect(cheapestPintLead(answer!, "London")).toBe("Cheapest pint in London");
    expect(cheapestPintPoints(city, TODAY).map((point) => point.id)).toEqual(["far"]);
  });

  it("crowns a price dated today only inside its own scope", () => {
    const dated = [row("far", 2, north(12), TODAY), row("close", 3.4, north(0.8)), row("closer", 4.1, north(0.2), TODAY)];
    const near = cheapestPintAnswer(pack(dated), HERE, TODAY);
    expect(near).toMatchObject({ scope: "near", golden: true, row: { id: "closer" } });
    expect(cheapestPintLead(near!, "London")).toBe("Golden Pint · cheapest pint priced today near you");
    expect(cheapestPintAnswer(pack(dated), null, TODAY)).toMatchObject({ scope: "city", golden: true, row: { id: "far" } });
    expect(cheapestPintAnswer(pack(dated), null, "2026-12-07")).toMatchObject({ golden: false, row: { id: "far" } });
  });

  it("answers nothing for a city with no pint", () => {
    expect(cheapestPintAnswer(pack([]), HERE, TODAY)).toBeNull();
  });
});

describe("today's live pints", () => {
  const rows = [row("far", 2, north(12)), row("close", 3.4, north(0.8)), row("closer", 4.1, north(0.2))];
  const live = (id: string, priceGbp: number, at: [number, number]) => row(id, priceGbp, at, TODAY);

  it("crowns a pint logged today in its scope, over a published list that is older", () => {
    const pints = { rows: [live("fresh", 3.9, north(0.5))], unplaced: [] };
    expect(cheapestPintAnswer(pack(rows), HERE, TODAY, pints)).toMatchObject({ scope: "near", golden: true, row: { id: "fresh", priceGbp: 3.9 } });
    expect(cheapestPintAnswer(pack(rows), null, TODAY, pints)).toMatchObject({ scope: "city", golden: true, row: { id: "fresh" } });
    expect(cheapestPintAnswer(pack(rows), HERE, TODAY, { rows: [live("away", 1, north(5))], unplaced: [] })).toMatchObject({ golden: false, row: { id: "close" } });
  });

  it("reads a pub the map does not hold from the pack, at today's figure", () => {
    const answer = cheapestPintAnswer(pack(rows), HERE, TODAY, { rows: [], unplaced: [{ id: "closer", priceGbp: 3 }] });
    expect(answer).toMatchObject({ scope: "near", golden: true, row: { id: "closer", name: "The closer", priceGbp: 3, on: TODAY } });
  });

  it("crowns nothing when a cheaper pint was logged today at a pub it cannot name", () => {
    const pints = { rows: [live("fresh", 3.9, north(0.5))], unplaced: [{ id: "unknown", priceGbp: 3.5 }] };
    expect(cheapestPintAnswer(pack(rows), null, TODAY, pints)).toMatchObject({ golden: false, row: { id: "far" } });
    const dearer = { ...pints, unplaced: [{ id: "unknown", priceGbp: 4.5 }] };
    expect(cheapestPintAnswer(pack(rows), null, TODAY, dearer)).toMatchObject({ golden: true, row: { id: "fresh" } });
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

describe("the Near me sheet and the card", () => {
  it("name the same pub for one location, and the nearer pub on a tie", () => {
    const rows = [row("far", 2, north(12)), row("nowhere", 2.5), row("b", 3.4, north(0.8)), row("a", 3.4, north(0.3)), row("c", 4, north(0.2)), row("d", 5, north(0.6))];
    const sheet = rankNearMe(HERE.lat, HERE.lng, cheapestPintPoints(pack(rows)));
    expect(sheet.scope).toBe("walkable");
    expect(sheet.cards.map((card) => card.id)).toEqual(["a", "b", "c", "d"]);
    expect(cheapestPintAnswer(pack(rows), HERE, TODAY)?.row.id).toBe(sheet.cards[0]?.id);
  });

  it("print one figure for a pub whose pint was confirmed today", () => {
    const rows = [row("a", 3.4, north(0.3)), row("b", 4, north(0.5)), row("c", 5, north(0.6))];
    const live = { rows: [row("a", 6, north(0.3), TODAY)], unplaced: [{ id: "c", priceGbp: 3.8 }] };
    const sheet = rankNearMe(HERE.lat, HERE.lng, cheapestPintPoints(pack(rows), TODAY, live));
    expect(sheet.cards.map((card) => [card.id, card.cheapestPrice])).toEqual([["c", 3.8], ["b", 4], ["a", 6]]);
    expect(cheapestPintAnswer(pack(rows), HERE, TODAY, live)?.row).toMatchObject({ id: "c", priceGbp: 3.8 });
  });
});

describe("topCheapestPintRows", () => {
  it("keeps the rows a city answer reads, so the short pack and the full pack agree", () => {
    const rows = [
      row("a", 2, undefined, "2025-12-06"),
      row("b", 3, undefined, "2026-11-01"),
      row("c", 4, undefined, TODAY),
      row("d", 5, undefined, TODAY),
    ];
    expect(topCheapestPintRows(rows).map((kept) => kept.id)).toEqual(["a", "b", "c"]);
    expect(cheapestPintAnswer(pack(topCheapestPintRows(rows)), null, "2026-12-07")?.row.id).toBe("b");
    for (const today of [TODAY, "2026-12-07", "2027-11-02", "2027-12-07"]) {
      expect(cheapestPintAnswer(pack(topCheapestPintRows(rows)), null, today)).toEqual(cheapestPintAnswer(pack(rows), null, today));
    }
  });
});
