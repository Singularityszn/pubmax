import { expectedClosedIds } from "@/__tests__/helpers/expectedClosures";
import { describe, it, expect, beforeAll, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
import { execFileSync } from "node:child_process";
import { promises as fs } from "fs";
import path, { join } from "path";

import registry from "@/data/freshness_registry.json";
import sitemap from "@/app/sitemap";
import { loadRegionalPubPints } from "@/lib/regionalPubPints.server";
import { getCity, listEnabledCities } from "@/lib/cities";
import { listBoroughs } from "@/lib/boroughs";
import { areaCanonicalRoute, areaLandingRoute } from "@/lib/areaLanding";
import { listDrinkBrandPlaceLandings } from "@/lib/drinkBrandPlaceLanding";
import { cityDrinkLandingRoute } from "@/lib/cityPintLanding";
import { loadCityPages } from "@/lib/cityPintLanding.server";
import { loadTownPages } from "@/lib/ukTownPints.server";
import { stationFromSlug, stations } from "@/lib/stationPages";
import { stationListedPints } from "@/lib/stationListedPints.server";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { newestRead } from "@/lib/answerFirst";
import { landmarks } from "@/lib/landmarks";
import { generateMetadata as pubMetadata } from "@/app/pubs/[id]/page";
import { searchPubPages } from "@/lib/searchPubPages.server";
import { searchablePintPub } from "@/lib/searchPubPagesBuild.server";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukBasePubsInBounds } from "@/lib/ukBaseIndex";
import { hasOwnHistory, loadHistoricPubs } from "@/lib/historic";
import { loadPintIndexArchive } from "@/lib/pintIndexSnapshot.server";
import {
  DRINK_BRAND_LANDING_CATALOG,
  buildDrinkBrandLanding,
} from "@/lib/drinkBrandLanding";
import { loadBeerPricedVenues } from "@/lib/listedBeerPrices.server";
import { loadDrinkBrandLandings } from "@/lib/drinkBrandLanding.server";
import { loadDrinkBrandAreaLandings } from "@/lib/drinkBrandAreaLanding.server";
import { PERFORMANCE_BUDGETS } from "@/lib/performanceBudgets";
import { NAMED_ROUTES } from "@/lib/namedRoutes";
import { loadAreaLandings } from "@/lib/areaLanding.server";
import { PRICED_LANDING_PUBLICATION_FLOORS } from "@/lib/pricedLanding";
import { PUBLIC_UPDATES } from "@/lib/publicUpdates";
import { groupVenuePrices, type VenuePrice } from "@/lib/venues";
import type { MetadataRoute } from "next";

const NEWEST_UPDATE = PUBLIC_UPDATES.map((update) => update.date).toSorted().at(-1)!;
const DAY_AFTER_NEWEST_UPDATE = new Date(Date.parse(`${NEWEST_UPDATE}T00:00:00Z`) + 86_400_000)
  .toISOString().slice(0, 10);

// The number of static hub URLs the generator emits (the fixed list in
// app/sitemap.ts). Kept here so a
// change to that list is a conscious test edit. Includes /about (founder story
// + press kit hub), /founders (the numbered public wall of the first hundred
// claimed handles), the two legal content pages (/privacy, /terms), the data
// credits page (/credits) linked from the site footer, /account/delete, the
// public account-deletion page Play Console holds in its Data safety form and
// expects to be able to open, /spoons-value, the national Wetherspoon units-per-tenner ranking,
// /price-pulse, the weekly Price Pulse and its "Where your £6 goes" explainer, and
// /time-machine, the pint price time machine over the dated history file.
// The public /feedback, /updates and /pal pages also belong in this list.
// /pub-crawl-cost is the public calculator. /guides carries pub of the week,
// short crawl guides and the oldest cited pubs.
const STATIC_HUB_COUNT = 25;

