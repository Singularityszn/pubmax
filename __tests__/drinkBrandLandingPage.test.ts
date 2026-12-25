import { renderToStaticMarkup } from "react-dom/server";

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("next/og", () => ({
  ImageResponse: class ImageResponse {
    element: unknown;

    constructor(element: unknown) {
      this.element = element;
    }
  },
}));

vi.mock("@/lib/siteUrlConfig.mjs", () => ({
  PRODUCTION_SITE_ORIGIN: "https://example.test",
}));

vi.mock("next/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  return {
    ...actual,
    useRouter: () => ({
      back: () => undefined,
      forward: () => undefined,
      refresh: () => undefined,
      push: () => undefined,
      replace: () => undefined,
      prefetch: () => Promise.resolve(),
    }),
  };
});

import DrinkBrandLandingPage from "@/app/drink/[slug]/page";
import {
  loadDrinkBrandLanding,
} from "@/lib/drinkBrandLanding.server";
import { loadDrinkBrandAreaLandings } from "@/lib/drinkBrandAreaLanding.server";
import { formatObservedDate, PINT_DATASET_OBSERVED_AT } from "@/lib/dataFreshness";
import { loadMapSelectableVenueIds } from "@/lib/mapEagerVenueIndex.server";
import { defined } from "@/__tests__/helpers/defined";

describe("governed drink brand landing page", () => {
  it("renders the answer, both destinations and twenty rows without attribution", async () => {
    const page = await DrinkBrandLandingPage({
      params: Promise.resolve({ slug: "guinness" }),
    });
    const html = renderToStaticMarkup(page);

    expect(html).toContain("Cheapest Guinness pints in London");
    expect(html).toContain("The cheapest listed Guinness pint in London is <strong>£3.09</strong> at ");
    // ?brand= alone: decodeDrinkLens already fills the category from the brand,
    // and PubMap excludes beer from the selected lens, so ?drink=beer would
    // not select a lens. The log destination names the venue the composer opens
    // for.
    expect(html).toContain('href="/map?brand=guinness"');
    const logHref = html.match(
      /href="\/map\?sel=([^"&]+)&amp;brand=guinness&amp;log=1"/,
    );
    expect(logHref).not.toBeNull();
    // The composer can only arm for a pub the map RESOLVES, and the map only
    // resolves what its eager shard carries: the cheapest Guinness pint in
    // London sits in a lazy borough shard, so rank 1 is not that pub.
    const selectable = await loadMapSelectableVenueIds();
    expect(selectable?.has(decodeURIComponent(defined(logHref![1])))).toBe(true);
    expect(html).not.toContain("drink=beer");
    // Derived from the bundle's own collection stamp, so a re-collection moves
    // one value rather than every page test that prints the date.
    const collectedLine = `Collected ${formatObservedDate(PINT_DATASET_OBSERVED_AT)}.`;
    expect(html).not.toContain(collectedLine);
    expect(html.match(/<ol class="drinkBrandDirectory__list" role="list"/g)).toHaveLength(1);
    expect(
      html.match(/<li class="[^"]*\bdrinkBrandDirectory__row\b[^"]*"/g),
    ).toHaveLength(20);
    // The count discloses the cap rather than implying twenty is everything.
    const landing = await loadDrinkBrandLanding("guinness");
    expect(landing!.totalPricedVenues).toBeGreaterThan(landing!.rows.length);
    expect(html).toContain(
      `Showing ${landing!.rows.length} of ${landing!.totalPricedVenues} pubs`,
    );
    // Rank is presentational: the ordered list already carries position, and a
    // name on a bare span is prohibited so an aria-label there is dropped.
    expect(html).not.toContain('aria-label="Rank');
    expect(html).toMatch(/class="drinkBrandDirectory__rank" aria-hidden="true"/);
    // The pub reads by its own name; the operator suffix the dataset files is
    // dropped (lib/venueDisplay.ts#displayVenueName).
    expect(html).toContain('"name":"J.J. Moon\'s"');
    expect(html).not.toContain("J.J. Moon's - JD Wetherspoon");
    expect(html).not.toContain("Pint Prices");
    expect(html).not.toContain("href=\"https://www.pint-prices.com/pub/");
    expect(html.match(/href="\/pubs\/[^"#]+#ledger"/g)).toHaveLength(20);

    const areaLandings = await loadDrinkBrandAreaLandings();
    const guinnessAreas = areaLandings.filter((pair) => pair.brandSlug === "guinness");
    expect(guinnessAreas.length).toBeGreaterThan(0);
    for (const pair of guinnessAreas) {
      expect(html).toContain(
        `href="/area/${pair.areaSlug}/drink/guinness"`,
      );
      expect(html).toContain(`>${pair.areaName.replaceAll("&", "&amp;").replaceAll("'", "&#x27;")}</a>`);
    }
    expect(html).not.toMatch(/href="\/area\/[^"/]+"/);
  });
});
