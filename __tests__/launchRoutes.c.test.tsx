import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { describe, expect, it, vi } from "vitest";
import type { PintIndexFigures } from "@/lib/pintIndexFigures.server";

// docs/design/LAUNCH_SCREENS.md: every launch route carries ONE primary
// action, painted by the Screen primitive (components/ui/screen.tsx) and
// marked `data-primary-action`. Group c of the wave-2 surface audit (issue
// #1354): /borough, /borough/[slug], /crawls, /crawls/[slug], /drinks,
// /drink/[slug], /historic, /historic/[slug], /pint-index and
// /pint-index/[month].
//
// Each surface renders the way a first-time visitor meets it: signed out, with
// the live session answered, every network read settled, and the chrome
// another track owns stubbed to nothing, so the count
// is a fact about the page a reader sees, not about the source. The server
// pages read their bundled packs from disk, the way a request does; a dynamic
// route renders one shipped slug, named in its test.

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-nonce": "test-nonce" }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  permanentRedirect: () => {
    throw new Error("permanentRedirect");
  },
  usePathname: () => "/",
  useRouter: () => ({
    prefetch: () => Promise.resolve(),
    push: () => undefined,
    replace: () => undefined,
  }),
  // /crawls reads its shared poster off `?s=`, so the search is a hoisted
  // cell the poster test may fill; every other route meets an empty query.
  useSearchParams: () => new URLSearchParams(SEARCH.current),
}));
vi.mock("@/lib/analytics", () => ({
  analyticsCollectionAllowed: () => false,
  trackEvent: vi.fn(),
}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/auth/useViewerHandle", () => ({ useViewerHandle: () => null }));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: null,
    loading: false,
    configured: false,
    identityResolved: true,
    accountRevision: 0,
  }),
}));
vi.mock("@/components/auth/useViewerSession", () => ({
  useViewerSession: () => ({
    phase: "signed-out",
    signedIn: false,
    signedOut: true,
    unresolved: false,
  }),
}));
// A build ships these three packs. Without the build, each reads every UK price on demand,
// which takes far longer than the page under test, so the pages get a small pack here.
vi.mock("@/lib/embedBadge.server", () => ({ readBadge: async () => null }));
vi.mock("@/lib/searchPubPages.server", () => ({ searchPubPages: async () => new Map() }));
vi.mock("@/lib/pintIndexFigures.server", async () => {
  const { DRINK_CATEGORIES } = await import("@/lib/drinks");
  const { PRICED_LANDING_PUBLICATION_FLOORS } = await import("@/lib/pricedLanding");
  const counts = Object.fromEntries(DRINK_CATEGORIES.map((category) => [category, 1])) as PintIndexFigures["pricedPubs"]["coverage"]["counts"];
  return {
    loadPintIndexFigures: async () => ({
      pricedPubs: { coverage: { total: 2, pricedPubs: 1, counts }, status: "ready" },
      arrivals: [{ id: "venue-soho-1", borough: "Westminster", priceGbp: 4.5 }],
      seedPubs: [],
      regions: [{
        city: "manchester",
        displayName: "Manchester",
        pubs: Array.from({ length: PRICED_LANDING_PUBLICATION_FLOORS.area }, (_, i) => ({
          id: `venue-manchester-${i}`, name: `Manchester Pub ${i}`, priceGbp: 4.2,
          pintName: "Bitter", publisher: null, observedOn: "2026-12-20",
        })),
      }],
    } satisfies PintIndexFigures),
  };
});

const SEARCH = vi.hoisted(() => ({ current: "" }));

import BoroughPage from "@/app/borough/[slug]/page";
import CrawlsPageClient from "@/app/crawls/CrawlsPageClient";
import CrawlStoryPoster from "@/app/crawls/[slug]/CrawlStoryPoster";
import HistoricPage from "@/app/historic/page";
import HistoricDetailPage from "@/app/historic/[slug]/page";
import PintIndexPage from "@/app/pint-index/page";
import { encodeCrawlStory } from "@/lib/crawlStory";
import type { DurableStory } from "@/lib/crawlStoryStore";

function primaryCount(rendered: string): number {
  return rendered.match(/data-primary-action/g)?.length ?? 0;
}

// A shared crawl the way a link carries it: the whole story in `?s=`.
const SHARED_STORY = encodeCrawlStory({
  title: "A Soho wander",
  caption: "Three rooms, one afternoon.",
  vibeTags: ["quiet pint"],
  stops: [
    { venueId: "venue-soho-1", name: "The Coach and Horses", priceGbp: 6.2 },
    { venueId: "venue-soho-2", name: "The French House", priceGbp: null },
  ],
});

