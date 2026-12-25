import { describe, it, expect } from "vitest";

import {
  canonicalBorough,
  listBoroughs,
  pubsInBorough,
} from "@/lib/boroughs";
import type { Venue } from "@/lib/venues";

// The borough helpers only read name/cheapestPrice/primaryBorough/
// visibleBoroughs (via leaderboard.venueArea), so a partial cast keeps the
// fixtures readable without spelling out every Venue field.
function v(
  over: Partial<Venue> & { id: string; name: string; cheapestPrice: number | null },
): Venue {
  return { primaryBorough: "", visibleBoroughs: [], cheapestPint: "", priceSource: "Pub menu", priceObservedAt: "2026-01-01", ...over } as Venue;
}

describe("listBoroughs", () => {
  const venues = [
    v({ id: "1", name: "Camden Cheap", cheapestPrice: 4.5, primaryBorough: "Camden" }),
    v({ id: "2", name: "Camden Mid", cheapestPrice: 6, primaryBorough: "Camden" }),
    v({ id: "3", name: "Camden Pricey", cheapestPrice: 8, primaryBorough: "Camden" }),
    v({ id: "4", name: "Soho One", cheapestPrice: 7, primaryBorough: "Westminster" }),
    v({ id: "5", name: "Soho Two", cheapestPrice: null, primaryBorough: "Westminster" }),
  ];

  it("counts pubs per borough and finds the cheapest pint", () => {
    const list = listBoroughs(venues);
    const camden = list.find((b) => b.slug === "camden");
    const westminster = list.find((b) => b.slug === "westminster");
    expect(camden).toMatchObject({ name: "Camden", pubCount: 3, cheapestGbp: 4.5 });
    expect(westminster).toMatchObject({ name: "Westminster", pubCount: 2, cheapestGbp: 7 });
  });

  it("keeps cheapestGbp null when a borough has no priced pub", () => {
    const noPrice = [v({ id: "x", name: "Ghost", cheapestPrice: null, primaryBorough: "Barnet" })];
    expect(listBoroughs(noPrice)[0]).toMatchObject({
      slug: "barnet",
      pubCount: 1,
      cheapestGbp: null,
    });
  });
});

describe("pubsInBorough", () => {
  const venues = [
    v({ id: "1", name: "Zeta", cheapestPrice: 6, primaryBorough: "Camden" }),
    v({ id: "2", name: "Alpha", cheapestPrice: 4, primaryBorough: "Camden" }),
    v({ id: "3", name: "NoPrice", cheapestPrice: null, primaryBorough: "Camden" }),
    v({ id: "4", name: "Elsewhere", cheapestPrice: 3, primaryBorough: "Hackney" }),
  ];

  it("returns only that borough's pubs, cheapest-first", () => {
    const pubs = pubsInBorough(venues, "camden");
    expect(pubs.map((p) => p.id)).toEqual(["2", "1", "3"]);
    // the Hackney pub is never included
    expect(pubs.some((p) => p.id === "4")).toBe(false);
  });
});

describe("canonicalBorough (SEO integrity)", () => {
  it("rejects neighbourhoods and junk — Soho is not a borough", () => {
    for (const notABorough of ["Soho", "Mayfair", "Victoria", "Covent Garden", "London", ""]) {
      expect(canonicalBorough(v({ id: "t", name: "T", cheapestPrice: null, primaryBorough: notABorough }))).toBeNull();
    }
  });
});