// Wave S1.2 — sitemap sanity. Runs the real generator against the bundled
// dataset (process.cwd() is the repo root in tests, so public/data/*.json is
// read for real). Asserts the shape and, critically, that NO token/UGC/auth
// surface ever leaks into the sitemap.

const SITE = "https://pubmaxxing.com";

// Every prefix app/robots.ts disallows must be absent from the sitemap.
const FORBIDDEN_SUBSTRINGS = [
  "/api/",
  "/admin",
  "/p/",
  "/rounds/",
  "/plan/",
  "/bar-tab/",
  "/messages",
  "/profile",
  "/activity",
  "/auth",
  "/discover",
  "/drinks",
  "/feed",
  "/stories",
];

// Query strings carry map/crawl tokens; a sitemap URL must be a bare canonical.
// Expected per-family counts, derived from the SAME data sources the generator
// reads — so the test detects real coverage loss (a shrunken dataset, a dropped
// family) without hard-coding a brittle magic total.
type ExpectedCounts = {
  cities: number;
  boroughs: number;
  landmarks: number;
  historic: number;
  venues: number;
  editions: number;
  drinkBrands: number;
  drinkBrandAreas: number;
  drinkBrandPlaces: number;
  cityPages: number;
  areas: number;
  namedRoutes: number;
  total: number;
};

async function expectedCounts(): Promise<ExpectedCounts> {
  const file = path.join(
    process.cwd(),
    "public",
    "data",
    "pint_prices_app_dataset.json",
  );
  const rows = JSON.parse(await fs.readFile(file, "utf8")) as VenuePrice[];
  const closed = expectedClosedIds();
  const venues = groupVenuePrices(rows).filter((venue) => !closed.has(venue.id));
  const cities = listEnabledCities().filter((c) => c.id !== "london").length;
  const boroughs = listBoroughs(venues).length;
  const historic = (await loadHistoricPubs()).filter(hasOwnHistory).length;
  // One URL per dated Pint Index edition actually published. A frozen month is
  // a real citation whatever the live month holds.
  const editions = (await loadPintIndexArchive()).length;
  // Governed landing pages come from the SAME loaders the routes render, so a
  // page the sitemap advertises is a page that exists.
  const drinkBrands = (await loadDrinkBrandLandings()).length;
  const drinkBrandAreas = (await loadDrinkBrandAreaLandings()).length;
  const regions = await loadRegionalPubPints();
  if (!regions?.length) throw new Error("Expected the regional pub dataset to contain dated pints");
  const counts = {
    cities,
    boroughs,
    landmarks: landmarks.length,
    historic,
    venues: venues.length + regions.flatMap(({ pubs }) => pubs).length + (await searchPubPages()).size,
    editions,
    drinkBrands,
    drinkBrandAreas,
    drinkBrandPlaces: listDrinkBrandPlaceLandings("borough", venues).length + listDrinkBrandPlaceLandings("station", venues).length,
    cityPages: [...(await loadCityPages()).values()].reduce((total, { drinks }) => total + 1 + drinks.length, 0) + (await loadTownPages()).size,
    areas: (await loadAreaLandings()).filter((landing) => areaCanonicalRoute(landing) === areaLandingRoute(landing.areaSlug)).length,
    namedRoutes: NAMED_ROUTES.length,
  };
  return {
    ...counts,
    total:
      STATIC_HUB_COUNT +
      counts.cities +
      counts.boroughs +
      stations.length +
      counts.landmarks +
      counts.historic +
      counts.venues +
      counts.editions +
      counts.drinkBrands +
      counts.drinkBrandAreas +
      counts.drinkBrandPlaces +
      counts.cityPages +
      counts.areas +
      counts.namedRoutes,
  };
}

