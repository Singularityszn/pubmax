import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PintIndexSnapshot } from "@/lib/pintIndex";
import { PUB_PAL_MEMORY_KINDS } from "@/lib/palMemoryKinds.mjs";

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

import AboutPage, { metadata } from "@/app/about/page";
import { siteJsonLd } from "@/lib/siteJsonLd";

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

async function renderStoryHooks(): Promise<string> {
  const html = await renderAbout();
  const start = html.indexOf('id="press-hooks"');
  const end = html.indexOf('aria-labelledby="cta"', start);
  return html.slice(start, end);
}

describe("About Pint Index story", () => {
  beforeEach(() => {
    fixtures.snapshot = snapshot([]);
  });

  it("shows the public snapshot empty state instead of raw map-price counts", async () => {
    const story = await renderStoryHooks();

    expect(story).toContain("The dated public edition of the borough league is not ready yet.");
    expect(story).toContain("See the borough list");
    expect(story).not.toContain("2,796");
    expect(story).not.toContain("currently ranks");
  });

  it("derives every populated league count from the public snapshot", async () => {
    fixtures.snapshot = snapshot([
      {
        venueId: "camden-pub",
        pubName: "Camden Pub",
        boroughCode: "camden",
        boroughName: "Camden",
        pricePence: 500,
        observedAt: "2026-07-10T00:00:00.000Z",
        sourceId: "source",
      },
      {
        venueId: "westminster-pub",
        pubName: "Westminster Pub",
        boroughCode: "westminster",
        boroughName: "Westminster",
        pricePence: 700,
        observedAt: "2026-07-11T00:00:00.000Z",
        sourceId: "source",
      },
    ]);

    const story = await renderStoryHooks();

    expect(story).toContain("currently ranks");
    expect(story).toContain("<strong>2</strong> boroughs");
    expect(story).toContain("<strong>2</strong> prices");
    expect(story).toContain("<strong>2</strong> pubs");
    expect(story).not.toContain("2,796");
    // A live league is not a dated edition. Until a month is frozen, say so.
    expect(story).toContain("The dated public edition of the borough league is not ready yet.");
    expect(story).not.toContain('href="/pint-index/');
  });

  it("links the latest month with prices even when the live league is unavailable", async () => {
    fixtures.archive.mockResolvedValueOnce([
      { archive: { month: "2026-10" }, observations: [] },
      { archive: { month: "2026-09" }, observations: [{ pricePence: 550 }] },
      { archive: { month: "2026-08" }, observations: [{ pricePence: 600 }] },
    ]);
    const story = await renderStoryHooks();
    expect(story).toContain('href="/pint-index/2026-09"');
    expect(story).toContain("September 2026");
    expect(story).not.toContain('href="/pint-index/2026-10"');
    expect(story).not.toContain('href="/pint-index/2026-08"');
    expect(story).not.toContain("not ready yet");
    expect(story).not.toContain("currently ranks");
  });
});

