import { describe, expect, it } from "vitest";
import { priceBandAreasInView, priceBandLegendLabel, priceBandThresholdsFor } from "@/lib/priceBand";
import { formatGbp } from "@/lib/formatGbp";

import {
  drinkLensPriceNoun,
  NO_ALCOHOL_LENS_PRICE_NOUN,
} from "@/lib/mapExperienceLens";
import { mapPriceLegend, orientationLegendRows } from "@/lib/mapPriceLegend";
import { SPOONS_VALUE_RESPONSIBLE_LINE } from "@/lib/spoonsValue";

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

  it("takes default price meaning from rendered scene state", () => {
    const legend = mapPriceLegend({
      kind: "default",
      renderedState: {
        priceBands: [
          { meaning: "pint", bucket: 0 },
          { meaning: "pint", bucket: 1 },
          { meaning: "pint", bucket: 2 },
          { meaning: "pint", bucket: 3 },
          { meaning: "type-relative", bucket: 0 },
          { meaning: "type-relative", bucket: 1 },
          { meaning: "type-relative", bucket: 2 },
          { meaning: "type-relative", bucket: 3 },
        ],
        storyColour: null,
        clusterPrices: false,
      },
    });

    expect(legend.ariaLabel).toContain("other venue types");
    expect(legend.hint).toContain("within its own type");
  });

  it("keeps absolute pint thresholds for pub-only maps", () => {
    const legend = mapPriceLegend({
      kind: "default",
      renderedState: ALL_RENDERED_STATE,
    });
    expect(legend.rows.map((row) => row.label)).toEqual([
      priceBandLegendLabel("cheap"),
      priceBandLegendLabel("average"),
      priceBandLegendLabel("expensive"),
      "No pint price on the map",
    ]);
    expect(legend.rows.map((row) => row.symbol)).toEqual([
      "£",
      "££",
      "£££",
      "?",
    ]);
    expect(legend.ariaLabel).toContain("Pint price");
  });

  it("explains shared colours as type-relative for bars and late food", () => {
    const legend = mapPriceLegend({
      kind: "default",
      renderedState: {
        priceBands: [
          ...ALL_RENDERED_STATE.priceBands,
          { meaning: "type-relative", bucket: 0 },
          { meaning: "type-relative", bucket: 1 },
          { meaning: "type-relative", bucket: 2 },
          { meaning: "type-relative", bucket: 3 },
        ],
        storyColour: null,
        clusterPrices: false,
      },
    });
    expect(legend.rows.map((row) => row.label)).toEqual([
      `${priceBandLegendLabel("cheap")}; low for its venue type`,
      `${priceBandLegendLabel("average")}; middle for its venue type`,
      `${priceBandLegendLabel("expensive")}; high for its venue type`,
      "No pint or venue price on the map",
    ]);
    expect(legend.ariaLabel).toContain("other venue types");
    expect(legend.hint).toContain("within its own type");
  });

  it("does not assign a type-relative bucket to pint copy", () => {
    const legend = mapPriceLegend({
      kind: "default",
      renderedState: {
        priceBands: [
          { meaning: "pint", bucket: 3 },
          { meaning: "type-relative", bucket: 0 },
        ],
        storyColour: null,
        clusterPrices: false,
      },
    });

    expect(legend.rows.map((row) => row.label)).toEqual([
      "Low for its venue type",
      "No pint price on the map",
    ]);
  });

  it("uses only type-relative copy when the scene has no pubs", () => {
    const legend = mapPriceLegend({
      kind: "default",
      renderedState: {
        priceBands: [
          { meaning: "type-relative", bucket: 0 },
          { meaning: "type-relative", bucket: 1 },
          { meaning: "type-relative", bucket: 2 },
          { meaning: "type-relative", bucket: 3 },
        ],
        storyColour: null,
        clusterPrices: false,
      },
    });

    expect(legend.rows.map((row) => row.label)).toEqual([
      "Low for its venue type",
      "Middle for its venue type",
      "High for its venue type",
      "No venue price on the map",
    ]);
    expect(legend.hint).not.toContain("Pub");
    expect(legend.hint).not.toContain("pint");
  });

  it("names selected drink and explains unknown prices", () => {
    const legend = mapPriceLegend({
      kind: "drink",
      label: "Whisky",
      noun: "Whisky",
      status: "ready",
      renderedState: ALL_RENDERED_STATE,
    });
    expect(legend.rows.map((row) => row.label)).toEqual([
      priceBandLegendLabel("cheap"),
      priceBandLegendLabel("average"),
      priceBandLegendLabel("expensive"),
      "No whisky price on the map",
    ]);
    expect(legend.ariaLabel).toContain("Whisky price");
    expect(legend.title).toBe("Whisky price bands");
    expect(legend.hint).toContain("unknown");
    expect(legend.hint).not.toContain("pint");
  });

  it("names coffee empty bands without pint or no-alcohol wording", () => {
    const noun = drinkLensPriceNoun("coffee");
    const legend = mapPriceLegend({
      kind: "drink",
      label: "Coffee",
      noun,
      status: "ready",
      renderedState: ALL_RENDERED_STATE,
    });
    expect(noun).toBe("coffee");
    expect(legend.title).toBe("Coffee price bands");
    expect(legend.rows.at(-1)?.label).toBe("No coffee price on the map");
    expect(legend.hint).toContain("Pin colours follow coffee prices");
    expect(legend.hint).not.toContain("pint");
    expect(JSON.stringify(legend)).not.toContain(NO_ALCOHOL_LENS_PRICE_NOUN);
  });

  it("keeps the no-alcohol title while using a positive sentence noun", () => {
    const legend = mapPriceLegend(
      {
        kind: "drink",
        label: "No-alcohol",
        noun: NO_ALCOHOL_LENS_PRICE_NOUN,
        status: "ready",
        renderedState: ALL_RENDERED_STATE,
      },
    );

    expect(legend.title).toBe("No-alcohol price bands");
    expect(legend.rows.at(-1)?.label).toBe(
      "No alcohol-free or soft drink price on the map",
    );
    expect(legend.hint).toContain("alcohol-free or soft drink prices");
    expect(legend.rows.at(-1)?.label).not.toContain("No no-alcohol");
  });

  it("keeps a truncated read painting trusted prices, saying so", () => {
    // A partial scan ANSWERED and its figures are already on the pins, so it
    // keeps the trusted-price sentence rather than borrowing the failure one.
    const partial = mapPriceLegend({
      kind: "drink",
      label: "Whisky",
      noun: "Whisky",
      status: "partial",
      renderedState: ALL_RENDERED_STATE,
    });
    expect(partial.hint).toContain("Pin colours follow whisky prices");
    expect(partial.hint).toContain("part of the list");
    expect(partial.hint).not.toContain("could not");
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

  it("says a read is still running rather than settling it early", () => {
    for (const status of ["loading", "idle"] as const) {
      expect(
        mapPriceLegend({
          kind: "drink",
          label: "Whisky",
          noun: "Whisky",
          status,
          renderedState: ALL_RENDERED_STATE,
        }).hint,
      ).toContain("Loading…");
    }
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

describe("mapPriceLegend colour rows under a failed read", () => {
  it("describes cached bands the scene still renders after a failed refresh", () => {
    const degraded = mapPriceLegend({
      kind: "drink",
      label: "Whisky",
      noun: "Whisky",
      status: "degraded",
      renderedState: {
        priceBands: [
          { meaning: "pint", bucket: 1 },
          { meaning: "pint", bucket: 3 },
        ],
        storyColour: null,
        clusterPrices: false,
      },
    });

    expect(degraded.rows.map((row) => row.tone)).toEqual(["amber", "grey"]);
    expect(degraded.hint).toContain("already loaded");
    expect(degraded.hint).not.toContain("no pub is coloured");
    expect(degraded.cluster?.note).toContain("plain disc");
    // A drink view prints no pint figure on a disc, so its note never claims one.
    expect(degraded.cluster?.note).not.toContain("cheapest");
  });

  it("keeps only the unknown band when no category price could be read", () => {
    const degraded = mapPriceLegend({
      kind: "drink",
      label: "Whisky",
      noun: "Whisky",
      status: "degraded",
      renderedState: UNKNOWN_RENDERED_STATE,
    });
    expect(degraded.rows.map((row) => row.tone)).toEqual(["grey"]);
    expect(degraded.title).toBe("Whisky prices unavailable");
    expect(degraded.ariaLabel).toContain("unavailable");
  });

  it("keeps the bands for every state that still colours pins", () => {
    for (const status of ["ready", "partial", "loading", "idle"] as const) {
      expect(
        mapPriceLegend({
          kind: "drink",
          label: "Whisky",
          noun: "Whisky",
          status,
          renderedState: ALL_RENDERED_STATE,
        }).rows,
      ).toHaveLength(4);
    }
  });
});

describe("map key inventory", () => {
  it("names the cluster reading, every venue shape, and every map mark", () => {
    const legend = mapPriceLegend({
      kind: "default",
      renderedState: {
        priceBands: ALL_RENDERED_STATE.priceBands,
        storyColour: "#d99f45",
        clusterPrices: true,
      },
    });

    // Owner decision 16 Oct 2026: the disc is neutral and says "from" the
    // cheapest listed price, in that price's own band colour, with the venue
    // count under it. The key says what the map paints and nothing else.
    expect(legend.cluster?.note).toBe(
      "A cluster is a plain disc. When a pub in it lists a pint price, it shows the cheapest one, in that price's own band colour, with how many venues it holds underneath. Otherwise it shows the venue count.",
    );
    expect(legend.cluster?.samplePriced).toBe(true);
    // No ring reading survives: a ring that carried a band could contradict the figure.
    expect(legend.cluster?.note).not.toMatch(/ring|most common|Grey/);
    expect(legend.cluster?.note).not.toContain("phone");
    expect(legend.shapes?.map((row) => row.id)).toEqual([
      "pub-drink",
      "bar",
      "late-food",
      "restaurant",
      "base-pub",
      "landmark",
    ]);
    expect(legend.marks?.map((row) => row.id)).toEqual([
      "your-location",
      "provisional",
      "tonight-opportunity",
      "pint-drop",
      "quiz",
      "sport",
      "deal",
      "music",
      "public-listing",
      "base-selected",
      "selected",
      "story-band",
    ]);
    expect(legend.marks?.some((row) => row.id === "aging-price")).toBe(false);
    expect(legend.marks?.[0]).toEqual({
      id: "your-location",
      label: "Blue centre with a pulse",
      detail: "Your approximate location.",
    });
    expect(legend.marks?.[1]?.detail).toBe(
      "A Pint Drop at this pub. A UK base pub keeps only the dot.",
    );
    expect(legend.routeMarks?.map((row) => row.id)).toEqual([
      "crawl-stop",
      "walking-route",
      "straight-route",
      "leg-time",
      "chosen-way",
      "story-corridor",
    ]);
    expect(legend.routeMarks.at(-1)?.detail).toContain("place story");
    expect(legend.routeMarks.find((row) => row.id === "walking-route")?.colour).toBe(
      "var(--route-line)",
    );
    expect(legend.routeMarks.find((row) => row.id === "straight-route")?.colour).toBe(
      "var(--route-line)",
    );
    expect(legend.routeMarks.find((row) => row.id === "story-corridor")?.colour).toBe(
      "#d99f45",
    );
    expect(legend.noAlcoholNote).toContain("no separate pin");
  });

  it("does not declare inactive story marks", () => {
    const legend = mapPriceLegend({
      kind: "default",
      renderedState: ALL_RENDERED_STATE,
    });

    expect(legend.marks.map((row) => row.id)).not.toContain("story-band");
    expect(legend.routeMarks.map((row) => row.id)).not.toContain(
      "story-corridor",
    );
  });

  it("keeps pint reports outside selected lens and base-pin authority", () => {
    const drink = mapPriceLegend({
      kind: "drink",
      label: "No-alcohol",
      noun: NO_ALCOHOL_LENS_PRICE_NOUN,
      status: "ready",
      renderedState: ALL_RENDERED_STATE,
    });
    const food = mapPriceLegend({
      kind: "food",
      renderedState: UNKNOWN_RENDERED_STATE,
    });

    expect(
      drink.marks.find((row) => row.id === "provisional")?.detail,
    ).toBe(
      "A Pint Drop at this pub. It doesn't set the selected drink band. A UK base pub keeps only the dot.",
    );
    expect(
      food.marks.find((row) => row.id === "provisional")?.detail,
    ).toBe(
      "A Pint Drop at this pub. It doesn't set a food pin's colour. A UK base pub keeps only the dot.",
    );
  });

  it("answers the Spoons value lens in its own words, and no pound figure", () => {
    const legend = mapPriceLegend({
      kind: "spoons",
      modalMilliunits: 12_785,
      renderedState: {
        priceBands: [
          { meaning: "spoons", bucket: 0 },
          { meaning: "spoons", bucket: 1 },
          { meaning: "spoons", bucket: 2 },
          { meaning: "spoons", bucket: 3 },
        ],
        storyColour: null,
        clusterPrices: false,
      },
    });
    expect(legend.title).toBe("Spoons value key");
    expect(legend.rows).toEqual([
      { label: "More than 12.8 units", symbol: "More", tone: "green" },
      { label: "12.8 units", symbol: "Usual", tone: "amber" },
      { label: "Less than 12.8 units", symbol: "Less", tone: "red" },
      { label: "Not in the ranking", symbol: "?", tone: "grey" },
    ]);
    expect(legend.hint).toContain("not a pint price");
    expect(legend.hint).toContain(SPOONS_VALUE_RESPONSIBLE_LINE);
    // The disc carries no band under the lens either; the pins do.
    expect(legend.cluster?.note).toContain("value band");
    expect(legend.cluster?.note).toContain("plain disc");
    expect(legend.priceCapFilter).toBe(false);
    expect(legend.noAlcoholNote).toBeNull();
    expect(
      legend.marks.find((row) => row.id === "provisional")?.detail,
    ).toBe(
      "A Pint Drop at this pub. It doesn't set a pin's value band. A UK base pub keeps only the dot.",
    );
  });

  it("prints only the Spoons bands the map is drawing", () => {
    const legend = mapPriceLegend({
      kind: "spoons",
      modalMilliunits: 12_785,
      renderedState: {
        priceBands: [{ meaning: "spoons", bucket: 3 }],
        storyColour: null,
        clusterPrices: false,
      },
    });
    expect(legend.rows).toEqual([
      { label: "Not in the ranking", symbol: "?", tone: "grey" },
    ]);
    expect(legend.cluster?.note).toBe(
      "No pub in view is in the ranking. A cluster shows every venue in it.",
    );
  });
});
