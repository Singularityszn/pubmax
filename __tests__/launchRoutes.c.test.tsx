import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { describe, expect, it, vi } from "vitest";

// docs/design/LAUNCH_SCREENS.md: every launch route carries ONE primary
// action, painted by the Screen primitive (components/ui/screen.tsx) and
// marked `data-primary-action`. Group c of the wave-2 surface audit (issue
// #1354): /borough, /borough/[slug], /crawls, /crawls/[slug], /drinks,
// /drink/[slug], /historic, /historic/[slug], /pint-index and
// /pint-index/[month].
//
// Each surface renders the way a first-time visitor meets it: signed out, with
// the live session answered, every network read settled, and the chrome
// another track owns stubbed to nothing. The mock block is the one
// __tests__/coreUiAudit.test.ts renders its launch routes under, so the count
// is a fact about the page a reader sees, not about the source. The server
// pages read their bundled packs from disk, the way a request does; a dynamic
// route renders one shipped slug, named in its test.

vi.mock("server-only", () => ({}));
vi.mock("next/dynamic", () => ({
  default: () => () => null,
}));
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
vi.mock("@/components/auth/SignInButton", () => ({ default: () => null }));
vi.mock("@/components/brand/PubmaxxWordmark", () => ({ default: () => null }));
vi.mock("@/components/nav/MessagesLink", () => ({ default: () => null }));
vi.mock("@/components/nav/NotificationBell", () => ({ default: () => null }));
vi.mock("@/components/ThemeToggle", () => ({ default: () => null }));
vi.mock("@/lib/analytics", () => ({
  analyticsCollectionAllowed: () => false,
  trackEvent: vi.fn(),
}));
vi.mock("@/lib/cityPreference", () => ({
  mapHrefForCity: () => "/map",
  preferredCityMapHref: () => "/choose-city",
  readPreferredCity: () => null,
  subscribePreferredCity: () => () => {},
  writePreferredCity: () => undefined,
}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/nav/NowSegment", () => ({ default: () => null }));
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
vi.mock("@/components/desktop/AreaNewsRail", () => ({ default: () => null }));
vi.mock("@/components/discovery/DealsTonightLane", () => ({ default: () => null }));
vi.mock("@/components/discovery/MusicTonightLane", () => ({ default: () => null }));
vi.mock("@/components/founding/FoundersWallLink", () => ({ default: () => null }));
vi.mock("@/components/profile/HandleAvatar", () => ({ default: () => null }));
vi.mock("@/components/pal/PalPortrait", () => ({ default: () => null }));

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
    expect(rendered).toContain("Download the CSV");
    expect(rendered).toContain("Borough league table");
  });
});
