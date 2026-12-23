import { describe, expect, it } from "vitest";

import { parseUkBaseOverview, ukBaseOverviewToGeoJSON, ukBaseOverviewWithin } from "@/lib/ukBaseOverview";
import { buildUkBaseOverview } from "../scripts/lib/ukBaseOverview.mjs";

describe("UK base overview pints", () => {
  it("says the lowest listed pint of an open pub, at that pub, and never an estimate", () => {
    const overview = buildUkBaseOverview({ urlPrefix: "/x/" }, [
      {
        id: "a",
        rows: [
          ["n1", "Closed", "1 High Street, Leeds", 53.7, -1.5, ""],
          ["n2", "Owner closed", "", 53.71, -1.51, "venue-closed"],
          ["n3", "Half price", "", 53.72, -1.52, ""],
          ["n4", "Dear", "", 53.73, -1.53, ""],
          ["n5", "Cheapest", "2 High Street, Leeds, LS1 1AA", 53.74, -1.54, ""],
          ["n6", "Estimated", "", 53.75, -1.55, ""],
        ],
        listedPints: {
          n1: [300, "2026-12-01"], n2: [310, "2026-12-01"],
          // Below the pint band with no serving evidence, so it is not a pint.
          n3: [150, "2026-12-01"],
          n4: [520, "2026-12-01"], n5: [410, "2026-12-01"],
        },
      },
      { id: "b", rows: [["n7", "Unpriced", "", 54.7, -1.5, ""]] },
    ], {
      places: [["Leeds", 53.79, -1.54, "city", "LS"], ["High Street", 53.74, -1.54, "city", "LS"]],
      closedIds: new Set(["n1", "venue-closed"]),
    });
    expect(overview.cells).toEqual([[53.74, -1.54, 6], [54.7, -1.5, 1]]);
    expect(overview.pints).toEqual([[410, 2, "Leeds"], 0]);
    const points = parseUkBaseOverview(overview) ?? [];
    expect(ukBaseOverviewToGeoJSON(points).features.map((feature) => feature.properties?.minPrice)).toEqual([4.1, undefined]);
    // A cap under the lowest pint, or a drink that is not a pint, leaves the count alone.
    expect(ukBaseOverviewWithin(points, 4.1)[0]?.pint?.pence).toBe(410);
    expect(ukBaseOverviewWithin(points, 4)[0]).toEqual({ lat: 53.74, lng: -1.54, count: 6 });
    expect(ukBaseOverviewWithin(points, null)[0]?.pint).toBeUndefined();
  });
});
