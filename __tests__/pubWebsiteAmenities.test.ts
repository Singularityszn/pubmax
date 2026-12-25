
import { describe, expect, it } from "vitest";

import {
  EMPTY_CHAIN_DENYLIST,
  FLASH_LITE_SKU,
  JOB_SPEND_CAP_USD,
  SITE_STAMP,
  amenityColumnIsBlank,
  evidenceQuoteIsOnPage,
  firecrawlMayReread,
  keepEvidencedAmenities,
  liftSiteStamps,
  locatedOwnSite,
  matchPubToVenue,
  mergeChainDenylists,
  mergeHarvestEvidence,
  pageStatesAddress,
  parseChainDenylist,
  parsePubAmenityModelJson,
  projectPubAmenitySpend,
  provenChainEvidence,
  pubSpecificEvidence,
  readExtraPage,
  siteOfAnotherPub,
  stampAmenityColumns,
  statedAmenities,
  type HarvestRead,
} from "@/lib/harvest/pubWebsiteAmenities";

const PAGE = [
  "The Crown serves food every day from noon.",
  "Our beer garden opens when the weather does.",
  "Sunday pub quiz starts at eight.",
  "Cocktails are listed on the board behind the bar.",
].join(" ");

function expectSportsPublication(quote: string, expected: boolean) {
  const parsed = parsePubAmenityModelJson(JSON.stringify({
    amenities: { liveSports: { value: true, evidence: quote } },
  }));
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;

  const kept = keepEvidencedAmenities(parsed.amenities, quote);
  const published = pubSpecificEvidence([
    { osmId: "synthetic-pub", sourceUrl: "https://synthetic-pub.example/sport", amenities: kept },
  ]);
  const stamped = stampAmenityColumns(
    { live_sports: "", price_gbp: 5.75, price_observed_at: "2026-09-20" },
    published[0]?.amenities ?? {},
  );

  expect(kept).toEqual(expected ? { liveSports: quote } : {});
  expect(published).toEqual(expected ? [
    { osmId: "synthetic-pub", sourceUrl: "https://synthetic-pub.example/sport", amenities: { liveSports: quote } },
  ] : []);
  expect(stamped).toEqual({
    row: {
      live_sports: expected ? SITE_STAMP : "",
      price_gbp: 5.75,
      price_observed_at: "2026-09-20",
    },
    stamped: expected ? ["liveSports"] : [],
  });
}

describe("sports evidence publication", () => {
  it.each([
    "Sky Sports is unavailable, we show football on our TVs.",
    "We don't have Sky Sports, we have TNT Sports.",
    "We show football on our TVs, Sky Sports is unavailable.",
    "We have TNT Sports, we don't have Sky Sports.",
    "Football is not shown, rugby is broadcast on our TVs.",
    "We don't show football, rugby is broadcast on our TVs.",
    "We don't have Sky Sports, TNT Sports is available.",
    "We don't show football, rugby and cricket are broadcast on our TVs.",
    "We have Sky Sports, rugby is not available.",
    "We don't have Sky Sports, TNT Sports or BT Sport, we show football on our TVs.",
    "Live football, rugby and cricket are not shown, we have TNT Sports.",
    "We don't have Sky Sports, TNT Sports has every match on our screens.",
    "We don't show rugby, football will be shown on all our TVs.",
    "We don't show rugby, football and F1 will be shown on all our TVs.",
    "We don't have Sky Sports, TNT Sports has it all on our screens.",
    "Without Sky Sports, football is still shown on our TVs.",
    "No Sky Sports, football is shown on all our TVs via TNT.",
    "No Sky Sports, TNT Sports is available.",
    "We don't show rugby or cricket, football is shown on our TVs.",
    "We don't show rugby, cricket and F1, football is shown on our TVs.",
    "We don't have Sky Sports or TNT Sports, football is shown on our TVs.",
    "No rugby or cricket, football is shown on our TVs.",
    "Without Sky Sports, TNT Sports or BT Sport, football is shown on our TVs.",
  ])("retains independent affirmative clauses beside comma denials: %s", (quote) => {
    expectSportsPublication(quote, true);
  });
});

