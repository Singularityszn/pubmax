// @vitest-environment jsdom

import { createElement } from "react";
import { priceBandLegendLabel } from "@/lib/priceBand";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import MapKey from "@/components/map/MapKey";
import type { MapPriceLegendModel } from "@/lib/mapPriceLegend";
import { mapPriceLegend } from "@/lib/mapPriceLegend";

describe("MapKey", () => {
  const renderedState = {
    priceBands: [
      { meaning: "pint", bucket: 0 },
      { meaning: "pint", bucket: 1 },
      { meaning: "pint", bucket: 2 },
      { meaning: "pint", bucket: 3 },
    ] as const,
    storyColour: null,
    clusterPrices: false,
  };
  const html = renderToStaticMarkup(
    createElement(MapKey, {
      legend: mapPriceLegend({
        kind: "default",
        renderedState,
      }),
    }),
  );
  const storyHtml = renderToStaticMarkup(
    createElement(MapKey, {
      legend: mapPriceLegend({
        kind: "default",
        renderedState: {
          ...renderedState,
          storyColour: "#d99f45",
          clusterPrices: false,
        },
      }),
    }),
  );

  it("pairs every colour band with a symbol and visible price text", () => {
    expect(html).toContain(priceBandLegendLabel("cheap"));
    expect(html).toContain(priceBandLegendLabel("average"));
    expect(html).toContain(priceBandLegendLabel("expensive"));
    expect(html).toContain("No pint price on the map");
    expect(html).toContain("mapKeyPriceCode");
    expect(html).toContain("Your approximate location");
    expect(html).toContain("Place in the Events overlay for tonight");
    expect(html).toContain("UK base pub you selected");
  });

  it("keeps decorative colour and shape samples out of the accessibility tree", () => {
    const host = document.createElement("div");
    host.innerHTML = html;
    const samples = host.querySelectorAll(".mapKeyPriceSwatch, .mapKeyMarker");
    expect(samples.length).toBeGreaterThan(0);
    for (const sample of samples) {
      expect(sample.getAttribute("aria-hidden")).toBe("true");
      const description = sample.nextElementSibling;
      expect(description?.textContent?.trim()).toBeTruthy();
      expect(description?.closest('[aria-hidden="true"]')).toBeNull();
    }
  });

  it("uses semantic sections and expandable detail groups", () => {
    expect(html).toContain("<h3");
    expect(html).toContain("<details");
    expect(html).toContain("<summary>Pin shapes</summary>");
    expect(html).toContain("<summary>Dots and rings</summary>");
    expect(html).toContain("<summary>Routes</summary>");
    expect(storyHtml).toContain("Broad translucent line");
    expect(storyHtml).toContain("place story you chose");
  });

  it("draws routed, estimated, and story lines as different marks", () => {
    const css = readFileSync(
      join(process.cwd(), "components/map/mapKey.css"),
      "utf8",
    );

    expect(css).toMatch(
      /\.mapKeyMarker--walking-route::before\s*{[^}]*height:\s*3px/,
    );
    expect(css).toMatch(
      /\.mapKeyMarker--straight-route::before\s*{[^}]*border-top:\s*3px dashed/,
    );
    expect(css).toMatch(
      /\.mapKeyMarker--story-corridor::before\s*{[^}]*height:\s*12px[^}]*filter:\s*blur\(2px\)/,
    );
    expect(storyHtml.match(/--map-key-marker-colour:var\(--route-line\)/g)).toHaveLength(
      3,
    );
    expect(css).toMatch(/\.mapKeyMarker--leg-time::before\s*{[^}]*border-radius:\s*var\(--radius-pill\)/);
    expect(css).toMatch(/\.mapKeyMarker--chosen-way::before\s*{[^}]*border-top:\s*4px dotted/);
    expect(storyHtml).toContain(
      'mapKeyMarker--story-corridor" style="--map-key-marker-colour:#d99f45',
    );
    expect(css).toMatch(
      /\.mapKeyMarker--story-corridor::before\s*{[^}]*background:\s*var\(--map-key-marker-colour\)/,
    );
  });

  it("omits undeclared sections and notes", () => {
    const sparseLegend: MapPriceLegendModel = {
      rows: [],
      otherLimits: null,
      priceCapFilter: true,
      ariaLabel: "Sparse key",
      title: "Sparse key",
      hint: "No declared states.",
      cluster: null,
      shapes: [],
      marks: [],
      routeMarks: [],
      noAlcoholNote: null,
    };
    const sparseHtml = renderToStaticMarkup(
      createElement(MapKey, { legend: sparseLegend }),
    );

    expect(sparseHtml).not.toContain(">Clusters<");
    // The trust explainer ("Why this colour?") always renders, independent of
    // the legend's declared rows/shapes/marks/routes - only the conditional
    // per-legend detail sections are gated here.
    expect(sparseHtml).not.toContain('class="mapKeyDetails"');
  });
});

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

  it("shows a venue count on a coloured default map where no pin says a price", () => {
    // A demo seed paints a pub's band without giving its disc a figure.
    expect(
      sampleFor(
        mapPriceLegend({
          kind: "default",
          renderedState: { priceBands: pintBands, storyColour: null, clusterPrices: false },
        }),
      ),
    ).toBe("12");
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