// A durable Crawl Story as the store hands it back: stop names and map links
// already resolved on the server, no author. There is no shipped slug for this
// route, because every durable story is written by a drinker, so the audit
// renders the poster with a fixture the store's read shape describes.
const DURABLE_STORY: DurableStory = {
  slug: "a-soho-wander",
  title: "A Soho wander",
  summary: "Three rooms, one afternoon.",
  visibility: "public",
  vibeTags: ["quiet pint"],
  authorHandle: null,
  authorOwned: false,
  stops: [
    {
      venueId: "venue-soho-1",
      venueName: "The Coach and Horses",
      venueMapUrl: "/map?sel=venue-soho-1",
      priceGbp: 6.2,
      position: 0,
    },
    {
      venueId: "venue-soho-2",
      venueName: "The French House",
      venueMapUrl: "/map?sel=venue-soho-2",
      priceGbp: null,
      position: 1,
    },
  ],
  totalGbp: 6.2,
  createdAt: "2026-09-01T12:00:00.000Z",
};

describe("launch routes (group c) carry one primary action", () => {
  it("opens the exact pub from the first listed pint on the Richmond guide", async () => {
    const html = renderToStaticMarkup(
      await BoroughPage({ params: Promise.resolve({ slug: "richmond-upon-thames" }) }),
    );
    const introduction = html.split('class="screenPrimary"')[0];
    expect(introduction).toMatch(/is <strong>£[0-9.]+<\/strong> at <a[^>]*href="\/map\?sel=venue-[^"]+"[^>]*>[^<]+<\/a>/);
  });

  it("/crawls carries one primary action on a shared poster (?s=)", () => {
    SEARCH.current = `s=${SHARED_STORY}`;
    try {
      const rendered = renderToStaticMarkup(createElement(CrawlsPageClient, { encodedStory: SHARED_STORY }));
      expect(primaryCount(rendered)).toBe(1);
      expect(rendered).toMatch(
        /class="screenPrimary" data-primary-action=""><a[^>]*href="\/map\?mode=build&amp;pubs=venue-soho-1%2Cvenue-soho-2"[^>]*>Start this crawl<\/a>/,
      );
      expect(rendered).toMatch(/<h1[^>]*>A Soho wander<\/h1>/);
      expect(rendered).not.toContain("crawlPrimaryBtn");
    } finally {
      SEARCH.current = "";
    }
  });

  it("/crawls/[slug] carries one primary action", () => {
    const rendered = renderToStaticMarkup(
      createElement(CrawlStoryPoster, { story: DURABLE_STORY, slug: DURABLE_STORY.slug }),
    );
    expect(primaryCount(rendered)).toBe(1);
    expect(rendered).toMatch(
      /class="screenPrimary" data-primary-action=""><a[^>]*href="\/map\?mode=build&amp;pubs=venue-soho-1%2Cvenue-soho-2"[^>]*>Start this crawl<\/a>/,
    );
    expect(rendered).toMatch(/<h1[^>]*>A Soho wander<\/h1>/);
    expect(rendered).not.toContain("storyPrimaryBtn");
  });

  it("/historic carries one primary action", async () => {
    const rendered = renderToStaticMarkup(
      await HistoricPage({ searchParams: Promise.resolve({}) }),
    );
    expect(primaryCount(rendered)).toBe(1);
    expect(rendered).toMatch(
      /class="screenPrimary" data-primary-action=""><a[^>]*href="\/map"[^>]*>Open the map<\/a>/,
    );
    expect(rendered).toMatch(/class="screenSecondary"><a[^>]*href="\/crawls"[^>]*>See crawl routes<\/a>/);
  });

  it("/historic/[slug] carries one primary action (prospect-of-whitby)", async () => {
    const rendered = renderToStaticMarkup(
      await HistoricDetailPage({ params: Promise.resolve({ slug: "prospect-of-whitby" }) }),
    );
    expect(primaryCount(rendered)).toBe(1);
    expect(rendered).toMatch(
      /class="screenPrimary" data-primary-action=""><a[^>]*href="\/map\?sel=venue-[^"]+"[^>]*>Open on the map<\/a>/,
    );
    expect(rendered).toMatch(
      /class="screenSecondary"><a[^>]*href="\/map\?mode=build&amp;pubs=venue-[^"]+"[^>]*>Plan a night<\/a>/,
    );
    expect(rendered).toMatch(/<h1[^>]*>Prospect of Whitby<\/h1>/);
    expect(rendered).not.toContain("hdActionPrimary");
  });

  it("/pint-index carries one primary action", async () => {
    const rendered = renderToStaticMarkup(await PintIndexPage({}));
    expect(primaryCount(rendered)).toBe(1);
    expect(rendered).toMatch(
      /class="screenPrimary" data-primary-action=""><a[^>]*href="\/map"[^>]*>Open the map<\/a>/,
    );
    expect(rendered).not.toMatch(/\bdownload\b|\bcsv\b|DataDownload|"distribution"/i);
    expect(rendered).toContain("Regional Pint Index");
    expect(rendered).toContain("Citation for Manchester");
    expect(rendered).toContain("Borough league table");
  });
});
