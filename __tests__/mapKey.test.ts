// @vitest-environment jsdom

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import MapKey from "@/components/map/MapKey";
import type { MapPriceLegendModel } from "@/lib/mapPriceLegend";
import { mapPriceLegend } from "@/lib/mapPriceLegend";

describe("MapKey cluster sample", () => {
  const sampleFor = (legend: MapPriceLegendModel) =>
    renderToStaticMarkup(createElement(MapKey, { legend }))
      .match(/class="mapKeyClusterSample"[^>]*>(.*?)<\/span><p>/)?.[1]
      // A priced sample's figure sits in its band's span; a count is bare.
      ?.replace(/<[^>]+>/g, "");
  const pintBands = [
    { meaning: "pint", bucket: 0 },
    { meaning: "pint", bucket: 3 },
  ] as const;

  it("shows a price in the default lens, where a disc prints the cheapest pint", () => {
    expect(
      sampleFor(
        mapPriceLegend({
          kind: "default",
          renderedState: { priceBands: pintBands, storyColour: null, clusterPrices: true },
        }),
      ),
    ).toBe("£4.00");
  });

  it("shows a venue count in the drink lens, where every disc prints its count", () => {
    expect(
      sampleFor(
        mapPriceLegend({
          kind: "drink",
          label: "Whisky",
          noun: "Whisky",
          status: "ready",
          renderedState: { priceBands: pintBands, storyColour: null, clusterPrices: false },
        }),
      ),
    ).toBe("12");
  });

  it("shows a venue count in the Spoons lens, where every disc prints its count", () => {
    expect(
      sampleFor(
        mapPriceLegend({
          kind: "spoons",
          modalMilliunits: 12_785,
          renderedState: {
            priceBands: [
              { meaning: "spoons", bucket: 0 },
              { meaning: "spoons", bucket: 3 },
            ],
            storyColour: null,
            clusterPrices: false,
          },
        }),
      ),
    ).toBe("12");
  });

  it("shows a venue count in the food view and on a map with no pub pint price", () => {
    expect(
      sampleFor(
        mapPriceLegend({
          kind: "food",
          renderedState: { priceBands: [{ meaning: "pint", bucket: 3 }], storyColour: null, clusterPrices: false },
        }),
      ),
    ).toBe("12");
    expect(
      sampleFor(
        mapPriceLegend({
          kind: "default",
          renderedState: {
            priceBands: [
              { meaning: "type-relative", bucket: 0 },
              { meaning: "type-relative", bucket: 3 },
            ],
            storyColour: null,
            clusterPrices: false,
          },
        }),
      ),
    ).toBe("12");
  });
});
