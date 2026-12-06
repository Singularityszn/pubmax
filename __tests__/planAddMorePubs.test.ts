import { describe, expect, it } from "vitest";

import {
  addMorePubsList,
  nearestNeighbourOrder,
  planLongRouteNote,
  pubSearchMatches,
} from "@/lib/planAddMorePubs";

const at = (id: string, lat: number, lng: number) => ({ id, name: id, lat, lng });

describe("the Add more pubs search", () => {
  it("ignores apostrophes, punctuation and case", () => {
    expect(pubSearchMatches("st johns", "St. John's Tavern")).toBe(true);
    expect(pubSearchMatches("ST JOHN’S", "St Johns Tavern")).toBe(true);
    expect(pubSearchMatches("punch and judy", "Punch & Judy")).toBe(true);
    expect(pubSearchMatches("coach horses", "The Coach & Horses, Soho")).toBe(true);
    expect(pubSearchMatches("ye olde", "Ye Olde Cheshire Cheese")).toBe(true);
    expect(pubSearchMatches("harp", "The Lamb")).toBe(false);
    expect(pubSearchMatches("", "The Lamb")).toBe(true);
  });
});

describe("the Add more pubs list", () => {
  const last = at("last", 51.5125, -0.1270);
  const near = at("near", 51.5130, -0.1265);
  const nearer = at("nearer", 51.5126, -0.1271);
  const far = at("far", 51.5400, -0.0900);
  const chosen = at("chosen", 51.5127, -0.1272);

  it("lists pubs nearest to the last stop first and leaves out chosen pubs", () => {
    const list = addMorePubsList([far, near, chosen, nearer], last, new Set(["chosen"]), "");
    expect(list.near.map((row) => row.pub.id)).toEqual(["nearer", "near"]);
    expect(list.far.map((row) => row.pub.id)).toEqual(["far"]);
    expect(list.far[0]!.walkMinutes).toBeGreaterThan(30);
  });

  it("filters both groups by the search", () => {
    const list = addMorePubsList([far, near, nearer], last, new Set(), "far");
    expect(list.near).toEqual([]);
    expect(list.far.map((row) => row.pub.id)).toEqual(["far"]);
  });

  it("is a search alone when the route has no stop to walk from", () => {
    expect(addMorePubsList([far, near], undefined, new Set(), "")).toEqual({ near: [], far: [] });
    expect(addMorePubsList([far, near], undefined, new Set(), "near").near).toEqual([{ pub: near, walkMinutes: null }]);
  });
});

describe("the route order after an add", () => {
  it("walks to the nearest unvisited stop each time, from the first stop", () => {
    const first = at("first", 51.5100, -0.1300);
    const b = at("b", 51.5200, -0.1300);
    const c = at("c", 51.5110, -0.1300);
    const d = at("d", 51.5150, -0.1300);
    const order = nearestNeighbourOrder([first, b, c, d], (stop) => stop);
    expect(order.map((stop) => stop.id)).toEqual(["first", "c", "d", "b"]);
  });

  it("keeps stops it cannot place at the end, in their order", () => {
    const first = at("first", 51.51, -0.13);
    const unplaced: { id: string; name: string; lat?: number; lng?: number } = { id: "x", name: "x" };
    const b = at("b", 51.52, -0.13);
    const order = nearestNeighbourOrder([first, unplaced, b], (stop) => stop);
    expect(order.map((stop) => stop.id)).toEqual(["first", "b", "x"]);
  });
});

describe("the long route note", () => {
  it("speaks only when the walk and about 25 minutes a pub run past the night", () => {
    expect(planLongRouteNote({ walkMinutes: 20, stopCount: 4, startInput: "2026-12-06T19:00" })).toBeNull();
    expect(planLongRouteNote({ walkMinutes: 90, stopCount: 8, startInput: "2026-12-06T19:00" }))
      .toBe("With about 25 min at each pub and 1 h 30 min on foot, this route needs 4 h 50 min. From 7 pm that runs past 11 pm. Remove a stop or start earlier.");
    expect(planLongRouteNote({ walkMinutes: 10, stopCount: 3, startInput: "2026-12-06T22:30" }))
      .toBe("With about 25 min at each pub and 10 min on foot, this route needs 1 h 25 min. From 10:30 pm that runs past 11 pm. Remove a stop or start earlier.");
    expect(planLongRouteNote({ walkMinutes: 10, stopCount: 3, startInput: "2026-12-06T23:30" })).toBeNull();
    expect(planLongRouteNote({ walkMinutes: 60, stopCount: 6, startInput: "2026-12-06T23:30" }))
      .toBe("With about 25 min at each pub and 1 h on foot, this route needs 3 h 30 min. From 11:30 pm that runs past 2 am. Remove a stop or start earlier.");
  });
});
