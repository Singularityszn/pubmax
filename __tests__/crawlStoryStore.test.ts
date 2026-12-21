import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { decodeCrawlStory, encodeCrawlStory, type CrawlStory } from "@/lib/crawlStory";
import {
  __resetCrawlStories,
  cleanVisibility,
  createCrawlStory,
  getCrawlStoryBySlug,
  slugify,
} from "@/lib/crawlStoryStore";
import { defined } from "@/__tests__/helpers/defined";
import { memoryPintDropStore, toDTO } from "@/lib/pintDropsStore";
import * as venueIndex from "@/lib/venueIndex";

const durable = vi.hoisted(() => ({ on: false, rpc: vi.fn() }));
vi.mock("@/lib/supabase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase")>()),
  isSupabaseConfigured: () => durable.on,
}));
vi.mock("@/lib/storeBackend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storeBackend")>()),
  admin: () => ({ rpc: durable.rpc }),
}));

// These tests exercise the in-memory backend: createCrawlStory /
// getCrawlStoryBySlug check isSupabaseConfigured() per call, so we clear the
// Supabase env before each test. Without this, a build env that has these set
// (e.g. Vercel, whose `npm run ci` runs vitest with project env in process.env)
// pushes these calls down the Supabase branch and they fail. Same in-memory
// backend, same enrichment + draft rules the Supabase path uses, minus network.

beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

afterEach(() => {
  __resetCrawlStories();
});

describe("slugify", () => {
  it("produces a url-safe, lowercase-kebab slug", () => {
    const slug = slugify("Last Train from Soho!", ["venue-a"]);
    // Only [a-z0-9-], and it carries a hash suffix for uniqueness.
    expect(slug).toMatch(/^[a-z0-9-]+$/);
    expect(slug.startsWith("last-train-from-soho-")).toBe(true);
  });

  it("is deterministic for the same title + stops (no Date.now/Math.random)", () => {
    const a = slugify("A Tidy Chaos Loop", ["v1", "v2"]);
    const b = slugify("A Tidy Chaos Loop", ["v1", "v2"]);
    expect(a).toBe(b);
  });

  it("varies the suffix when the collision salt changes", () => {
    const zero = slugify("Same Title", ["v1"], 0);
    const one = slugify("Same Title", ["v1"], 1);
    expect(zero).not.toBe(one);
    // Same stem, different hash suffix.
    expect(zero.replace(/-[a-f0-9]{6}$/, "")).toBe(one.replace(/-[a-f0-9]{6}$/, ""));
  });

  it("has no leading, trailing, or doubled hyphens in the stem", () => {
    const slug = slugify("  --Weird   Spacing--  ", []);
    expect(slug).not.toMatch(/^-/);
    expect(slug).not.toMatch(/--/);
  });

  it("falls back to a 'crawl' stem for an emoji-only / blank title", () => {
    expect(slugify("🍺🍺🍺", []).startsWith("crawl-")).toBe(true);
    expect(slugify("", []).startsWith("crawl-")).toBe(true);
  });
});

describe("cleanVisibility", () => {
  it("allowlists visibility and defaults to public", () => {
    expect(cleanVisibility("public")).toBe("public");
    expect(cleanVisibility("unlisted")).toBe("unlisted");
    expect(cleanVisibility("draft")).toBe("draft");
    expect(cleanVisibility("wide-open")).toBe("public");
    expect(cleanVisibility(undefined)).toBe("public");
    expect(cleanVisibility(42)).toBe("public");
  });
});

