import { venueStreetLine } from "@/lib/venueStreetLine";
import { describe, expect, it } from "vitest";

import { journeyAddsTransit } from "@/lib/formatJourney";
import {
  routeStopPlaceLabels,
  type RouteStopPlace,
} from "@/lib/routeStops";

// D7 — a crawl stop card has to answer two questions on its own: which pub is
// this, and how long is the walk. Production answered neither on a Camden
// route: two cards both read "The Queens Head" over "Camden", and each card
// printed a straight-line walk line AND a walk-only TfL line under it.

function stop(partial: Partial<RouteStopPlace> & { name: string }): RouteStopPlace {
  return { address: "", ...partial };
}

describe("routeStopPlaceLabels", () => {
  it("uses split street names and keeps numbers when two stops share a street", () => {
    const labels = routeStopPlaceLabels(["1", "3a"].map(number =>
      stop({ name: "The Crown", address: number + ", king street, cambridge", primaryBorough: "Cambridge" })
    ));
    expect(labels).toEqual(["1 King Street · Cambridge", "3a King Street · Cambridge"]);
  });
});

describe("journeyAddsTransit", () => {
  it("is true once the journey uses a mode the walk line cannot say", () => {
    expect(journeyAddsTransit(["walking", "bus", "walking"])).toBe(true);
    expect(journeyAddsTransit(["tube"])).toBe(true);
  });
});

describe("venueStreetLine", () => {
  it.each([
    ["28a, 28b jamestown rd, london nw1 7by, uk", "Camden", "28a, 28b Jamestown Rd"],
    ["236, green lanes, london", "Enfield", "236 Green Lanes"],
    ["unit 1, kings court, kings heath, birmingham b14 7jz", "Birmingham", "Kings Court"],
    ["37 high street sutton sm1 1dj england", "Sutton", "37 High Street Sutton"],
    ["the red lion, 10 north rd, bromley br1 3lg, uk", "Bromley", "10 North Rd"],
    ["west hampstead, nw6 1nr", "Camden", "West Hampstead"],
    ["28a, camden", "Camden", ""],
    ["21-23, london", "Haringey", ""],
    ["se1", "Southwark", ""],
    ["westminster, greater london", "Westminster", ""],
  ])("reads %s in %s as %j", (address, borough, line) => {
    expect(venueStreetLine({ address, name: "The Red Lion", borough })).toBe(line);
  });
});
