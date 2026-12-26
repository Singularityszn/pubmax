import { beforeEach, describe, expect, it } from "vitest";

import {
  resetCityAreaCache,
  trimCityArea,
} from "@/lib/citymcp/area";

beforeEach(() => {
  resetCityAreaCache();
});

describe("trimCityArea", () => {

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
