// A Plan Stop id is a listed venue OR a `place:<poi id>` meeting point, and
// nothing else. Open plans are the reason the second shape exists: the host
// picks a named public place, and the stop write has to be able to store it.

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/concierge/venues.server", () => ({
  loadConciergeVenues: vi.fn(async (cityId: string) =>
    cityId === "london"
      ? [
          { id: "venue-angel-islington", name: "The Angel" },
          { id: "venue-camden-arms", name: "Camden Arms" },
          { id: "venue-soho-tavern", name: "Soho Tavern" },
          { id: "venue-7qifhm", name: "The Horniman at Hays" },
        ]
      : [],
  ),
}));

vi.mock("@/lib/cultureCrawl.server", () => ({
  cultureWaypointPois: (cityId: string) =>
    cityId === "london"
      ? [
          {
            id: "tube-kings-cross-st-pancras",
            name: "King's Cross St Pancras",
            category: "tube",
            coordinates: [-0.124, 51.5308],
          },
        ]
      : [],
}));

import type { PlanState } from "@/lib/plan";
import { canonicalPlanRoute, closedStopLine, pastClosedStops, planStopResolver } from "@/lib/planRoute";

describe("plan stop ids", () => {
  it("resolves legacy venue references without rewriting revision-bound identities", async () => {
    const resolve = await planStopResolver("london");
    expect(resolve("venue-aihlwx")).toEqual({ venueId: "venue-aihlwx", venueName: "The Horniman at Hays" });
    expect(resolve({ venueId: "venue-aihlwx", venueName: "Invented name" }))
      .toEqual({ venueId: "venue-aihlwx", venueName: "The Horniman at Hays" });
  });

  it("refuses a route containing both identities of a merged venue", async () => {
    await expect(canonicalPlanRoute(["venue-aihlwx", "venue-7qifhm"])).resolves.toBeNull();
    await expect(canonicalPlanRoute([{ venueId: "venue-7qifhm" }, { venueId: "venue-aihlwx" }])).resolves.toBeNull();
  });

  it("stores a named public place under its canonical POI name", async () => {
    const resolve = await planStopResolver("london");
    expect(resolve({ venueId: "place:tube-kings-cross-st-pancras" })).toEqual({
      venueId: "place:tube-kings-cross-st-pancras",
      venueName: "King's Cross St Pancras",
    });
  });

  it("refuses a place id the POI layer does not hold, and free text", async () => {
    const resolve = await planStopResolver("london");
    expect(resolve({ venueId: "place:nowhere-at-all" })).toBeNull();
    expect(resolve({ venueId: "place:" })).toBeNull();
    expect(resolve({ venueId: "by the canal near the bridge" })).toBeNull();
    expect(resolve({ venueId: "venue-not-listed" })).toBeNull();
  });

  it("rebuilds a route whose Stop 1 is a place", async () => {
    await expect(
      canonicalPlanRoute([
        { venueId: "place:tube-kings-cross-st-pancras" },
        { venueId: "venue-camden-arms" },
        { venueId: "venue-soho-tavern" },
      ]),
    ).resolves.toEqual([
      {
        venueId: "place:tube-kings-cross-st-pancras",
        venueName: "King's Cross St Pancras",
        position: 0,
      },
      { venueId: "venue-camden-arms", venueName: "Camden Arms", position: 1 },
      { venueId: "venue-soho-tavern", venueName: "Soho Tavern", position: 2 },
    ]);
  });

  it("refuses a whole route when one stop does not resolve", async () => {
    await expect(
      canonicalPlanRoute([
        { venueId: "venue-angel-islington" },
        { venueId: "place:nowhere-at-all" },
        { venueId: "venue-soho-tavern" },
      ]),
    ).resolves.toBeNull();
  });

  it("refuses a route that names the same place twice", async () => {
    await expect(
      canonicalPlanRoute([
        { venueId: "place:tube-kings-cross-st-pancras" },
        { venueId: "place:tube-kings-cross-st-pancras" },
        { venueId: "venue-soho-tavern" },
      ]),
    ).resolves.toBeNull();
  });

  it("lets a new route keep a closed pub only where the saved plan holds it as history", async () => {
    const closed = "venue-1fabngq";
    const stops = [closed, "venue-camden-arms", "venue-soho-tavern"].map((venueId, position) => ({ venueId, venueName: venueId, position }));
    const saved = (startTime: string, skipped: boolean) => ({
      plan: { id: "p", title: "Night", startTime, createdAt: startTime }, stops, crew: [], context: null, ending: null,
      actions: skipped ? [{ id: "a", type: "skipped", stopPosition: 0, ending: null, createdAt: startTime }] : [],
    }) as PlanState;
    const route = [closed, "venue-camden-arms", "venue-angel-islington"];
    const answer = async (state: PlanState, newStart?: string) => {
      const past = pastClosedStops(state, newStart);
      return [(await canonicalPlanRoute(route, past))?.map((stop) => stop.venueId) ?? null, closedStopLine(route, past)];
    };
    const soon = new Date(Date.now() + 3_600_000).toISOString();
    const refused = [null, "The Kentish Drovers is closed. Swap it for another pub, then save."];
    expect(await answer(saved(soon, false))).toEqual(refused);
    expect(await answer(saved(soon, true))).toEqual([route, null]);
    expect(await answer(saved("2026-08-23T19:00:00.000Z", false))).toEqual([route, null]);
    expect(await answer(saved("2026-08-23T19:00:00.000Z", false), soon)).toEqual(refused);
  });
});
