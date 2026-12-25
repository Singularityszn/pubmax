import { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { describe, expect, it, vi } from "vitest";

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

import DrinkBrandAreaLandingPage, {
  generateMetadata,
} from "@/app/area/[slug]/drink/[brand]/page";

import DrinkBrandAreaLandingImage from "@/app/area/[slug]/drink/[brand]/opengraph-image";
import {
  loadDrinkBrandAreaLanding,
} from "@/lib/drinkBrandAreaLanding.server";
import { formatObservedDate } from "@/lib/dataFreshness";
import { formatPricedLandingPublisherStatus } from "@/lib/pricedLanding";

function hrefFor(pathname: string, params: Record<string, string>): string {
  const query = new URLSearchParams(params);
  return `${pathname}?${query.toString()}`;
}

function htmlHref(href: string): string {
  return href.replaceAll("&", "&amp;");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

describe("governed drink brand by Night Area landing page", () => {
  it("renders the answer, shared date, one map arrival, exact pub links, and row contribution URLs", async () => {
    const landing = await loadDrinkBrandAreaLanding("clapham", "guinness");
    expect(landing).not.toBeNull();

    const page = await DrinkBrandAreaLandingPage({
      params: Promise.resolve({ slug: "clapham", brand: "guinness" }),
    });
    const html = renderToStaticMarkup(page);
    const firstRow = landing!.rows[0]!;
    const median = `The median ${landing!.brandLabel} price across ${landing!.totalPricedVenues} pubs is £${landing!.areaEstimate!.priceGbp.toFixed(2)}.`;
    expect(html).toContain(median);
    expect((await generateMetadata({ params: Promise.resolve({ slug: "clapham", brand: "guinness" }) })).description).toContain(median);
    // Never ?q=<area name>: that is a free-text VENUE filter, so it narrows the
    // map to whatever pubs carry the area's words. The arrival is the pub the
    // page ranks first.
    const mapHref = hrefFor("/map", {
      sel: firstRow.venueId,
      brand: landing!.brandSlug,
    });

    expect(html).toContain(`>Cheapest ${landing!.brandLabel} pints in ${landing!.areaName}</h1>`);
    expect(html).toContain(`is <strong>£${firstRow.priceGbp.toFixed(2)}</strong> at `);
    expect(html).not.toContain(formatPricedLandingPublisherStatus(firstRow.publisher));
    expect(landing!.collectedAt).not.toBeNull();
    expect(html).not.toContain(`Collected ${formatObservedDate(new Date(landing!.collectedAt!))}.`);
    expect(html.match(new RegExp(`href="${escapeRegExp(htmlHref(mapHref))}"`, "g"))).toHaveLength(1);
    expect(html).not.toContain("q=Clapham");
    expect(html).not.toContain("drink=beer");
    expect(html.match(/<ol\b/g)).toHaveLength(1);
    expect(html.match(/<ol\b[^>]*\brole="list"/g)).toHaveLength(1);
    expect(
      html.match(
        /class="[^"]*\bdrinkBrandDirectory__row\b[^"]*"/g,
      ),
    ).toHaveLength(landing!.rows.length);
    expect(html).not.toContain('aria-label="Rank');
    expect(html.match(/href="\/pubs\/[^"#]+#ledger"/g)).toHaveLength(landing!.rows.length);

    for (const row of landing!.rows) {
      const ledgerHref = `/pubs/${encodeURIComponent(row.venueId)}#ledger`;
      const contributionHref = hrefFor("/map", {
        sel: row.venueId,
        brand: landing!.brandSlug,
        log: "1",
      });

      expect(html).toContain(`href="${htmlHref(ledgerHref)}"`);
      expect(html.match(new RegExp(`href="${escapeRegExp(htmlHref(contributionHref))}"`, "g"))).toHaveLength(1);
      expect(html).toContain("Log this price");
    }
  });

  it("qualifies a nearby pub in both the visible answer and the search description", async () => {
    const params = Promise.resolve({ slug: "clapham", brand: "amstel" });
    const answer = "pint around Clapham is £4.00 at The Nott, Vauxhall, near Clapham (Amstel, checked";
    expect((await generateMetadata({ params })).description).toContain(answer);
    const html = renderToStaticMarkup(await DrinkBrandAreaLandingPage({ params }));
    expect(html).toContain(answer);
  });

  it("draws its own Open Graph card and 404s an unpublished pair", async () => {
    await expect(
      DrinkBrandAreaLandingImage({
        params: Promise.resolve({ slug: "clapham", brand: "peroni" }),
      }),
    ).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/);

    const landing = (await loadDrinkBrandAreaLanding("clapham", "guinness"))!;
    const response = await DrinkBrandAreaLandingImage({
      params: Promise.resolve({ slug: "clapham", brand: "guinness" }),
    });
    const html = renderToStaticMarkup(
      (response as unknown as { element: ReactElement }).element,
    );

    // The card draws each letter in its own box.
    expect(html.replace(/<[^>]+>/g, "")).toContain("CheapestGuinnesspintsinClapham");
    expect(html).not.toContain(
      formatPricedLandingPublisherStatus(landing.rows[0]!.publisher),
    );
    expect(html).toContain(`£${landing.rows[0]!.priceGbp.toFixed(2)}`);
  });
});
