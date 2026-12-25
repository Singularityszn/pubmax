import { describe, expect, it } from "vitest";

import {
  deriveMapRenderedState,
} from "@/lib/mapRenderedState";

function feature(bucket: number, kind = "pub"): GeoJSON.Feature {
  return {
    type: "Feature",
    properties: { bucket, kind },
    geometry: {
      type: "Point",
      coordinates: [-2.24, 53.48],
    },
  };
}

describe("deriveMapRenderedState", () => {
  it("derives price pairs from only the features in the scene", () => {
    const pubOnly: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: [feature(0), feature(2)],
    };
    const mixed: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: [feature(0), feature(1, "bar")],
    };

    expect(
      deriveMapRenderedState(pubOnly, { brass: "#b0813a" }, null)
        .priceBands,
    ).toEqual([
      { meaning: "pint", bucket: 0 },
      { meaning: "pint", bucket: 2 },
    ]);
    expect(
      deriveMapRenderedState(mixed, { brass: "#b0813a" }, null)
        .priceBands,
    ).toEqual([
      { meaning: "pint", bucket: 0 },
      { meaning: "type-relative", bucket: 1 },
    ]);
  });

  it("names the bands of the UK layer's listed pints beside the venues' own", () => {
    const venues: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [feature(0)] };
    const unpriced = { ...feature(0), properties: { id: "venue-uk-n1" } };
    const listed = { ...feature(0), properties: { id: "venue-uk-n2", listedPriceBucket: 1 } };
    const ukBase: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [unpriced, listed] };

    expect(deriveMapRenderedState(venues, { brass: "#b0813a" }, null, ukBase).priceBands).toEqual([
      { meaning: "pint", bucket: 0 },
      { meaning: "pint", bucket: 1 },
    ]);
  });
});
