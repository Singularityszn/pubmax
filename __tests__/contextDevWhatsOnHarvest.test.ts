import { describe, expect, it, vi } from "vitest";

import { contextDevUsage } from "@/lib/contextDev";
import { ambiguousPubWebsites, discoverWhatsOnPages, harvestCredits, mergeOwnSiteListings, readPubWhatsOn } from "@/lib/harvest/contextDevWhatsOn";

const pub = { osmId: "node/1", name: "The Crown", venueId: "venue-crown", lat: 51.51, lng: -0.12, website: "https://crown.example/" };
const observedAt = "2026-10-07T09:00:00.000Z";

describe("London pub own-site harvest", () => {
  it("refuses a shared home page for geographically distinct pubs", () => {
    const other = { ...pub, osmId: "node/2", lat: 51.6, website: "http://www.crown.example/" };
    expect(ambiguousPubWebsites([pub, other])).toEqual(new Set([pub.website, other.website]));
    expect(ambiguousPubWebsites([pub, { ...other, lat: pub.lat }])).toEqual(new Set());
  });
  it("follows published event and offer links without visiting a sister pub or private hire", () => {
    const markdown = "[What's on](/pubs/london/crown/whats-on)\n[Other pub](/pubs/london/swan/events)\n[Hire](/pubs/london/crown/event-spaces)\n[Offers](/pubs/london/crown/offers)\n[Tickets](https://tickets.example/events)";
    expect(discoverWhatsOnPages(markdown, "https://pubs.example/pubs/london/crown")).toEqual([
      "https://pubs.example/pubs/london/crown/whats-on", "https://pubs.example/pubs/london/crown/offers",
    ]);
  });

  it("publishes a stated future quiz with its page and observation date", () => {
    const result = readPubWhatsOn(pub, "## Pub quiz\nThursday 8 October 2026\nStarts at 8pm\n", pub.website, observedAt);
    expect(result.rows).toMatchObject([{ venueId: "venue-crown", kind: "quiz", startsAt: "2026-10-08T20:00:00+01:00", source: { url: pub.website }, observedAt, confidence: "listed" }]);
  });

  it("does not convert opening hours or generic live-sport claims into listings", () => {
    const result = readPubWhatsOn(pub, "## Opening Hours\nMonday - Friday 12pm - 11pm\n## Live sport\nWe show all matches.\n", pub.website, observedAt);
    expect(result.rows).toEqual([]);
    expect(result.hours?.hours[1]).toEqual([{ opens: "12:00", closes: "23:00" }]);
  });

  it("rejects a past date without a year, a fortnightly slot and a doors-only time", () => {
    const result = readPubWhatsOn(pub, "## Live music\n6 October\n8pm\n## Quiz night\nEvery other Tuesday at 8pm\n## Live band\nEvery Friday, doors at 7pm\n", pub.website, observedAt);
    expect(result.rows).toEqual([]);
  });

  it("does not borrow a Friday clock for Thursday's quiz", () => {
    const result = readPubWhatsOn(pub, "THURSDAY 8:30 PM\n#### QUIZ NIGHT\nTest your knowledge every Thursday.\nFRIDAY 9:00 PM\n#### KARAOKE\nEvery second Friday.\n", pub.website, observedAt);
    expect(result.rows).toMatchObject([{ kind: "quiz", startsAt: "2026-10-08T20:30:00+01:00" }]);
    expect(result.rows).toHaveLength(1);
  });

  it("rejects another named venue and sign-up times without a stated performance start", () => {
    expect(readPubWhatsOn(pub, "## Open Mic Night at The Prince Albert\nEvery Tuesday | Sign-ups from 7pm\n", pub.website, observedAt).rows).toEqual([]);
    expect(readPubWhatsOn(pub, "## Open Mic Night\nEvery Tuesday | Sign-ups from 7pm\n", pub.website, observedAt).rows).toEqual([]);
  });

  it("does not treat a kitchen's closing clock as a sports fixture or borrow another day's music clock", () => {
    expect(readPubWhatsOn(pub, "## Watch the Premier League\nEvery match screened, food until 9pm, with a full Saturday programme.\n", pub.website, observedAt).rows).toEqual([]);
    const result = readPubWhatsOn(pub, "## Live Music\nThursdays feature folk music from 8pm. On Fridays, a live band starts at 8pm. On Saturdays, DJs play the classics.\n", pub.website, observedAt);
    expect(result.rows.map((row) => row.startsAt)).toEqual(["2026-10-08T20:00:00+01:00", "2026-10-09T20:00:00+01:00"]);
  });

  it("reads a daily happy-hour subheading but excludes a seasonal expired window", () => {
    const result = readPubWhatsOn(pub, "# HAPPY HOURS\n### Everyday 12:00-21:00\nCocktail offers\n### Everyday 16:30-18:30 (Until 31st August)\n", pub.website, observedAt);
    expect(result.rows).toHaveLength(7);
    expect(result.rows.every((row) => row.startsAt?.includes("T12:00:"))).toBe(true);
  });

  it("dates each fixture from the date and clock lines above its own heading", () => {
    const text = [
      "## Watch football with us", "Friday 9 October", "8:00PM",
      "### Football: EFL Championship", "West Ham **vs** QPR", "[Book now](https://book.example/1)",
      "Saturday 10 October", "12:30PM",
      "### Football: Premier League", "Arsenal **vs** Leeds", "[Book now](https://book.example/2)",
      "5:30PM",
      "### Football: Premier League", "Man United **vs** Tottenham", "[Book now](https://book.example/3)",
      "Sunday 11 October", "12:00PM",
      "### Football: Premier League", "Liverpool **vs** Man City", "[Book now](https://book.example/4)",
    ].join("\n\n");
    expect(readPubWhatsOn(pub, text, pub.website, observedAt).rows.map((row) => [row.title, row.startsAt])).toEqual([
      ["Football: Premier League: Arsenal vs Leeds", "2026-10-10T12:30:00+01:00"],
      ["Football: Premier League: Man United vs Tottenham", "2026-10-10T17:30:00+01:00"],
      ["Football: Premier League: Liverpool vs Man City", "2026-10-11T12:00:00+01:00"],
    ]);
  });

  it("does not give one kind the clock another kind states in a shared section", () => {
    const result = readPubWhatsOn(pub, "## Entertainment\nLive sport on every screen.\nPub quiz every Thursday, starts at 8pm.\n", pub.website, observedAt);
    expect(result.rows).toEqual([]);
    expect(result.drops).toContainEqual({ title: "Entertainment", reason: "mixed-kinds" });
  });

  it("publishes one pub's slot once when two of its pages list it", () => {
    const home = readPubWhatsOn(pub, "## Live Music from 7pm\nEvery Sunday evening, live music from 7pm.\n", pub.website, observedAt).rows;
    const page = `${pub.website}live-music`;
    const music = readPubWhatsOn(pub, "## Live Music Every Sunday\nFrom 7pm, in the heart of Soho.\n", page, observedAt).rows;
    expect(home).toHaveLength(1);
    expect(music).toHaveLength(1);
    const merged = mergeOwnSiteListings([], [{ sourceUrl: pub.website, osmId: pub.osmId, rows: home }, { sourceUrl: page, osmId: pub.osmId, rows: music }], Date.parse(observedAt));
    expect(merged.map((row) => [row.title, row.source.url])).toEqual([["Live Music from 7pm", pub.website]]);
    const fixtures = readPubWhatsOn(pub, "## Premier League: Hull vs Everton\nSunday 11 October 2026 2pm\n## Premier League: Palace vs Forest\nSunday 11 October 2026 2pm\n", page, observedAt).rows;
    const screened = mergeOwnSiteListings([], [{ sourceUrl: pub.website, osmId: pub.osmId, rows: fixtures.slice(1) }, { sourceUrl: page, osmId: pub.osmId, rows: fixtures }], Date.parse(observedAt));
    expect(screened.map((row) => row.title).sort()).toEqual(["Premier League: Hull vs Everton", "Premier League: Palace vs Forest"]);
  });

  it("removes a cancelled listing after a new read and preserves unrelated sources", () => {
    const previous = readPubWhatsOn(pub, "## Pub quiz\nThursday 8 October 2026\n8pm\n", pub.website, observedAt).rows;
    const unrelated = { ...previous[0]!, id: "curated-1", source: { label: "Another publisher", url: "https://another.example/" } };
    expect(mergeOwnSiteListings([...previous, unrelated], [{ sourceUrl: pub.website, osmId: pub.osmId, rows: [] }], Date.parse(observedAt))).toEqual([unrelated]);
    expect(mergeOwnSiteListings(previous, [], Date.parse(observedAt))).toEqual(previous);
  });
});