describe("keepEvidencedAmenities", () => {
  it.each([
    "WORLD CUP 2026",
    "Autumn Nations 2026",
    "No screens and no live sport at this pub.",
    "We have no TVs for the football.",
    "No Sky Sports here.",
    "No TNT Sports here.",
    "We do not show sport.",
    "We dont show sport.",
    "We don’t show sport.",
    "Never show sport.",
    "We do not show football.",
    "We don't show rugby.",
    "We don’t show cricket.",
    "We never show boxing.",
    "We never show football on our screens.",
    "We never show rugby on our TVs.",
    "We are not a sports pub.",
    "We aren't a sports bar.",
    "Watch televised news on our TVs.",
    "Watch Sky documentaries on our screens.",
    "Watch TNT dramas on our TVs.",
    "Watch BT adverts on our screens.",
    "Watch a kick tutorial on our TVs.",
    "Watch a tackle tutorial on our screens.",
    "Watch Alien vs Predator on our TVs.",
    "Watch Liverpool vs Man City",
    "Liverpool vs Man City live",
  ])("does not publish a quote that does not say sport is shown here: %s", (quote) => {
    const parsed = parsePubAmenityModelJson(JSON.stringify({
      amenities: { liveSports: { value: true, evidence: quote } },
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const kept = keepEvidencedAmenities(parsed.amenities, quote);
    expect(kept).toEqual({});
    expect(statedAmenities({ liveSports: quote })).toEqual({});
    expect(pubSpecificEvidence([
      { osmId: "a", sourceUrl: "https://pub.example/", amenities: { liveSports: quote } },
    ])).toEqual([]);
    expect(stampAmenityColumns(liftSiteStamps({ live_sports: SITE_STAMP }), kept).row)
      .toEqual({ live_sports: "" });
  });

  it.each([
    "We show live sport on our Sky Sports screens.",
    "Watch football on our TV screens.",
    "No food, but we show live sport on our TV screens.",
    "Live Sport",
    "LIVE SPORTS",
    "Sky Sports and TNT Sports",
    "Live Premier League Football",
    "Live sport on our TVs",
    "Live Sports Screenings",
    "Catch the rugby this season",
    "Playing all the big matches",
    "World Cup and Wimbledon matches screened in the garden.",
    "No food, but we show live sport.",
    "Sports pub",
    "Sports bar, restaurant and rooms",
    "The Crown is known as a \"Sports Pub\" for football and rugby.",
    "A pub known for televised sport.",
    "Live boxing on our screens.",
    "Watch Liverpool vs Man City live",
    "Watch Liverpool vs Man City football live",
    "No Sky Sports, but we show live sport on TNT Sports.",
    "We don't show football; we show rugby on our TVs.",
    "We show live sport on TNT Sports, but no Sky Sports.",
    "We show TNT Sports but no Sky Sports.",
    "No screens in the dining room. Watch football on our bar TVs.",
  ])("publishes affirmative televised sport evidence: %s", (quote) => {
    const parsed = parsePubAmenityModelJson(JSON.stringify({
      amenities: { liveSports: { value: true, evidence: quote } },
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const kept = keepEvidencedAmenities(parsed.amenities, quote);
    expect(kept).toEqual({ liveSports: quote });
    expect(pubSpecificEvidence([
      { osmId: "a", sourceUrl: "https://pub.example/", amenities: kept },
    ])).toEqual([{ osmId: "a", sourceUrl: "https://pub.example/", amenities: { liveSports: quote } }]);
    expect(stampAmenityColumns({ live_sports: "" }, kept).row)
      .toEqual({ live_sports: SITE_STAMP });
  });

  it("keeps a true value only when the quote is on the page", () => {
    const kept = keepEvidencedAmenities(
      {
        food: { value: true, evidence: "serves food every day" },
        beerGarden: { value: true, evidence: "Our Beer Garden opens" },
        liveSports: { value: true, evidence: "we show every match live" },
        cocktails: { value: false, evidence: "Cocktails are listed on the board" },
        pubQuiz: { value: true, evidence: "quiz" },
      },
      PAGE,
    );
    expect(kept.food).toBe("serves food every day");
    expect(kept.beerGarden).toBe("Our Beer Garden opens");
    expect(kept.liveSports).toBeUndefined();
    expect(kept.cocktails).toBeUndefined();
    expect(kept.pubQuiz).toBeUndefined();
    expect(evidenceQuoteIsOnPage(PAGE, "quiz")).toBe(false);
  });
});

describe("pubSpecificEvidence", () => {
  it("drops a page several pubs point at and gates the quotes of the rest", () => {
    const rows = [
      { osmId: "a", sourceUrl: "https://chain.example/food-drink", amenities: { liveSports: "Live Sport" } },
      { osmId: "b", sourceUrl: "https://chain.example/food-drink", amenities: {} },
      {
        osmId: "c",
        sourceUrl: "https://crown.example/",
        amenities: { pubQuiz: "Quiz Machine", food: "serves food every day" },
      },
      { osmId: "d", sourceUrl: "https://swan.example/", amenities: { nonAlcoholic: "soft drinks" } },
    ];
    expect(pubSpecificEvidence(rows)).toEqual([
      { osmId: "c", sourceUrl: "https://crown.example/", amenities: { food: "serves food every day" } },
    ]);
  });

  it("drops a quote repeated word for word across pubs on one host and keeps each pub's own", () => {
    const rows = [
      {
        osmId: "a",
        sourceUrl: "https://pubs.example/pubs/goose",
        amenities: { liveSports: "WATCH LIVERPOOL VS MAN CITY LIVE", beerGarden: "a hidden garden" },
      },
      {
        osmId: "b",
        sourceUrl: "https://pubs.example/pubs/george",
        amenities: { liveSports: "Watch Liverpool vs Man City live" },
      },
    ];
    expect(pubSpecificEvidence(rows)).toEqual([
      {
        osmId: "a",
        sourceUrl: "https://pubs.example/pubs/goose",
        amenities: { beerGarden: "a hidden garden" },
      },
    ]);
  });
});

describe("chain denylist", () => {
  const youngsRows = [
    { osmId: "a", sourceUrl: "https://www.youngs.co.uk/food-drink", amenities: { beerGarden: "Pub Gardens" } },
    { osmId: "b", sourceUrl: "https://www.youngs.co.uk/food-drink?pub=2", amenities: {} },
    { osmId: "c", sourceUrl: "https://www.youngs.co.uk/", amenities: { cocktails: "secret cocktail bars" } },
    {
      osmId: "d",
      sourceUrl: "https://pubs.example/pubs/goose",
      amenities: { liveSports: "WATCH LIVERPOOL VS MAN CITY LIVE", beerGarden: "a hidden garden" },
    },
    { osmId: "e", sourceUrl: "https://pubs.example/pubs/george", amenities: { liveSports: "Watch Liverpool vs Man City live" } },
  ];

  it("proves a page read by one pub on each of two runs, whatever the first read kept", () => {
    const firstRun = provenChainEvidence([{ osmId: "a", sourceUrl: "https://chain.example/locations" }]);
    expect(firstRun.pages).toEqual([]);
    const secondRun = [
      { osmId: "b", sourceUrl: "https://www.chain.example/locations/", amenities: { beerGarden: "Pub Gardens" } },
    ];
    expect(pubSpecificEvidence(secondRun)).toHaveLength(1);
    expect(pubSpecificEvidence(secondRun, firstRun)).toEqual([]);
    expect(mergeChainDenylists(firstRun, provenChainEvidence(secondRun))).toMatchObject({
      pages: ["chain.example/locations"],
      readers: { "chain.example/locations": ["a", "b"] },
    });
  });

  it("keeps a pub that reads a proven chain page alone on a later run out of the evidence", () => {
    const denylist = provenChainEvidence(youngsRows);
    const laterRun = [
      { osmId: "f", sourceUrl: "https://www.youngs.co.uk/food-drink/", amenities: { beerGarden: "Pub Gardens" } },
      {
        osmId: "h",
        sourceUrl: "https://pubs.example/pubs/swan",
        amenities: { liveSports: "watch Liverpool vs Man City LIVE", food: "serves food every day" },
      },
    ];
    expect(pubSpecificEvidence(laterRun)).toHaveLength(2);
    expect(pubSpecificEvidence(laterRun, denylist)).toEqual([
      { osmId: "h", sourceUrl: "https://pubs.example/pubs/swan", amenities: { food: "serves food every day" } },
    ]);
    const homeAlone = [
      { osmId: "g", sourceUrl: "https://www.youngs.co.uk", amenities: { liveSports: "Live Sport on every screen" } },
    ];
    expect(pubSpecificEvidence(homeAlone)).toHaveLength(1);
    expect(pubSpecificEvidence(homeAlone, denylist)).toEqual([]);
  });

  it("does not let a dataset venue's read of a page an OSM pub read prove it chain-wide, whatever came of either read", () => {
    const page = "https://www.greeneking.co.uk/pubs/greater-london/butchers-hook";
    const duplicate: HarvestRead = {
      status: "ok",
      name: "Butchers Hook",
      venueId: "venue-dup",
      sourceUrl: page,
      verifiedAt: "2026-10-05",
      amenities: { food: "savour delicious pub classics" },
    };
    const osm: HarvestRead = { status: "quota", venueId: "venue-osm", sourceUrl: page };
    const fresh = new Map<string, HarvestRead>([["venue/venue-dup", duplicate]]);
    const merged = mergeHarvestEvidence({
      previousRows: [],
      fresh,
      checkpoint: { "way/151288979": osm, "venue/venue-dup": duplicate },
      knownChainPages: EMPTY_CHAIN_DENYLIST,
    });
    expect(merged.chainPages.pages).toEqual([]);
    expect(merged.rows).toEqual([]);
    const ownRow = { osmId: "way/151288979", venueId: "venue-osm", sourceUrl: page, amenities: { food: "savour delicious pub classics" } };
    const kept = mergeHarvestEvidence({
      previousRows: [ownRow],
      fresh,
      checkpoint: { "venue/venue-dup": duplicate },
      knownChainPages: EMPTY_CHAIN_DENYLIST,
    });
    expect(kept.chainPages.pages).toEqual([]);
    expect(kept.rows.map((row) => row.osmId)).toEqual(["way/151288979"]);
  });

  it("checks robots and the source policy again on the page an extra link lands on", async () => {
    const deps = (landing: string, allowed: (url: string) => boolean, harvestable: (url: string) => boolean) => ({
      chainPages: EMPTY_CHAIN_DENYLIST,
      isHarvestable: harvestable,
      robots: async (url: string) => ({ allowed: allowed(url) }),
      readHtml: async () => ({ ok: true as const, url: landing, text: "landed text" }),
    });
    const landing = "https://landing.example/pub";
    const link = "https://pub.example/whats-on";
    expect(await readExtraPage(link, deps(landing, () => true, () => true))).toEqual({ url: landing, text: "landed text" });
    expect(await readExtraPage(link, deps(landing, (url) => url !== landing, () => true))).toBeNull();
    expect(await readExtraPage(link, deps(landing, () => true, (url) => url !== landing))).toBeNull();
  });

  it("refuses a malformed list rather than reading it as empty", () => {
    expect(() => parseChainDenylist(null)).toThrow();
    expect(() => parseChainDenylist({ pages: [] })).toThrow();
    const empty = { pages: [], quotes: [], readers: {}, quoteReaders: [] };
    expect(parseChainDenylist(empty)).toEqual(EMPTY_CHAIN_DENYLIST);
    expect(() => parseChainDenylist({ pages: [], quotes: [], readers: {} })).toThrow();
    expect(() => parseChainDenylist({ pages: [], quotes: [], quoteReaders: [] })).toThrow();
    expect(() => parseChainDenylist({ ...empty, pages: [1] })).toThrow();
    expect(() => parseChainDenylist({ ...empty, quotes: [{ host: "a.example", key: "nope", quote: "free wifi" }] })).toThrow();
    expect(() => parseChainDenylist({ ...empty, quotes: [{ host: "a.example/pubs", key: "food", quote: "food" }] })).toThrow();
    expect(() => parseChainDenylist({ ...empty, readers: { "a.example": "x" } })).toThrow();
    expect(() => parseChainDenylist({ ...empty, readers: { "a.example": [""] } })).toThrow();
    expect(() => parseChainDenylist({ ...empty, quoteReaders: [{ host: "a.example", key: "food", quote: "pies" }] })).toThrow();
    expect(() =>
      parseChainDenylist({ ...empty, quoteReaders: [{ host: "a.example/pubs", key: "food", quote: "pies", readers: ["a"] }] }),
    ).toThrow();
  });
});

describe("stampAmenityColumns", () => {
  it("writes the site stamp into a blank column and leaves a stated answer alone", () => {
    const { row, stamped } = stampAmenityColumns(
      { food: "", cocktails: "no", beer_garden: "yes (summer)" },
      {
        food: "serves food every day",
        cocktails: "Cocktails are listed on the board",
        beerGarden: "Our beer garden opens",
      },
    );
    expect(row.food).toBe(SITE_STAMP);
    expect(row.cocktails).toBe("no");
    expect(row.beer_garden).toBe("yes (summer)");
    expect(stamped).toEqual(["food"]);
    expect(amenityColumnIsBlank("")).toBe(true);
    expect(amenityColumnIsBlank("n/a")).toBe(true);
    expect(amenityColumnIsBlank("no")).toBe(false);
  });
});

describe("projectPubAmenitySpend", () => {
  it("prices the Flash-Lite text SKU under the job cap for the London pub set", () => {
    const spend = projectPubAmenitySpend({
      calls: 1882,
      inputTokensPerCall: 3000,
      outputTokensPerCall: 800,
      inputUsdPerMillion: FLASH_LITE_SKU.inputUsdPerMillion,
      outputUsdPerMillion: FLASH_LITE_SKU.outputUsdPerMillion,
    });
    expect(spend).toBeCloseTo(1.16684, 4);
    expect(spend).toBeLessThan(JOB_SPEND_CAP_USD);
  });
});

describe("matchPubToVenue", () => {
  const venues = [
    { venueId: "venue-near", name: "The Shy Horse", lat: 51.5, lng: -0.1 },
    { venueId: "venue-far", name: "The Shy Horse", lat: 51.7, lng: -0.4 },
    { venueId: "venue-other", name: "The Crown and Treaty", lat: 51.5, lng: -0.1 },
  ];

  it("picks the closest pub whose name agrees", () => {
    const match = matchPubToVenue(
      {
        osmId: "node/1",
        name: "The Shy Horse",
        lat: 51.5002,
        lng: -0.1002,
        website: "https://example.com/shy-horse",
      },
      venues,
    );
    expect(match?.venueId).toBe("venue-near");
  });

  it("does not match a different pub that only shares a word", () => {
    const match = matchPubToVenue(
      {
        osmId: "node/2",
        name: "The Crown",
        lat: 51.5,
        lng: -0.1,
        website: "https://example.com/crown",
      },
      venues,
    );
    expect(match).toBeNull();
  });
});

describe("firecrawlMayReread", () => {
  it("rereads only what the network or a script kept from the plain read", () => {
    for (const reason of ["timeout", "fetch-failed", "http-429", "http-503"]) expect(firecrawlMayReread({ ok: false, reason })).toBe(true);
    for (const reason of ["http-401", "http-403", "http-451", "http-404", "http-410", "redirect-refused", "not-html"]) {
      expect(firecrawlMayReread({ ok: false, reason })).toBe(false);
    }
    expect(firecrawlMayReread({ ok: true, url: "https://a.example/", text: "Loading" })).toBe(true);
    expect(firecrawlMayReread({ ok: true, url: "https://a.example/", text: "x".repeat(200) })).toBe(false);
  });
});

describe("located own sites", () => {
  const deps = {
    chainPages: { ...EMPTY_CHAIN_DENYLIST, pages: ["chainpubs.example/the-crown"] },
    isHarvestable: (url: string) => !url.includes("tripadvisor"),
    ownSite: (name: string, url: string) => (new URL(url).hostname.includes(name.split(" ").at(-1)!.toLowerCase()) ? url : null),
  };

  it("keeps the first permitted, non-chain hit whose host carries the pub's name", () => {
    const hits = [
      { url: "https://www.tripadvisor.co.uk/crown" },
      { url: "https://chainpubs.example/the-crown" },
      { url: "https://www.thecrownislington.example/" },
    ];
    expect(locatedOwnSite("The Crown", hits, deps)).toBe("https://www.thecrownislington.example/");
    expect(locatedOwnSite("The Crown", hits.slice(0, 2), deps)).toBeNull();
  });
});

describe("street locators", () => {
  it("confirms an address by its postcode when it has one, else its street, and never with neither", () => {
    const clapham = "The Two Brewers, 114 Clapham High Street, London SW4 7UJ";
    expect(pageStatesAddress(clapham, { postcode: "EC1Y 8JJ", street: ["whitecross", "street"] })).toBe(false);
    expect(pageStatesAddress(clapham, { postcode: "SW4 7UJ", street: null })).toBe(true);
    expect(pageStatesAddress(clapham, { postcode: null, street: ["clapham", "high", "street"] })).toBe(true);
    expect(pageStatesAddress(clapham, { postcode: null, street: null })).toBe(false);
  });
});

describe("scoped harvest guards", () => {
  const reads = [
    { osmId: "node/1", sourceUrl: "https://www.theguardhouse.example/" },
    { osmId: "node/2", sourceUrl: "https://www.chain.example/pubs/swan" },
    { osmId: "node/3", sourceUrl: "https://www.chain.example/pubs/crown" },
  ];

  it("leaves unread a page another pub read, and any page of a site only one other pub reads", () => {
    expect(siteOfAnotherPub("https://theguardhouse.example/menu", "venue/a", reads)).toBe(true);
    expect(siteOfAnotherPub("https://www.chain.example/pubs/swan/", "venue/a", reads)).toBe(true);
    expect(siteOfAnotherPub("https://www.chain.example/pubs/lion", "venue/a", reads)).toBe(false);
    expect(siteOfAnotherPub("https://www.theguardhouse.example/", "node/1", reads)).toBe(false);
    expect(siteOfAnotherPub("https://new.example/", "venue/a", reads)).toBe(false);
  });

  it("never takes a site OSM gives a pub away from it", () => {
    const reads = [{ osmId: "venue/a", sourceUrl: "https://thecrownandanchor.example/", status: "read" }];
    expect(siteOfAnotherPub("https://thecrownandanchor.example/", "node/9", reads)).toBe(false);
  });
});
