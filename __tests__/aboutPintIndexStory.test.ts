import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PintIndexSnapshot } from "@/lib/pintIndex";

const fixtures = vi.hoisted(() => ({
  snapshot: null as unknown,
  archive: vi.fn(async (): Promise<{ archive: { month: string }; observations: { pricePence: number }[] }[]> => []),
  stats: {
    pubsTracked: 2_796,
    pintPricesObserved: 2_796,
    cheapestPint: 4,
    dearestPint: 8,
    averagePint: 6,
    boroughsCovered: 33,
    historicPubsCited: 10,
    citiesCovered: 3,
  },
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));

// SiteNav is a client shell with pathname/auth hooks; the about story pins
// only the server-rendered prose and brand-first hero markup.
vi.mock("@/components/nav/SiteNav", () => ({
  default: () => createElement("nav", { "data-testid": "site-nav", "aria-label": "PUBMAXX" }),
}));

vi.mock("@/lib/aboutStats", () => ({
  loadAboutStats: async () => fixtures.stats,
}));

vi.mock("@/lib/homeCardFigures.server", () => ({ loadHomeCardFigures: async () => null }));

vi.mock("@/lib/publicPintIndexSnapshot.server", () => ({
  loadPublicPintIndexSnapshot: async () => fixtures.snapshot,
}));

vi.mock("@/lib/pintIndexSnapshot.server", () => ({
  loadPintIndexArchive: fixtures.archive,
}));

import AboutPage from "@/app/about/page";

function snapshot(
  observations: PintIndexSnapshot["observations"],
): PintIndexSnapshot {
  return {
    schemaVersion: 1,
    snapshotId: "test-snapshot",
    status: observations.length ? "published" : "empty",
    generatedAt: "2026-07-31T00:00:00.000Z",
    observationWindow: observations.length
      ? {
          start: "2026-07-01T00:00:00.000Z",
          end: "2026-07-31T00:00:00.000Z",
        }
      : null,
    classification: {
      version: "test",
      method: "point_in_polygon",
      sourceArtifact: "test",
      licence: "test",
    },
    sources: observations.length
      ? [
          {
            id: "source",
            kind: "official_publisher",
            publisher: "Test Brewery",
            sourceUrl: "https://example.com/prices",
            licence: null,
            publisherType: "brewery",
            officialDomain: "example.com",
          },
        ]
      : [],
    observations,
    excluded: [],
  };
}

async function renderAbout(): Promise<string> {
  const page = await AboutPage();
  return renderToStaticMarkup(createElement(() => page));
}

it("links to the latest nonempty edition without offering a price download", async () => {
  fixtures.snapshot = snapshot([]);
  fixtures.archive.mockResolvedValueOnce([
    { archive: { month: "2026-08" }, observations: [] },
    { archive: { month: "2026-07" }, observations: [{ pricePence: 500 }] },
  ]);
  const press = new JSDOM(await renderAbout()).window.document.querySelector('section[aria-labelledby="press"]');
  const link = press?.querySelector('a[href="/pint-index/2026-07"]');
  expect(link?.textContent).toContain("July 2026 London Pint Index");
  expect(link?.parentElement?.textContent).not.toMatch(/\bcsv\b|download/i);
});

// The founder story (owner's ask, 2 Nov 2026): why the app exists, how it is
// made and what it saves, in the founder's own words. It may print one
// figure, the round of four, and that figure is arithmetic on the average
// listed pint loadAboutStats returns. It names no cheapest pint, because the
// homepage's cheapest is the hunt's answer and the hunt's readers are fenced to
// the landing (__tests__/cheapestHunt.test.ts). Every Pub Pal claim in it
// is one the Pal code backs: the vegetarian example stands only while
// lib/palMemoryKinds.mjs has a food kind (food_preference, pull request 2472).
describe("About founder story", () => {
  beforeEach(() => {
    fixtures.snapshot = snapshot([]);
  });

  async function storyText(): Promise<string> {
    const document = new JSDOM(await renderAbout()).window.document;
    const story = document.querySelector('section[aria-labelledby="why"]');
    expect(story).not.toBeNull();
    return story?.textContent?.replace(/\s+/gu, " ").trim() ?? "";
  }

  it("prints the round of four from the average pint and never as a banded pint", async () => {
    const html = await renderAbout();
    const start = html.indexOf('aria-labelledby="why"');
    const story = html.slice(start, html.indexOf("</section>", start));
    // Fixture: average £6, so a round of four is £24.
    expect(story).toContain("lowest listed pint price");
    expect(story).toContain("2,796 pubs in our London pub list");
    expect(story).toContain("a round of four");
    expect(story).toContain("£24.00");
    expect(story).not.toContain("priceBadge");
    // No third answer to "the cheapest pint": the story names no cheapest or
    // dearest figure (fixture cheapest £4 x 4 = £16, dearest £8 x 4 = £32).
    expect(story).not.toMatch(/cheapest|dearest/iu);
    expect(story).not.toContain("£16.00");
    expect(story).not.toContain("£32.00");
  });

  it("drops the round line when there is no average pint", async () => {
    const saved = fixtures.stats;
    fixtures.stats = { ...saved, averagePint: null } as unknown as typeof saved;
    try {
      const story = await storyText();
      expect(story).not.toContain("round of four");
      expect(story).not.toContain("£");
      expect(story).toContain("Why I built it");
    } finally {
      fixtures.stats = saved;
    }
  });
});
