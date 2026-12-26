import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as bundle from "@/lib/ukPriceBundle.server";

vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
// A record that cites two different articles, as an unreconciled cache entry would.
vi.mock("@/lib/historic", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/historic")>();
  return {
    ...actual,
    loadHistoricPubs: async () => {
      const pubs = await actual.loadHistoricPubs();
      const base = pubs.find((pub) => pub.slug === "black-lion")!;
      const doubled = {
        ...base,
        slug: "two-identities",
        facts: [
          ...base.facts,
          { source: "wikipedia" as const, fact: "A namesake elsewhere.", sourceRef: "https://en.wikipedia.org/wiki/Black_Lion,_Kilburn" },
        ],
      };
      return [...pubs, doubled];
    },
  };
});

import HistoricDetailPage from "@/app/historic/[slug]/page";

async function historicSchema(slug: string) {
  const document = renderToStaticMarkup(
    await HistoricDetailPage({ params: Promise.resolve({ slug }) }),
  );
  const script = document.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/);
  expect(script).not.toBeNull();
  return { document, schema: JSON.parse(script![1]!) };
}

describe("historic pub identity markup", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("shows the dated listed pint from the pub menu when the historic record has no price", async () => {
    const venueId = "venue-7m6z5y";
    const lookup = vi.spyOn(bundle, "ukPriceBundleRowsFor").mockResolvedValue({
      status: "ready",
      rows: [{
        venueId, name: "Archway Tavern", category: "beer", drinkLabel: "House lager", servingSize: "pint",
        standing: "listed", lane: "site-harvest", publisher: "Archway Tavern", sourceUrl: "https://example.com/menu",
        priceGbp: 5.25, observedAt: "2026-10-18T12:00:00Z", basis: null, sampleSize: null,
      }],
    });
    const { document } = await historicSchema("archway-tavern");
    expect(lookup).toHaveBeenCalledWith(venueId);
    expect(document).toContain("£5.25");
    expect(document).toContain('dateTime="2026-10-18"');
    expect(document).toContain(`href="/pubs/${venueId}"`);
    expect(document).not.toContain("No price logged");
  });

  it("makes no empty-price claim or logging invitation when a menu read fails", async () => {
    vi.spyOn(bundle, "ukPriceBundleRowsFor").mockResolvedValue({ status: "unavailable", rows: [] });
    const { document } = await historicSchema("archway-tavern");
    expect(document).not.toContain('aria-label="Pint price"');
  });

  it.each([
    ["black-lion", "Black_Lion,_Hammersmith", "Black_Lion,_Kilburn"],
    ["white-lion", "The_White_Lion,_Putney", "White_Lion,_Covent_Garden"],
    ["the-old-pack-horse", "Old_Pack_Horse", "The_Old_Pack_Horse,_Chiswick"],
  ])("describes only the verified %s", async (slug, article, namesake) => {
    const { document, schema } = await historicSchema(slug);
    expect(schema["@type"]).toBe("LandmarksOrHistoricalBuildings");
    expect(schema.sameAs).toEqual([`https://en.wikipedia.org/wiki/${article}`]);
    expect(document).not.toContain(`href="https://en.wikipedia.org/wiki/${namesake}"`);
    expect(document).toContain(`href="https://en.wikipedia.org/wiki/${article}"`);
  });
});
