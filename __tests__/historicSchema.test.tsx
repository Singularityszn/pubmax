import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as bundle from "@/lib/ukPriceBundle.server";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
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

  it("keeps a single unambiguous Wikipedia identity", async () => {
    const { schema } = await historicSchema("prospect-of-whitby");
    expect(schema["@type"]).toBe("LandmarksOrHistoricalBuildings");
    expect(schema.sameAs).toEqual(["https://en.wikipedia.org/wiki/Prospect_of_Whitby"]);
  });

  it("does not equate the pub with a photographic print that cites it", async () => {
    const { document, schema } = await historicSchema("the-grapes");
    expect(schema.sameAs).toEqual(["https://en.wikipedia.org/wiki/The_Grapes,_Limehouse"]);
    expect(document).toContain('href="https://www.alastairhiltonphotographer.com/product-page/the-grapes"');
  });

  it("asserts no landmark when the cited identities are unreconciled", async () => {
    const { document, schema } = await historicSchema("two-identities");
    expect(schema["@type"]).toBe("WebPage");
    expect(schema.url).toBe("https://pubmaxxing.com/historic/two-identities");
    for (const claim of ["sameAs", "description", "address", "geo"]) {
      expect(schema).not.toHaveProperty(claim);
    }
    expect(document).toContain('href="https://en.wikipedia.org/wiki/Black_Lion,_Hammersmith"');
    expect(document).toContain('href="https://en.wikipedia.org/wiki/Black_Lion,_Kilburn"');
  });

  it("cites a source only for words that source wrote", async () => {
    const { document } = await historicSchema("the-old-pack-horse");
    const text = document.replace(/<[^>]+>/g, "");
    expect(text).toContain("The lead above is cited from Wikipedia.");
    expect(text).toContain("Fuller, Smith &amp; Turner, who ran the local brewery.Cited from Wikipedia");
    expect(text).toContain("strong local character.Our note · Read more on Wikipedia");
    expect(text).toContain("Pub in Chiswick, LondonFrom Wikidata · Read more on Wikipedia");
  });

  it("describes only the verified Hammersmith Black Lion", async () => {
    const { document, schema } = await historicSchema("black-lion");
    expect(schema["@type"]).toBe("LandmarksOrHistoricalBuildings");
    expect(schema.sameAs).toEqual(["https://en.wikipedia.org/wiki/Black_Lion,_Hammersmith"]);
    expect(document).not.toContain('href="https://en.wikipedia.org/wiki/Black_Lion,_Kilburn"');
    expect(document).toContain('href="https://en.wikipedia.org/wiki/Black_Lion,_Hammersmith"');
  });
});
