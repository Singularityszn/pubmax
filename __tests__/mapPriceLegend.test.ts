import { describe, expect, it } from "vitest";
import { priceBandAreasInView, priceBandLegendLabel, priceBandThresholdsFor } from "@/lib/priceBand";
import { formatGbp } from "@/lib/formatGbp";

import { mapPriceLegend, orientationLegendRows } from "@/lib/mapPriceLegend";

const ALL_RENDERED_STATE = {
  priceBands: [
    { meaning: "pint", bucket: 0 },
    { meaning: "pint", bucket: 1 },
    { meaning: "pint", bucket: 2 },
    { meaning: "pint", bucket: 3 },
  ] as const,
  storyColour: null,
  clusterPrices: false,
};

const UNKNOWN_RENDERED_STATE = {
  priceBands: [{ meaning: "pint", bucket: 3 }] as const,
  storyColour: null,
  clusterPrices: false,
};

describe("mapPriceLegend", () => {
  it.each(["london", "manchester"])("uses %s thresholds for every numeric key", (city) => {
    const area = { city };
    const cheap = priceBandLegendLabel("cheap", area);
    const average = priceBandLegendLabel("average", area);
    const expensive = priceBandLegendLabel("expensive", area);
    const pint = mapPriceLegend({ kind: "default", renderedState: ALL_RENDERED_STATE }, area);
    const drink = mapPriceLegend({
      kind: "drink", label: "Beer", noun: "beer", status: "ready", renderedState: ALL_RENDERED_STATE,
    }, area);
    const mixed = mapPriceLegend({
      kind: "default",
      renderedState: {
        ...ALL_RENDERED_STATE,
        priceBands: [
          ...ALL_RENDERED_STATE.priceBands,
          { meaning: "type-relative", bucket: 0 },
          { meaning: "type-relative", bucket: 1 },
        ],
      },
    }, area);
    for (const rows of [pint.rows, drink.rows, orientationLegendRows(area)]) {
      expect(rows.slice(0, 3).map((row) => row.label)).toEqual([cheap, average, expensive]);
    }
    expect(mixed.rows.slice(0, 3).map((row) => row.label)).toEqual([
      `${cheap}; low for its venue type`,
      `${average}; middle for its venue type`,
      expensive,
    ]);
  });

  it("names the limits of the other side when a view crosses a city's edge", () => {
    const changes = (city: string | null) => {
      const { cheapMaxGbp, averageMaxGbp } = priceBandThresholdsFor({ city });
      return `the colours change at ${formatGbp(cheapMaxGbp)} and ${formatGbp(averageMaxGbp)}.`;
    };
    const view = (lng: number, lat: number, half: number) =>
      priceBandAreasInView([lng, lat], { west: lng - half, east: lng + half, south: lat - half, north: lat + half });
    const note = (...areas: ReturnType<typeof view>) =>
      mapPriceLegend({ kind: "default", renderedState: ALL_RENDERED_STATE }, ...areas).otherLimits;

    expect(note(...view(-2.18, 53.549, 0.005))).toBe(`Outside Manchester, ${changes(null)}`);
    expect(note(...view(-2.18, 53.551, 0.005))).toBe(`In Manchester, ${changes("manchester")}`);
    expect(note(...view(-2.24, 53.48, 0.005))).toBeNull();
    // Durham has no limits of its own, so its edge changes no colour.
    expect(note(...view(-1.57, 54.76, 0.01))).toBeNull();
    expect(note(...view(-1.25, 52, 1.5))).toMatch(/^Other places in this view/);
    expect(mapPriceLegend(
      { kind: "default", renderedState: UNKNOWN_RENDERED_STATE }, ...view(-2.18, 53.549, 0.005),
    ).otherLimits).toBeNull();
  });

  it("never lets an unreadable index read as a city with no prices", () => {
    const degraded = mapPriceLegend({
      kind: "drink",
      label: "Whisky",
      noun: "Whisky",
      status: "degraded",
      renderedState: UNKNOWN_RENDERED_STATE,
    });
    expect(degraded.hint).toContain("could not read");
    expect(degraded.hint).not.toContain("Pin colours follow whisky prices");
    expect(degraded.cluster?.note).toBe(
      "We could not read the whisky prices just now. A cluster shows every venue in it.",
    );
    expect(degraded.cluster?.note).not.toContain("none has");
    expect(degraded.hint).not.toBe(
      mapPriceLegend({
        kind: "drink",
        label: "Whisky",
        noun: "Whisky",
        status: "ready",
        renderedState: ALL_RENDERED_STATE,
      }).hint,
    );
    expect(degraded.hint).not.toBe(
      mapPriceLegend({
        kind: "drink",
        label: "Whisky",
        noun: "Whisky",
        status: "partial",
        renderedState: ALL_RENDERED_STATE,
      }).hint,
    );
  });

  it("shows only the grey state food pins and clusters can render", () => {
    const legend = mapPriceLegend({
      kind: "food",
      renderedState: UNKNOWN_RENDERED_STATE,
    });

    expect(legend.title).toBe("Food view");
    expect(legend.rows).toEqual([
      {
        label: "Food pins and clusters stay grey",
        symbol: "?",
        tone: "grey",
      },
    ]);
    expect(legend.hint).toMatch(/menu prices stay on venue cards/i);
    expect(legend.hint).not.toContain(priceBandLegendLabel("cheap", { city: "london" }));
    expect(legend.hint).not.toContain("trusted food prices");
    expect(legend.cluster?.note).toBe(
      "Food prices do not colour this map. A cluster shows every venue in it.",
    );
    expect(legend.cluster?.note).not.toContain("price band");
    expect(legend.noAlcoholNote).toBeNull();
  });
});