describe("About outings story (Wave S1)", () => {
  beforeEach(() => {
    fixtures.snapshot = snapshot([]);
  });

  it("names daytime and sober outings without inventing biography or metrics", async () => {
    const html = await renderAbout();

    expect(html).toContain("coffee, food and alcohol-free choices");
    expect(html).toContain("stay separate from pint prices");
    expect(html).toContain("Wetherspoons prices");
    expect(html).toContain("is built by");
    expect(html).toContain("Karan Manoharan");
    expect(html).toContain("Find a pub, compare listed prices and share a plan");
    expect(html).not.toMatch(/small team/iu);
    expect(html).toContain(
      "where to go for a night out, a coffee, food, or a quiet afternoon",
    );
    expect(html).not.toMatch(/\b(journey|unlock|seamless|curated|discover|elevate)\b/iu);
    expect(html).not.toMatch(/co-founder|Discord|thousands of/iu);
    expect(html).not.toContain("!");
  });

  it("keeps price figures without evidence claims in page output and metadata", async () => {
    const document = new JSDOM(await renderAbout()).window.document;
    const sections = ["map", "fights", "team", "traction"].map((id) =>
      document.querySelector(`section[aria-labelledby="${id}"]`)?.textContent ?? "",
    );
    const copy = [...sections, JSON.stringify(metadata), document.querySelector('script[type="application/ld+json"]')?.textContent ?? ""].join(" ");
    expect(copy).not.toMatch(/publisher|source status|named sources|name their source|day they were logged|stated day|check at the bar|needs confirmation|second independent drinker|recent enough/iu);
    const prices = document.querySelector('section[aria-labelledby="traction"]')?.textContent;
    expect(prices).toContain("£4.00");
    expect(prices).toContain("£8.00");
    expect(prices).toContain("£6.00");
    expect(prices).toContain("2,796");
    expect(document.querySelector('a[href="/credits"]')).not.toBeNull();
  });

  it("explains device saves, plan invites and account features in visible HTML", async () => {
    const document = new JSDOM(await renderAbout()).window.document;
    const text = document.querySelector('section[aria-labelledby="map"]')?.textContent?.replace(/\s+/gu, " ");
    expect(text).toContain("planning crawls with friends and sharing routes");
    expect(text).toContain("Browse pubs, save them and plan a crawl on this device without an account");
    expect(text).toContain("Sign in to keep the crawl, send its invite link");
    expect(text).toContain("sync saves, log prices and use Social");
  });

  it("links AboutPage to the site's single organization and website identities", async () => {
    const html = await renderAbout();
    const script = html.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/);
    expect(script).not.toBeNull();
    const about = JSON.parse(script![1]!);

    expect(about.about).toEqual({ "@id": "https://pubmaxxing.com/#organization" });
    expect(about.isPartOf).toEqual({ "@id": "https://pubmaxxing.com/#website" });
    const organization = siteJsonLd.find((node) => node["@id"] === about.about["@id"]);
    expect(organization).toMatchObject({
      "@type": "Organization",
      email: "hello@pubmaxxing.com",
      founder: { "@type": "Person", name: "Karan Manoharan" },
    });
  });

  // The head is the launch Screen (docs/design/LAUNCH_SCREENS.md): kicker,
  // the founder line, one lede, one primary. The brand wordmark and the brass
  // rule that used to open the page are gone with the card they sat in.
  it("leads the first viewport with the launch head and one lede composition", async () => {
    const html = await renderAbout();

    expect(html).toContain('data-testid="site-nav"');
    expect(html).toContain('class="screen aboutHero"');
    expect(html).not.toContain("aboutBrand");
    expect(html).not.toContain("aboutBrassRule");
    expect(html).toContain('class="screenLede"');
    // The kicker sits ahead of the story title (nav is mocked above both).
    const kickerAt = html.indexOf('class="kicker"');
    const titleAt = html.indexOf('class="screenTitle"');
    expect(kickerAt).toBeGreaterThan(-1);
    expect(titleAt).toBeGreaterThan(kickerAt);
    expect(html.slice(kickerAt, kickerAt + 40)).toContain("About");
    expect(html.match(/data-primary-action/g)).toHaveLength(1);
    // No invented biography / vanity theatre in the hero.
    expect(html).not.toMatch(/team scars|Discord|thousands of/iu);
  });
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

  it("tells why it exists before what the map does, and is signed", async () => {
    const html = await renderAbout();
    const whyAt = html.indexOf('aria-labelledby="why"');
    const mapAt = html.indexOf('aria-labelledby="map"');
    expect(whyAt).toBeGreaterThan(-1);
    expect(mapAt).toBeGreaterThan(whyAt);

    const story = await storyText();
    expect(story).toContain("Google Maps, other maps and ChatGPT");
    expect(story).toContain("working with AI coding agents");
    expect(story).toContain("Most AI gets built for companies.");
    expect(story).toContain("Pub Pal");
    expect(story).toContain("Nothing becomes a memory without that yes");
    expect(story).toContain("nobody pays to rank");
    expect(story).toMatch(/Karan Manoharan, founder of PUBMAXX$/u);
  });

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

  it("claims nothing the data or the Pal code cannot back", async () => {
    const story = await storyText();
    // No invented time saving, biography, team or traction.
    expect(story).not.toMatch(/\b\d+\s*(?:minutes?|mins?|hours?)\b/iu);
    expect(story).not.toMatch(/\b(19|20)\d\d\b/u);
    expect(story).not.toMatch(/university|school|degree|ex-|previously (at|worked)|our team|co-founder/iu);
    expect(story).not.toMatch(
      /\b(?:thousands?|millions?|followers?|downloads?|revenue|growth|customers?|users)\b/iu,
    );
    // The vegetarian line is backed by the Pal's food memory kind
    // (lib/palMemoryKinds.mjs), and the screen never says graph or AI-powered.
    expect(story).toContain("vegetarian");
    expect(PUB_PAL_MEMORY_KINDS).toContain("food_preference");
    expect(story).not.toMatch(/knowledge graph|AI-powered/iu);
    // House voice (docs/VOICE.md).
    expect(story).not.toContain("—");
    expect(story).not.toContain("!");
    expect(story).not.toMatch(
      /\b(experience|discover|elevate|seamless|curated|unleash|empower|journey|unlock|effortless|we believe|our mission)\b/iu,
    );
  });
});
