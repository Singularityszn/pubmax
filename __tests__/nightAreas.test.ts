import { describe, expect, it } from "vitest";

import {
  getNightArea,
  isNightAreaRouteReady,
  nearestRouteReadyNightArea,
  validateNightAreaCatalogue,
} from "@/lib/nightAreas";

describe("Night Area catalogue", () => {
  it("fails closed when a route-ready gate omits a required check or evidence", () => {
    const now = new Date("2026-07-13T12:00:00.000Z");
    const incompleteGate = structuredClone(getNightArea("clapham"));
    incompleteGate.gate.checks = incompleteGate.gate.checks.slice(1);
    expect(isNightAreaRouteReady(incompleteGate, now)).toBe(false);

    const evidenceFreeGate = structuredClone(getNightArea("clapham"));
    evidenceFreeGate.gate.checks.find((check) => check.code === "terminal_food")!.evidenceRefs = [];
    expect(isNightAreaRouteReady(evidenceFreeGate, now)).toBe(false);
  });

  it("rejects duplicate aliases, blank anchors, and invalid coordinates", () => {
    expect(() => validateNightAreaCatalogue([
      {
        slug: "one", cityId: "london", name: "One", aliases: ["Shared"],
        centre: { lat: 51.5, lng: -0.1 }, radiusKm: 1, transportAnchors: ["One station"],
      },
      {
        slug: "one", cityId: "london", name: "Two", aliases: ["shared"],
        centre: { lat: 91, lng: -0.2 }, radiusKm: 1, transportAnchors: ["  "],
      },
    ])).toThrow(/slug|alias|anchor|coordinate/i);
  });
});

describe("nearestRouteReadyNightArea", () => {
  const now = new Date("2026-07-13T12:00:00.000Z");

  it("never answers with an area the app calls not crawl-ready", () => {
    // King's Cross is the nearest area to the default London centre and is not ready.
    const kingsCross = getNightArea("kings-cross");
    expect(isNightAreaRouteReady(kingsCross, now)).toBe(false);
    const found = nearestRouteReadyNightArea(
      "london",
      [kingsCross.centre.lng, kingsCross.centre.lat],
      now,
    );
    expect(found).toBeNull();
  });

  it("answers nothing once every area's review has lapsed", () => {
    expect(nearestRouteReadyNightArea("london", [-0.1365, 51.5136], new Date("2027-02-01T12:00:00.000Z"))).toBeNull();
  });
});
