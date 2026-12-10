import { describe, expect, it } from "vitest";
import {
  generatedVenue, installPlanGenerateRouteHooks, loadConciergeVenuesMock,
  PLAN_GENERATION_TEST_NOW, POST, preparePlanGeneration,
} from "./helpers/planGenerateRoute";

describe("Plan generation city", () => {
  installPlanGenerateRouteHooks();

  const manchesterRequest = {
    query: "3 pubs in Manchester",
    context: { transportConstraints: [], nightArea: "manchester-city-centre", stopCount: 3, areaFocus: null },
    intake: {
      version: 1, area: null, timeWindow: null, groupSize: null, budget: null,
      accessibilityNeeds: [], skipped: ["area", "time-window", "group-size", "budget", "accessibility"],
    },
  };

  it("generates in the selected area's city when the composer sends no city", async () => {
    const venues = [1, 2, 3].map((n) => generatedVenue(`v${n}`, {
      lat: 53.48064 + n * 0.001, lng: -2.24131 + n * 0.001, area: "Manchester",
    }));
    loadConciergeVenuesMock.mockResolvedValueOnce(venues);
    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST", body: JSON.stringify(manchesterRequest),
    }));
    const result = await response.json();
    expect(response.status, JSON.stringify(result)).toBe(200);
    expect(loadConciergeVenuesMock).toHaveBeenCalledWith("manchester");
    expect(result.stops.map((stop: { venueId: string }) => stop.venueId).sort()).toEqual(["v1", "v2", "v3"]);
  });

  it("gives guidance when an explicit city conflicts with the selected area", async () => {
    const result = await preparePlanGeneration(new Request("http://localhost/api/plans/generate", {
      method: "POST", body: JSON.stringify({ ...manchesterRequest, cityId: "london" }),
    }), PLAN_GENERATION_TEST_NOW);
    if (!("response" in result)) throw new Error("Expected a city mismatch");
    expect(result.response.status).toBe(422);
    expect(await result.response.json()).toMatchObject({
      code: "NIGHT_AREA_CITY_MISMATCH",
      error: "Manchester city centre is in Manchester. Choose an area in London or start a new plan in Manchester.",
    });
    expect(loadConciergeVenuesMock).not.toHaveBeenCalled();
  });
});