describe("createCrawlStory + getCrawlStoryBySlug (in-memory)", () => {
  it("keeps a reported pint only when the public amount and date still match", async () => {
    const { __resetCommunityPrices, submitMemoryCommunityPrice } = await import("@/lib/communityPriceStore");
    const { REPORTED_PINT_LABEL } = await import("@/lib/overviewDisplayablePint");
    const venueId = "venue-1vle947";
    const at = Date.now() - 60_000;
    const report = { venueId, drinkCategory: "beer" as const, priceGbp: 5 };
    try {
      submitMemoryCommunityPrice({ ...report, actor: "drinker-a" }, at - 1);
      submitMemoryCommunityPrice({ ...report, actor: "drinker-b" }, at);
      const save = async (priceGbp: number, time: number) => {
        const priceEvidence = { source: REPORTED_PINT_LABEL, observedAt: new Date(time).toISOString() };
        const created = await createCrawlStory({ title: "Two reports", stops: [{ venueId, priceGbp, priceEvidence }] });
        const story = await getCrawlStoryBySlug(defined(created?.slug));
        return defined(story?.stops[0]).priceSnapshot;
      };
      expect(await save(5, at)).toMatchObject({
        priceGbp: 5, source: REPORTED_PINT_LABEL, observedOn: new Date(at).toISOString().slice(0, 10),
      });
      expect(await save(4.25, at)).toBeNull();
      expect(await save(5, at - 1)).toBeNull();
    } finally {
      __resetCommunityPrices();
    }
  });

  it.each([6.00, 4.25])("keeps a planner Pint Drop over a £%s indexed menu", async (indexedPrice) => {
    const venue = { id: "venue-fixture", name: "Fixture Arms", lat: 51.5, lng: -0.1, borough: "Fixture" };
    const observedAt = new Date(Date.now() - 60_000).toISOString();
    const lookup = vi.spyOn(venueIndex, "lookupCanonicalVenue").mockResolvedValue({
      status: "found", canonicalId: venue.id, venue,
      slimVenue: {
        ...venue, cheapestPrice: indexedPrice, measure: "pint",
        priceSource: "Fixture menu", priceObservedAt: "2026-01-01",
      },
    });
    const drops = vi.spyOn(memoryPintDropStore, "listVisible").mockResolvedValue([toDTO({
      id: "fixture-drop", venueId: venue.id, handle: "fixture", drink: "Fixture Lager",
      measure: "pint", priceGbp: 4.25, passedDownNote: "", era: "",
      provenance: "contributor", status: "visible", createdAt: observedAt,
      confirmation: { confirmationId: "fixture-confirmation", confirmedAt: observedAt, basis: "moderator" },
    })]);
    try {
      const saved = await createCrawlStory({ title: "Fixture crawl", stops: [{
        venueId: venue.id, priceGbp: 4.25,
        priceEvidence: { source: "Corroborated Pint Drop", observedAt },
      }] });
      if (!saved) throw new Error("Expected a saved fixture crawl");
      expect(await getCrawlStoryBySlug(saved.slug)).toMatchObject({ stops: [{
        priceGbp: 4.25,
        priceSnapshot: { priceGbp: 4.25, source: "Corroborated Pint Drop", observedOn: observedAt.slice(0, 10), measure: "pint" },
      }] });
    } finally {
      drops.mockRestore();
      lookup.mockRestore();
    }
  });

  describe("an undated sourced pint", () => {
    const venue = { id: "venue-fixture", name: "Fixture Arms", lat: 51.5, lng: -0.1, borough: "Fixture" };
    const undatedVenue = () => vi.spyOn(venueIndex, "lookupCanonicalVenue").mockResolvedValue({
      status: "found", canonicalId: venue.id, venue,
      slimVenue: { ...venue, cheapestPrice: 4.5, measure: "pint", priceSource: "Fixture menu" },
    });
    const stops = [{ venueId: venue.id, priceGbp: 4.5, priceEvidence: { source: "Fixture menu", observedAt: null } }];

    afterEach(() => {
      durable.on = false;
      durable.rpc.mockReset();
    });

    it("keeps its price on the saved crawl", async () => {
      const lookup = undatedVenue();
      try {
        const saved = await createCrawlStory({ title: "Undated crawl", stops });
        if (!saved) throw new Error("Expected a saved undated crawl");
        expect(await getCrawlStoryBySlug(saved.slug)).toMatchObject({
          totalGbp: 4.5,
          stops: [{ priceGbp: 4.5, priceSnapshot: { priceGbp: 4.5, source: "Fixture menu", observedOn: null, measure: "pint" } }],
        });
      } finally {
        lookup.mockRestore();
      }
    });

    it("still saves the crawl when the database refuses an undated snapshot", async () => {
      durable.on = true;
      durable.rpc
        .mockResolvedValueOnce({ data: null, error: { code: "23514", message: "violates check constraint" } })
        .mockImplementationOnce(async (_name: string, args: { p_story: { slug: string } }) => ({ data: args.p_story.slug, error: null }));
      const lookup = undatedVenue();
      try {
        expect(await createCrawlStory({ title: "Undated crawl", stops })).toMatchObject({ slug: expect.any(String) });
        expect(durable.rpc.mock.calls.map(([name, args]) => [name, args.p_stops[0].price_snapshot])).toEqual([
          ["save_crawl_story_with_prices", { priceGbp: 4.5, source: "Fixture menu", observedOn: null, measure: "pint" }],
          ["save_crawl_story", null],
        ]);
      } finally {
        lookup.mockRestore();
      }
    });
  });

  it("keeps the price and its evidence when the current venue price changes", async () => {
    const venue = { id: "venue-fixture", name: "Fixture Arms", lat: 51.5, lng: -0.1, borough: "Fixture" };
    const lookup = vi.spyOn(venueIndex, "lookupCanonicalVenue")
      .mockResolvedValue({
        status: "found", canonicalId: venue.id, venue,
        slimVenue: {
          ...venue, cheapestPrice: 4.25, measure: "pint", priceSource: "Fixture menu", priceObservedAt: "2026-01-01",
        },
      });
    try {
      const saved = await createCrawlStory({ title: "Fixture crawl", stops: [
        { venueId: venue.id, priceGbp: 4.25 },
        { venueId: venue.id, priceGbp: 3.50 },
      ] });
      lookup.mockResolvedValue({
        status: "found", canonicalId: venue.id, venue,
        slimVenue: { ...venue, cheapestPrice: 9, measure: "pint", priceSource: "New fixture menu", priceObservedAt: "2026-02-01" },
      });
      expect(await getCrawlStoryBySlug(saved!.slug)).toMatchObject({
        totalGbp: 4.25,
        stops: [
          { priceGbp: 4.25, priceSnapshot: { priceGbp: 4.25, source: "Fixture menu", observedOn: "2026-01-01", measure: "pint" } },
          { priceGbp: null },
        ],
      });
    } finally {
      lookup.mockRestore();
    }
  });

  it("returns the same link when a save request is retried", async () => {
    const input = { title: "Retry route", requestKey: "retry-route-request-key-1", stops: [{ venueId: "venue-a" }] };
    const first = await createCrawlStory(input);
    expect(first).not.toBeNull();
    expect(await createCrawlStory(input)).toEqual(first);
    expect(await createCrawlStory({ ...input, title: "Changed route" })).toBeNull();
  });
  it("keeps a keyless story visible across independently loaded route modules", async () => {
    const created = await createCrawlStory({ title: "Local route handoff", visibility: "unlisted", stops: [{ venueId: "venue-a1" }] });
    expect(created).not.toBeNull();
    vi.resetModules();
    const reader = await import("@/lib/crawlStoryStore");
    expect(await reader.getCrawlStoryBySlug(created!.slug)).toMatchObject({ title: "Local route handoff" });
  });

  it("round-trips a story with ordered, enriched stops", async () => {
    const created = await createCrawlStory({
      title: "Last train from Soho",
      summary: "A tidy little chaos loop before the tube dies.",
      visibility: "public",
      vibeTags: ["chaotic", "last train", "not-a-real-tag"],
      stops: [
        { venueId: "venue-a1", note: "start here", priceGbp: 6.2 },
        { venueId: "venue-b2", priceGbp: 7.5 },
        { venueId: "venue-c3" },
      ],
    });
    expect(created).not.toBeNull();
    const slug = created!.slug;

    const story = await getCrawlStoryBySlug(slug);
    expect(story).not.toBeNull();
    expect(story!.title).toBe("Last train from Soho");
    expect(story!.summary).toBe("A tidy little chaos loop before the tube dies.");
    // Off-allowlist tag dropped; order preserved.
    expect(story!.vibeTags).toEqual(["chaotic", "last train"]);
    // Stops stay in insertion order, numbered by position.
    expect(story!.stops.map((s) => s.venueId)).toEqual(["venue-a1", "venue-b2", "venue-c3"]);
    expect(story!.stops.map((s) => s.position)).toEqual([0, 1, 2]);
    expect(defined(story!.stops[0]).note).toBe("start here");
    // Every stop gets a resolved name (fallback when the id is unknown) + a map link.
    expect(defined(story!.stops[0]).venueName).toBeTruthy();
    expect(defined(story!.stops[0]).venueMapUrl).toContain("venue-a1");
  });

  it("returns null for an unknown slug", async () => {
    expect(await getCrawlStoryBySlug("does-not-exist-abcdef")).toBeNull();
    expect(await getCrawlStoryBySlug("")).toBeNull();
  });

  it("does not publicly return a draft story", async () => {
    const created = await createCrawlStory({
      title: "Secret unpublished crawl",
      visibility: "draft",
      stops: [{ venueId: "venue-x" }],
    });
    expect(created).not.toBeNull();
    // A draft is private (no auth → no owner who could view it): withheld exactly
    // like an unknown slug.
    expect(await getCrawlStoryBySlug(created!.slug)).toBeNull();
  });

  it("returns an unlisted story (link-only, still public to a holder of the link)", async () => {
    const created = await createCrawlStory({
      title: "Quiet unlisted loop",
      visibility: "unlisted",
      stops: [{ venueId: "venue-y" }],
    });
    const story = await getCrawlStoryBySlug(created!.slug);
    expect(story).not.toBeNull();
    expect(story!.visibility).toBe("unlisted");
  });

  it("rejects a story with no title or no stops", async () => {
    expect(await createCrawlStory({ title: "", stops: [{ venueId: "v" }] })).toBeNull();
    expect(await createCrawlStory({ title: "Has a title", stops: [] })).toBeNull();
  });
});

describe("anonymous encoded fallback still works", () => {
  it("encodes + decodes a CrawlStory round-trip independent of the store", () => {
    const sample: CrawlStory = {
      title: "Riverside amble",
      caption: "Slow pints by the Thames.",
      vibeTags: ["riverside", "quiet pint"],
      stops: [
        { venueId: "venue-r1", name: "The Prospect of Whitby", priceGbp: 6.8 },
        { venueId: "venue-r2", name: "The Grapes" },
      ],
    };
    const decoded = decodeCrawlStory(encodeCrawlStory(sample));
    expect(decoded).not.toBeNull();
    expect(decoded!.title).toBe("Riverside amble");
    expect(decoded!.stops.map((s) => s.name)).toEqual([
      "The Prospect of Whitby",
      "The Grapes",
    ]);
    expect(decoded!.vibeTags).toEqual(["riverside", "quiet pint"]);
  });
});
