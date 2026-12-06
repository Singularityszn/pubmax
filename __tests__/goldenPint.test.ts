import { describe, expect, it } from "vitest";

import { mapBestPint, type GoldenPintSignals } from "@/lib/goldenPint";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { slimVenueToPin } from "@/lib/slimPins";
import type { Venue } from "@/lib/venues";

// 18:00 in London on Saturday 5 December 2026 (GMT, so London time is UTC).
const NOW = new Date("2026-12-05T18:00:00.000Z");
const TODAY = "2026-12-05";
const YESTERDAY = "2026-12-04";

function listed(id: string, price: number, observedOn: string, kind?: Venue["kind"]): Venue {
  const pin = slimVenueToPin({
    id, name: `The ${id}`, lat: 51.5, lng: -0.1, borough: "Camden", locality: `${id} town`,
    cheapestPrice: price, cheapestPint: "Lager", measure: "pint", priceSource: "Pub menu", priceObservedAt: observedOn,
  });
  return kind ? { ...pin, kind } : pin;
}

function unpriced(id: string): Venue {
  return slimVenueToPin({ id, name: `The ${id}`, lat: 51.5, lng: -0.1, borough: "Camden", cheapestPrice: null });
}

const NO_SIGNALS: GoldenPintSignals = new Map();

function best(
  venues: Venue[],
  input: Partial<Parameters<typeof mapBestPint>[1]> = {},
  now: Date = NOW,
) {
  return mapBestPint(venues, { lensPrices: null, signals: NO_SIGNALS, zoneIndex: null, favoriteBeerId: null, ...input }, now);
}

describe("mapBestPint", () => {
  it("crowns the cheapest pint priced today, over a cheaper price from yesterday", () => {
    const answer = best([listed("dear", 6.2, TODAY), listed("cheap", 5.1, TODAY), listed("old", 3.9, YESTERDAY)]);
    expect(answer).toEqual({ venueId: "cheap", name: "The cheap", area: "cheap town", priceGbp: 5.1, golden: true });
  });

  it("shows the cheapest pint on the map with no crown when nothing is priced today", () => {
    const answer = best([listed("dear", 6.2, YESTERDAY), listed("cheap", 3.9, YESTERDAY), unpriced("none")]);
    expect(answer).toMatchObject({ venueId: "cheap", priceGbp: 3.9, golden: false });
  });

  it("answers nothing when no pub on the map has a price", () => {
    expect(best([unpriced("a"), unpriced("b")])).toBeNull();
  });

  it("reads today on the London calendar, not the UTC one", () => {
    // 00:30 on 2 July in London is still 1 July in UTC.
    const londonAfterMidnight = new Date("2026-07-01T23:30:00.000Z");
    expect(best([listed("fresh", 5, "2026-07-02")], {}, londonAfterMidnight)?.golden).toBe(true);
    expect(best([listed("stale", 5, "2026-07-01")], {}, londonAfterMidnight)?.golden).toBe(false);
  });

  it("never crowns a bar or a restaurant", () => {
    const answer = best([listed("pub", 5.6, TODAY), listed("bar", 3.2, TODAY, "bar")]);
    expect(answer).toMatchObject({ venueId: "pub", golden: true });
  });

  it("does not crown a lone drinker's log that nobody has confirmed", () => {
    const venues = [listed("menu", 5.4, TODAY), unpriced("logged")];
    const at = Date.parse("2026-12-05T17:00:00.000Z");
    const lone: GoldenPintSignals = new Map([
      ["logged", { latestContributorPrice: 3.5, latestContributorAt: at, pintTrust: "logged-once" }],
    ]);
    expect(best(venues, { signals: lone })).toMatchObject({ venueId: "menu", golden: true });
    const noTrustRead: GoldenPintSignals = new Map([["logged", { latestContributorPrice: 3.5, latestContributorAt: at }]]);
    expect(best(venues, { signals: noTrustRead })).toMatchObject({ venueId: "menu", golden: true });
    const loneReport: GoldenPintSignals = new Map([
      ["logged", { latestContributorPrice: 3.5, latestContributorAt: at, pintTrust: "confirmed", communityCorroborated: false }],
    ]);
    expect(best(venues, { signals: loneReport })).toMatchObject({ venueId: "menu", golden: true });
  });

  it("crowns a drinker's price that a second drinker or the server confirmed today", () => {
    const venues = [listed("menu", 5.4, TODAY), unpriced("logged")];
    const at = Date.parse("2026-12-05T17:00:00.000Z");
    for (const pintTrust of ["corroborated", "confirmed"] as const) {
      const signals: GoldenPintSignals = new Map([["logged", { latestContributorPrice: 3.5, latestContributorAt: at, pintTrust }]]);
      expect(best(venues, { signals })).toMatchObject({ venueId: "logged", priceGbp: 3.5, golden: true });
    }
    const community: GoldenPintSignals = new Map([["logged", { latestContributorPrice: 3.5, latestContributorAt: at, communityCorroborated: true }]]);
    expect(best(venues, { signals: community })).toMatchObject({ venueId: "logged", priceGbp: 3.5, golden: true });
  });

  it("does not crown a confirmed price logged yesterday", () => {
    const at = Date.parse("2026-12-04T21:00:00.000Z");
    const signals: GoldenPintSignals = new Map([
      ["logged", { latestContributorPrice: 3.5, latestContributorAt: at, pintTrust: "confirmed" }],
    ]);
    expect(best([listed("menu", 5.4, TODAY), unpriced("logged")], { signals })).toMatchObject({ venueId: "menu", golden: true });
  });

  it("crowns the drink lens's own figure when another drink owns the map", () => {
    const wine = (venueId: string, priceGbp: number, submittedAt: string): MapLensPrice => ({
      venueId, category: "wine", categoryLabel: "Wine", priceGbp, source: "community", submittedAt: Date.parse(submittedAt),
    });
    const venues = [listed("a", 4, TODAY), listed("b", 6, TODAY), listed("c", 6, TODAY)];
    const lensPrices = new Map([
      ["a", wine("a", 7.5, "2026-12-03T19:00:00.000Z")],
      ["b", wine("b", 8.2, "2026-12-05T12:00:00.000Z")],
      ["c", wine("c", 9.1, "2026-12-05T13:00:00.000Z")],
    ]);
    expect(best(venues, { lensPrices })).toMatchObject({ venueId: "b", priceGbp: 8.2, golden: true });
  });

  it("never crowns a favourite pint, and still names its cheapest pub", () => {
    const pin = slimVenueToPin({
      id: "new-moon", name: "The New Moon", lat: 51.5, lng: -0.1, borough: "Camden",
      cheapestPrice: 4.2, cheapestPint: "Guinness", measure: "pint", priceSource: "Guinndex", priceObservedAt: TODAY,
    });
    expect(best([pin], { favoriteBeerId: "guinness" })).toMatchObject({ venueId: "new-moon", priceGbp: 4.2, golden: false });
  });
});
