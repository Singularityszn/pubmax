import { beforeEach, describe, expect, it } from "vitest";

import {
  resetCityAreaCache,
  trimCityArea,
} from "@/lib/citymcp/area";

beforeEach(() => {
  resetCityAreaCache();
});

describe("trimCityArea", () => {
  it("extracts averagePriceGbp/asOf and echoes the query borough", () => {
    const trimmed = trimCityArea("Hackney", {
      pint: { asOf: "2026-07-01T00:00:00Z", value: { averagePriceGbp: 5.85 } },
      weather: { condition: "clear" },
    });
    expect(trimmed).toEqual({
      borough: "Hackney",
      averagePintGbp: 5.85,
      asOf: "2026-07-01T00:00:00Z",
    });
  });

  it("degrades to nulls on a missing/malformed pint block", () => {
    expect(trimCityArea("Camden", {})).toEqual({
      borough: "Camden",
      averagePintGbp: null,
      asOf: null,
    });
    expect(trimCityArea("Camden", { pint: { value: { averagePriceGbp: "NaN" } } })).toEqual({
      borough: "Camden",
      averagePintGbp: null,
      asOf: null,
    });
    expect(trimCityArea("Camden", null)).toEqual({
      borough: "Camden",
      averagePintGbp: null,
      asOf: null,
    });
  });
});