describe("sitemap()", () => {
  it("lists the Guinness guide once and omits its permanent redirect", () => {
    expect(urls.filter(url => url === `${SITE}/drink/guinness`)).toHaveLength(1);
    expect(urls).not.toContain(`${SITE}/guinness-index`);
  });
  let entries: MetadataRoute.Sitemap;
  let urls: string[];
  let expected: ExpectedCounts;
  let areaLandings: Awaited<ReturnType<typeof loadAreaLandings>>;

  const familyCount = (prefix: string) =>
    urls.filter((u) => u.startsWith(`${SITE}${prefix}`)).length;

  beforeAll(async () => {
    entries = await sitemap();
    urls = entries.map((e) => e.url);
    expected = await expectedCounts();
    areaLandings = await loadAreaLandings();
  });

  it("emits exactly the dataset-derived total (no silent coverage loss)", () => {
    expect(entries.length).toBe(expected.total);
    for (const venueId of expectedClosedIds()) expect(urls).not.toContain(`${SITE}/pubs/${venueId}`);
    expect(urls).toContain(`${SITE}/pubs/venue-1mfxgww`);
  });

  it("lists a national pub exactly when its page lets search index it", async () => {
    const listed = new Set(urls.filter((url) => url.startsWith(`${SITE}/pubs/venue-uk-`)).map((url) => url.slice(`${SITE}/pubs/`.length)));
    expect(listed.size).toBeGreaterThan(0);
    const priced = (await ukBasePubsInBounds({ south: -90, north: 90, west: -180, east: 180 })).filter((pub) => pub.listedPint && !pub.curatedVenueId);
    const others = priced.filter(({ id }) => !listed.has(id)).filter((_, index) => index % 20 === 0);
    expect(others.length).toBeGreaterThan(0);
    const titles: string[] = [];
    for (const id of [...listed, ...others.map((pub) => pub.id)]) {
      const { title, robots, alternates } = await pubMetadata({ params: Promise.resolve({ id }) });
      if (listed.has(id)) {
        expect(robots, id).toBeUndefined();
        expect(alternates?.canonical).toBe(`/pubs/${id}`);
        titles.push(String(title));
      } else expect(robots, id).toMatchObject({ index: false });
    }
    expect(new Set(titles).size).toBe(titles.length);
    // The curated Green Man, venue-1k5hygo, stands 280 m from this record of the same pub.
    expect(listed).not.toContain("venue-uk-w837636082");
  });

  it("needs a listed pint of a stated size and five drinks from the pub's own menu", async () => {
    const pub = (await ukBasePubsInBounds({ south: -90, north: 90, west: -180, east: 180 })).find(({ id }) => id === "venue-uk-n1455197864")!;
    const now = Date.parse("2026-12-22T12:00:00Z");
    const row = (drinkLabel: string, category = "soft-drink", servingSize?: string): UkPriceBundleRow => ({
      venueId: pub.id, name: pub.name, category, priceGbp: 5, lane: "site-harvest", standing: "listed", sourceUrl: "https://example.org/menu",
      publisher: "example.org", observedAt: "2026-12-15T12:00:00Z", basis: null, sampleSize: null, drinkLabel, ...(servingSize ? { servingSize } : {}),
    });
    const soft = ["Coca-Cola", "Lemonade", "Orange Juice", "Tonic Water"].map((name) => row(name));
    const search = (rows: UkPriceBundleRow[]) => searchablePintPub({ ...pub, listedPint: [500, "2026-12-15"] }, rows, now);
    expect(search([row("Guinness", "beer", "Pint"), ...soft])).toMatchObject({ pint: { priceGbp: 5, pintName: "Guinness", observedOn: "2026-12-15" } });
    expect(search([row("Guinness", "beer", "Pint"), ...soft.slice(1)])).toBeNull();
    expect(search([row("Guinness", "beer"), ...soft])).toBeNull();
    expect(search([row("Guinness", "beer", "Half"), ...soft])).toBeNull();
  });

  it("lists the four supported station networks without tram or National Rail-only stops", () => {
    for (const slug of ["oxford-circus", "barking-riverside", "battersea-park", "bethnal-green-rail", "abbey-wood", "woolwich-arsenal"]) {
      expect(urls).toContain(`${SITE}/stations/${slug}`);
    }
    for (const slug of ["addington-village", "birkbeck", "beckenham-junction", "albany-park", "city-thameslink", "kings-cross"]) {
      expect(urls).not.toContain(`${SITE}/stations/${slug}`);
    }
  });

  it("lists published Pint Index editions and omits the retired June page", () => {
    expect(familyCount("/pint-index/")).toBe(expected.editions);
    expect(urls).not.toContain(`${SITE}/pint-index/2026-06`);
  });

  it("includes the core static hubs", () => {
    for (const hub of [
      "/",
      "/map",
      "/pint-index",
      "/borough",
      "/pint-index",
      "/historic",
      "/guides",
      "/crawls",
      "/about",
      "/spoons-value",
      "/price-pulse",
      "/pub-crawl-cost",
    ]) {
      expect(urls).toContain(hub === "/" ? SITE : `${SITE}${hub}`);
    }
  });

  it("lists the public Pub Pal introduction once without advertising private chat", () => {
    expect(urls.filter((url) => url === `${SITE}/pal`)).toHaveLength(1);
    expect(urls).not.toContain(`${SITE}/pal/chat`);
  });

  it("lists the brand-relevant discovery routes a stranger can be sent to", () => {
    for (const hub of ["/", "/map", "/social?tab=discover", "/about", "/how-we-estimate", "/feedback", "/updates"]) {
      expect(urls).toContain(hub === "/" ? SITE : `${SITE}${hub}`);
    }
  });

  it("uses editorial dates for legal pages and omits unknown dates", () => {
    for (const [path, date] of [["/terms", "2026-12-12"], ["/privacy", "2026-12-24"], ["/account/delete", "2026-12-05"]]) {
      const entry = entries.find((item) => item.url === `${SITE}${path}`);
      expect(new Date(entry!.lastModified!).toISOString().slice(0, 10)).toBe(date);
    }
    for (const path of ["/about", "/feedback", "/pal", "/how-we-estimate", "/pub-crawl-cost", "/crawls", "/places", "/credits", "/founders", ...landmarks.map((landmark) => `/landmark/${landmark.id}`)]) {
      const entry = entries.find((item) => item.url === `${SITE}${path}`);
      expect(entry, path).toBeDefined();
      expect(entry!.lastModified, path).toBeUndefined();
    }
  });

  it("dates the updates page from its latest released note", () => {
    const update = entries.find((entry) => entry.url === `${SITE}/updates`);
    expect(new Date(update!.lastModified!).toISOString()).toBe(`${NEWEST_UPDATE}T00:00:00.000Z`);
  });

  it("uses an appended newer release to date the updates page", async () => {
    vi.resetModules();
    vi.doMock("@/lib/publicUpdates", async (importOriginal) => {
      const actual = await importOriginal<typeof import("@/lib/publicUpdates")>();
      return {
        PUBLIC_UPDATES: [
          ...actual.PUBLIC_UPDATES,
          { id: "appended-release", date: DAY_AFTER_NEWEST_UPDATE, title: "A newer release", changes: ["A verified change."] },
        ],
      };
    });
    try {
      const { default: appendedSitemap } = await import("@/app/sitemap");
      const update = (await appendedSitemap()).find((entry) => entry.url === `${SITE}/updates`);
      expect(new Date(update!.lastModified!).toISOString()).toBe(`${DAY_AFTER_NEWEST_UPDATE}T00:00:00.000Z`);
    } finally {
      vi.doUnmock("@/lib/publicUpdates");
      vi.resetModules();
    }
  });

  it("advertises no /near or /plan page, because both ship noindex", () => {
    // /near is a per-user, location-dependent view and carries
    // `robots: { index: false }` (app/near/page.tsx). A sitemap row for a
    // noindex URL is a contradictory signal: Search Console reports it as
    // "Submitted URL marked noindex" rather than indexing it. The borough
    // pages carry the indexable price content, and they are listed below.
    // /plan, the blank composer, is noindex for the same reason (app/plan/page.tsx).
    expect(urls).not.toContain(`${SITE}/near`);
    expect(urls).not.toContain(`${SITE}/plan`);
    expect(urls).toContain(`${SITE}/borough`);
  });

  it("publishes the city picker once, at /places, and never at /choose-city", () => {
    // ONE picker, and the page the sitemap names is the page the canonical
    // names (app/places/page.tsx). /choose-city 308s here, so a row for it
    // would advertise a redirect and split the city list over two addresses.
    expect(urls.filter((url) => url === `${SITE}/places`).length).toBe(1);
    expect(urls).not.toContain(`${SITE}/choose-city`);
  });

  it("omits the account-only Vibes and Social pages", () => {
    expect(urls).not.toContain(`${SITE}/tonight`);
    expect(urls).not.toContain(`${SITE}/today`);
    expect(urls).not.toContain(`${SITE}/social`);
  });

  it("emits the promised count for every dynamic family", () => {
    expect(familyCount("/map/")).toBe(expected.cities);
    expect(urls.filter((u) => /\/borough\/[^/]+$/.test(u))).toHaveLength(expected.boroughs);
    expect(urls.filter((u) => /\/(borough|stations)\/[^/]+\/drink\/[^/]+$/.test(u))).toHaveLength(expected.drinkBrandPlaces);
    expect(expected.drinkBrandPlaces).toBeGreaterThan(0);
    expect(urls.filter((u) => /\/places\/[^/]+(\/drink\/[^/]+)?$/.test(u))).toHaveLength(expected.cityPages);
    expect(expected.cityPages).toBeGreaterThan(0);
    expect(familyCount("/landmark/")).toBe(expected.landmarks);
    expect(familyCount("/historic/")).toBe(expected.historic);
    expect(familyCount("/pubs/")).toBe(expected.venues);
    expect(familyCount("/ledger/")).toBe(0);
    expect(familyCount("/drink/")).toBe(expected.drinkBrands);
    expect(urls.filter((u) => /\/area\/[^/]+\/drink\//.test(u))).toHaveLength(expected.drinkBrandAreas);
    expect(urls.filter((u) => /\/area\/[^/]+$/.test(u))).toHaveLength(expected.areas);
    expect(expected.areas).toBeGreaterThan(0);
    expect(familyCount("/routes/")).toBe(expected.namedRoutes);
    expect(expected.drinkBrands).toBeGreaterThan(0);
    expect(expected.drinkBrandAreas).toBeGreaterThan(0);
    // Sanity floors so a "0 expected" (dataset wipe) can't make the test pass.
    expect(expected.boroughs).toBeGreaterThan(0);
    expect(expected.historic).toBeGreaterThan(0);
    expect(expected.venues).toBeGreaterThan(0);
  });

  it("advertises only the catalogue brands that clear their own floor", async () => {
    // The catalogue decides what MAY publish; PRICED_LANDING_PUBLICATION_FLOORS
    // decides what does. Both halves matter, so walk every catalogue brand and
    // check the sitemap against the loader's own verdict for it.
    const venues = await loadBeerPricedVenues();
    const published: string[] = [];
    const cityDrinks = [...(await loadCityPages()).values()].flatMap(city => city.drinks);

    for (const brand of DRINK_BRAND_LANDING_CATALOG) {
      const url = `${SITE}/drink/${encodeURIComponent(brand.id)}`;
      if (buildDrinkBrandLanding(brand.id, venues)) {
        expect(urls, `${brand.id} publishes but is unadvertised`).toContain(url);
        published.push(url);
        continue;
      }
      expect(urls, `${brand.id} is below the floor but advertised`).not.toContain(url);
      // London children require the London parent. Other cities publish
      // independently and must match their own route loader exactly.
      const cities = cityDrinks.filter(drink => drink.brandSlug === brand.id)
        .map(drink => SITE + cityDrinkLandingRoute(drink));
      const children = urls.filter(candidate => candidate.endsWith(`/drink/${brand.id}`));
      expect(children.sort()).toEqual(cities.sort());
    }

    // Every beer can clear the floor, so the sitemap must hold these pages and no others.
    expect(urls.filter((url) => new URL(url).pathname.startsWith("/drink/")).sort()).toEqual(published.sort());
  });

  it("advertises area-brand pages again, each under its published brand parent", () => {
    const areaUrls = urls.filter((url) => /\/area\/[^/]+\/drink\/[^/]+$/.test(url));
    expect(areaUrls).toContain(`${SITE}/area/victoria/drink/guinness`);
    for (const url of areaUrls) {
      const brandSlug = url.slice(url.lastIndexOf("/") + 1);
      expect(urls, `${url} has no published /drink/${brandSlug} parent`).toContain(`${SITE}/drink/${brandSlug}`);
    }
  });

  it("advertises an /area/{slug} page only for an area that clears the area floor", () => {
    // The area root publishes on PRICED_LANDING_PUBLICATION_FLOORS.area priced
    // pubs alone (lib/areaLanding.ts). An area below it redirects to the map,
    // so advertising it would advertise a redirect.
    const published = new Set<string>(areaLandings.map((landing) => landing.areaSlug));
    for (const url of urls.filter((candidate) => /\/area\/[^/]+$/.test(candidate))) {
      expect(published.has(url.slice(url.lastIndexOf("/") + 1)), url).toBe(true);
    }
    for (const landing of areaLandings) {
      expect(landing.totalPricedVenues).toBeGreaterThanOrEqual(PRICED_LANDING_PUBLICATION_FLOORS.area);
    }
  });

  it("advertises neither the photo wall nor Dog of the week, because both are user photos", () => {
    expect(urls).not.toContain(`${SITE}/wall`);
    expect(urls).not.toContain(`${SITE}/dog-of-the-week`);
  });

  it("advertises no /out page, because it duplicates /tonight's claim", () => {
    // /out lists the same baseline What's-On rows /tonight already publishes for
    // the same city, so it ships noindex (app/out/page.tsx) until L2 and L4 give
    // it content of its own. A sitemap entry would vouch for the duplicate.
    expect(urls).not.toContain(`${SITE}/out`);
  });

  it("advertises no token / UGC / auth surface", () => {
    for (const url of urls) {
      const pathname = new URL(url).pathname;
      for (const bad of FORBIDDEN_SUBSTRINGS) {
        // The private /feed family does not include the public /feedback page.
        const forbidden = bad === "/feed"
          ? pathname === bad || pathname.startsWith(`${bad}/`)
          : url.includes(bad);
        expect(forbidden, `${url} must not advertise ${bad}`).toBe(false);
      }
    }
  });

  it("emits absolute canonical URLs without unexpected query parameters", () => {
    for (const url of urls) {
      expect(url === SITE || url.startsWith(`${SITE}/`)).toBe(true);
      if (url !== `${SITE}/social?tab=discover`) expect(url).not.toContain("?");
      expect(url).not.toContain("#");
    }
  });

  it("has no duplicate URLs", () => {
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("uses the station guide's latest price date and never stamps future or epoch-zero dates", async () => {
    const venues = await loadPintPriceLandingVenuesOrThrow();
    const index = await readCityVenueIndex(getCity("london"));
    for (const slug of ["london-bridge", "acton-main-line"]) {
      const pubs = await stationListedPints(stationFromSlug(slug)!, venues, index);
      const latest = newestRead(pubs.map((row) => row.evidence?.observedAt));
      const entry = entries.find((item) => item.url === `${SITE}/stations/${slug}`);
      expect(entry?.lastModified, slug).toEqual(latest ? new Date(latest) : undefined);
    }

    const now = Date.now();
    for (const entry of entries) {
      if (entry.lastModified === undefined) continue;
      expect(entry.lastModified).toBeInstanceOf(Date);
      const time = (entry.lastModified as Date).getTime();
      expect(time).toBeGreaterThan(0);
      expect(time).toBeLessThanOrEqual(now);
    }
  });
});

// A SITEMAP-LISTED ROUTE CARRIES A BUDGET.
//
// The sitemap is the list of pages we ASK a crawler and a stranger to open, and
// perf/route-budgets.json is the only gate that measures what a page costs. A
// family on the first list and off the second is a page that reads as a pass
// and can never fail again: /spoons-value was crawlable, sitemap-listed and
// unbudgeted while serving 683 KB of HTML over 806 server-rendered table rows,
// the heaviest document the site publishes. scripts/check-budget-ratchet.mjs
// already refuses the REMOVAL of a budgeted route on that reasoning; it has no
// rule for a crawlable route that was never added, and this is that rule.
//
// A FAMILY is what is checked, not a URL: the sitemap lists 1,995 /ledger/{id}
// pages and one of them is measured, which is the honest shape of the budget
// (perf/route-budgets.json holds concrete instances, /map/london included).
//
// BUDGET_EXEMPT_FAMILIES is EMPTY, and it may only ever shrink back to empty: a
// row there is a family we advertise and do not measure, and it has to argue
// its own case in one sentence.
const familyOf = (path: string): string => {
  const segments = path.split("/").filter(Boolean);
  return segments.length === 0 ? "/" : `/${segments[0]}`;
};

const BUDGET_EXEMPT_FAMILIES: ReadonlyArray<{ family: string; why: string }> = [
];

describe("every sitemap-listed family carries a performance budget", () => {
  it("names a budgeted route in every family it advertises", async () => {
    const families = new Set(
      (await sitemap()).map((entry) => familyOf(new URL(entry.url).pathname)),
    );

    const budgeted = new Set(PERFORMANCE_BUDGETS.routes.map((route) => familyOf(route.path)));
    const exempt = new Set(BUDGET_EXEMPT_FAMILIES.map((row) => row.family));

    const unbudgeted = [...families]
      .filter((family) => !budgeted.has(family) && !exempt.has(family))
      .sort();
    expect(
      unbudgeted,
      "add a measured row to perf/route-budgets.json (docs/PERFORMANCE_BUDGETS.md), or argue the family in BUDGET_EXEMPT_FAMILIES",
    ).toEqual([]);
  });

  it("keeps the exemption list honest: every row is advertised and still unbudgeted", async () => {
    const families = new Set(
      (await sitemap()).map((entry) => familyOf(new URL(entry.url).pathname)),
    );
    const budgeted = new Set(PERFORMANCE_BUDGETS.routes.map((route) => familyOf(route.path)));

    const stale = BUDGET_EXEMPT_FAMILIES.filter(
      (row) => !families.has(row.family) || budgeted.has(row.family),
    ).map((row) => row.family);
    expect(
      stale,
      "delete these rows: the family is no longer advertised, or it now carries a budget",
    ).toEqual([]);
  });

  it("measures the crawlable landings the map-deep-link rows live on", () => {
    const paths = new Set(PERFORMANCE_BUDGETS.routes.map((route) => route.path));
    for (const path of [
      "/borough/westminster",
      "/historic/prospect-of-whitby",
      "/landmark/big-ben",
      "/pubs/venue-eltcmh",
      "/spoons-value",
    ]) {
      expect(paths.has(path), `${path} has no row in perf/route-budgets.json`).toBe(true);
    }
  });
});

// THE SITEMAP IS BUILT ONCE, NOT SERVED PER REQUEST.
//
// This module declares no route-segment config and reads nothing off a request,
// so Next prerenders /sitemap.xml and the CDN hands out that one artifact until
// the next deploy (`next build` marks it Static, and collect-build-traces then
// skips every outputFileTracingIncludes glob for such a route). Two things
// follow, and both are pinned here: an empty pack has to fail the BUILD, and no
// include may be declared for a route that can never receive one.
describe("sitemap() is generated at build, not per request", () => {
  it("rejects a failed Pint Index read instead of publishing a missing hub", async () => {
    vi.resetModules();
    const failure = new Error("Public Pint Index snapshot is unavailable");
    vi.doMock("@/lib/pintIndexSnapshot.server", async (importOriginal) => ({
      ...(await importOriginal<Record<string, unknown>>()),
      loadPublicPintIndexSnapshotOrThrow: async () => { throw failure; },
    }));
    try {
      const { default: failedSitemap } = await import("@/app/sitemap");
      await expect(failedSitemap()).rejects.toBe(failure);
    } finally {
      vi.doUnmock("@/lib/pintIndexSnapshot.server");
      vi.resetModules();
    }
  });

  it("declares no route-segment config that would make it dynamic", async () => {
    const route = (await import("@/app/sitemap")) as Record<string, unknown>;

    for (const key of ["dynamic", "revalidate", "fetchCache", "dynamicParams", "runtime"]) {
      expect(route[key]).toBeUndefined();
    }
  });

  it("refuses to publish a partial sitemap when a regional pack cannot be read", async () => {
    vi.resetModules();
    vi.doMock("@/lib/regionalPubPints.server", async (importOriginal) => ({
      ...(await importOriginal<Record<string, unknown>>()),
      loadRegionalPubPints: async () => null,
      readRegionalPubs: async () => null,
    }));
    try {
      const withoutRegions = (await import("@/app/sitemap")).default;
      await expect(withoutRegions()).rejects.toThrow(/regional pub data unavailable/);
    } finally {
      vi.doUnmock("@/lib/regionalPubPints.server");
      vi.resetModules();
    }
  });

  // The base contract, restored: loadHistoricPubs() swallows a read error to [],
  // and a generation that silently dropped all 346 /historic/{slug} URLs would
  // be BAKED IN and served to crawlers as those pages having been removed. It
  // must take the build down instead.
  it("refuses to build a sitemap that lost the whole historic family", async () => {
    vi.resetModules();
    vi.doMock("@/lib/historic", () => ({ loadHistoricPubs: async () => [] }));

    const withoutHistoric = (await import("@/app/sitemap")).default;
    await expect(withoutHistoric()).rejects.toThrow(/historic pub dataset is empty/);

    vi.doUnmock("@/lib/historic");
    vi.resetModules();
  });

  // A pin nobody applies is worse than no pin: it reads as a guarantee the
  // deployed function carries the pack, when the route has no function at all.
  // (The key itself may exist - runtimeDataPackIncludes derives one for every
  // reader of a declared pack, sitemap included, and Next drops it for this
  // route the same way. What may not happen is a HAND-WRITTEN pin standing in
  // for the historic pack's ops alarm.) Evaluating the real config the way Next
  // does also proves it still loads.
  it("pins no historic pack onto a route that can never receive one", () => {
    const root = join(__dirname, "..");
    const out = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        "const m = await import(process.argv[1]);" +
          "console.log(JSON.stringify(m.default('phase-production-build').outputFileTracingIncludes ?? null));",
        join(root, "next.config.mjs"),
      ],
      { cwd: root, encoding: "utf8" },
    );
    const includes = JSON.parse(out) as Record<string, string[]>;

    expect(includes["/sitemap.xml"] ?? []).not.toContain(
      "./public/data/historic_pubs.json",
    );
    // The pack still has an ops alarm, and it is the freshness audit over the
    // registry rather than anything in sitemap generation.
    const registered = (
      registry.datasets as Array<{ id: string; artifact: string | null; pack?: boolean }>
    ).find((d) => d.id === "historic_pubs");
    expect(registered?.pack).toBe(true);
    expect(registered?.artifact).toBe("public/data/historic_pubs.json");
  });
});