describe("Context.dev harvest allowance", () => {
  const plan = { creditsAtStart: 1000, maxCredits: 950 };

  it("keeps the completed 950-credit harvest closed after a 1,000-credit refill", () => {
    expect(harvestCredits(plan, { creditsAfter: 50 }, 1050, 50)).toEqual({ spent: 950, available: 0 });
    expect(harvestCredits(plan, { creditsSpent: 950, creditsAfter: 1050 }, 1050, 50)).toEqual({ spent: 950, available: 0 });
  });

  it("counts this harvest's own requests and never reports negative spending", () => {
    expect(harvestCredits(plan, { creditsSpent: 100, creditsAfter: 1050 }, 1050, 50)).toEqual({ spent: 100, available: 850 });
    expect(harvestCredits(plan, { creditsAfter: 1050 }, 1050, 50)).toEqual({ spent: 950, available: 0 });
  });
});

describe("Context.dev account", () => {
  it("reads the live credit balance without spending a scrape credit", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ credits_remaining: 73, period: null, next_refill: null }), { headers: { "content-type": "application/json" } }));
    expect(await contextDevUsage({ env: { CONTEXT_DEV_API_KEY: "test", NODE_ENV: "test" }, fetchImpl })).toMatchObject({ status: "ok", creditsRemaining: 73 });
  });
});
