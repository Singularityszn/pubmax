import { describe, expect, it } from "vitest";

import { slugifyBorough } from "@/lib/boroughs";
import {
  ARRIVAL_PARAM_VALUE,
  arrivalAreas as eligibleArrivalAreas,
  arrivalMapHref,
  arrivalPubs,
  isPintIndexArrival,
  MIN_ARRIVAL_PRICED_PUBS,
} from "@/lib/pintIndexArrival";
import type { Venue } from "@/lib/venues";

// Only the fields the arrival reads; the rest of Venue is irrelevant here.
function venue(id: string, borough: string, cheapestPrice: number | null): Venue {
  return { id, name: id, primaryBorough: borough, cheapestPrice, priceSource: "Pub menu", priceObservedAt: "2026-01-01" } as unknown as Venue;
}

function areaOf(borough: string, priced: number, from = 500): Venue[] {
  return Array.from({ length: priced }, (_, index) =>
    venue(`${slugifyBorough(borough)}-${index}`, borough, (from + index) / 100));
}

function arrivalAreas(venues: readonly Venue[], limit?: number) {
  const pints = venues.flatMap((pub) => pub.cheapestPrice == null ? [] : [{ venueId: pub.id, priceGbp: pub.cheapestPrice }]);
  return eligibleArrivalAreas(arrivalPubs(venues, pints), limit);
}

describe("Pint Index arrival areas", () => {
  it("offers the busiest priced areas first, and opens each on its cheapest pint", () => {
    const areas = arrivalAreas([
      ...areaOf("Camden", 12, 420),
      ...areaOf("Hackney", 20, 380),
      venue("camden-cheap", "Camden", 3.4),
    ]);
    expect(areas.map((area) => [area.slug, area.pricedCount])).toEqual([
      ["hackney", 20],
      ["camden", 13],
    ]);
    const camden = areas.find((area) => area.slug === "camden")!;
    expect(camden.cheapestGbp).toBe(3.4);
    expect(camden.cheapestVenueId).toBe("camden-cheap");
    expect(arrivalMapHref(camden)).toBe("/map?sel=camden-cheap&from=pint-index");
  });

  it("omits an uncorroborated cheaper price", () => {
    const pubs = [...areaOf("Camden", MIN_ARRIVAL_PRICED_PUBS, 500), venue("unbacked", "Camden", 2.09)];
    const eligible = pubs.slice(0, -1).map((pub) => ({ venueId: pub.id, priceGbp: pub.cheapestPrice! }));
    expect(eligibleArrivalAreas(arrivalPubs(pubs, eligible))[0]).toMatchObject({ cheapestGbp: 5, pricedCount: 8 });
  });

  it("recognises its own arrival marker on the map, and nothing else", () => {
    expect(isPintIndexArrival(`?sel=venue-1&from=${ARRIVAL_PARAM_VALUE}`)).toBe(true);
    expect(isPintIndexArrival(`from=${ARRIVAL_PARAM_VALUE}`)).toBe(true);
    expect(isPintIndexArrival("?sel=venue-1")).toBe(false);
    expect(isPintIndexArrival("?from=elsewhere")).toBe(false);
    expect(isPintIndexArrival("")).toBe(false);
  });
});
