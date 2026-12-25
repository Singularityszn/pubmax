import { describe, it, expect } from "vitest";

import { planNextStopVenue, planStopsToRouteVenues } from "@/lib/activePlanRoute";
import type { PlanStopDTO } from "@/lib/plan";
import type { Venue } from "@/lib/venues";

// Minimal Venue fixture — the mapper only needs id/name/lat/lng to be a Venue;
// the map paint (routeToLine/routeToStops) reads the coordinates downstream.
function v(id: string, longitude: number, latitude: number): Venue {
  return { id, name: id, latitude, longitude } as Venue;
}

function stop(venueId: string, position: number): PlanStopDTO {
  return { venueId, venueName: venueId, position };
}

function index(...venues: Venue[]): Map<string, Venue> {
  return new Map(venues.map((venue) => [venue.id, venue]));
}

describe("planStopsToRouteVenues", () => {
  const a = v("a", -0.13, 51.51);
  const b = v("b", -0.14, 51.52);
  const c = v("c", -0.12, 51.5);

  it("resolves a merged stop and deduplicates its current identity", () => {
    const horniman = v("venue-7qifhm", -0.0833, 51.50632);
    const stops = [stop("venue-aihlwx", 0), stop("a", 1)];
    expect(planStopsToRouteVenues(stops, index(a, horniman))).toEqual([horniman, a]);
    expect(planStopsToRouteVenues([...stops, stop("venue-7qifhm", 2)], index(a, horniman)))
      .toEqual([horniman, a]);
    expect(stops[0]?.venueId).toBe("venue-aihlwx");
  });

  it("orders by stored position, not array order", () => {
    // Stops arriving out of order still walk in the intended sequence.
    const stops = [stop("c", 2), stop("a", 0), stop("b", 1)];
    const out = planStopsToRouteVenues(stops, index(a, b, c));
    expect(out.map((venue) => venue.id)).toEqual(["a", "b", "c"]);
  });
});

describe("planNextStopVenue", () => {
  const a = v("a", -0.13, 51.51);
  const b = v("b", -0.14, 51.52);
  const c = v("c", -0.12, 51.5);
  const stops = [stop("c", 2), stop("a", 0), stop("b", 1)];

  it("places the next-stop marker at the canonical pub for a historical stop", () => {
    const horniman = v("venue-7qifhm", -0.0833, 51.50632);
    expect(planNextStopVenue([stop("a", 0), stop("venue-aihlwx", 1)], 0, index(a, horniman)))
      .toBe(horniman);
  });

  it("is the stop after the Night Mode cursor, in the plan's stored order", () => {
    expect(planNextStopVenue(stops, 0, index(a, b, c))?.id).toBe("b");
    expect(planNextStopVenue(stops, 1, index(a, b, c))?.id).toBe("c");
  });
});
