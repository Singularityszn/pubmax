import { publicVibesDates } from "@/lib/publicVibesDates.server";
import { LEGAL_REVISION_DATES } from "@/lib/legalRevisionDates";
import type { MetadataRoute } from "next";

import { loadRegionalPubPints } from "@/lib/regionalPubPints.server";
import { getCity, listEnabledCities } from "@/lib/cities";
import { canonicalBorough, listBoroughs, slugifyBorough } from "@/lib/boroughs";
import { stationPintVenues, stations, stationSlug } from "@/lib/stationPages";
import { stationListedPints } from "@/lib/stationListedPints.server";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { newestReadDate, venueReadTime } from "@/lib/sitemapLastModified";
import { landmarks } from "@/lib/landmarks";
import { landmarkPubs } from "@/lib/landmarkPubs.server";
import { searchPubPages } from "@/lib/searchPubPages.server";
import { hasOwnHistory, loadHistoricPubs } from "@/lib/historic";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { loadPintIndexArchive, loadPublicPintIndexSnapshotOrThrow } from "@/lib/pintIndexSnapshot.server";
import { loadDrinkBrandLandings } from "@/lib/drinkBrandLanding.server";
import { drinkCategoryRoute } from "@/lib/drinkCategoryLanding";
import { loadDrinkCategoryBoroughLandings, loadDrinkCategoryLandings } from "@/lib/drinkCategoryLanding.server";
import { GUINNESS_ZERO_ROUTE } from "@/lib/guinnessZero";
import { loadGuinnessZeroLanding } from "@/lib/guinnessZero.server";
import { lineCrawlPath, lineCrawls, lineCrawlLoader } from "@/lib/lineCrawls.server";
import { buildNamedRoute, NAMED_ROUTES, namedRoutePath, type NamedRouteSlug } from "@/lib/namedRoutes";
import { areaCanonicalRoute, areaLandingRoute, listAreaLandings } from "@/lib/areaLanding";
import { newestSpoonsBeerRead } from "@/lib/spoonsBeerPrices.server";
import { readSpoonsValue } from "@/lib/spoonsValue.server";
import { pricePulseLastModified, publishedEditions } from "@/lib/pricePulse";
import { PRICE_PULSE_EDITION_FILES } from "@/lib/pricePulseEditions";
import { EXPLAINER_REVIEWED_ON } from "@/lib/pricePulseExplainer";
import { PUBLIC_UPDATES } from "@/lib/publicUpdates";
import priceHistory from "@/public/data/price_history/london.json";
import { drinkBrandPlaceRoute } from "@/lib/drinkBrandPlaceLanding";
import { loadDrinkBrandPlaceLandings } from "@/lib/drinkBrandPlaceLanding.server";
import { cityDrinkLandingRoute, cityLandingRoute } from "@/lib/cityPintLanding";
import { CITY_CRAWL_ROUTES, cityCrawlRoutePath } from "@/lib/cityCrawlRoutes";
import { loadCityCrawlRoute } from "@/lib/cityCrawlRoutes.server";
import { loadCityPages } from "@/lib/cityPintLanding.server";
import { loadTownPages } from "@/lib/ukTownPints.server";
import { loadLondonDrinkExamples } from "@/lib/londonDrinkExamples.server";
import { authoritativeBundleRows } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import {
  drinkBrandAreaLandingRoute,
  loadDrinkBrandAreaLandings,
} from "@/lib/drinkBrandAreaLanding.server";

// Wave S1.2 sitemap. Enumerates every token-free, crawlable surface so
// search + AI crawlers discover the whole graph (the map-first UI otherwise hides
// most of it from bots). Scope is provenance-first and honest:
//
//  Included:
//   - static hubs declared in staticRoutes below, with their admission gates
//   - /map/{city} for every enabled non-London city (London is /map)
//   - /borough/{slug} for every borough present in the price dataset
//   - /drink/{slug} and /area/{slug}/drink/{brand} for every governed drink
//     landing above its publication floor (the same loaders the routes render)
//   - /landmark/{id} for every curated landmark
//   - /historic/{slug} for every historic pub with a cited story (static, self-canonical SEO
//     pages, the heritage moat)
//   - /pubs/{id} for every venue (the canonical, token-free venue permalink,
//     the price moat; PRD S1.2 "all venue detail permalinks")
//
//  Excluded (by design):
//   - /feed, /stories, /discover and /drinks redirect to Social; redirecting
//     URLs must not be advertised.
//   - legacy venue addresses redirect and are not advertised.
//   - anything auth/token/UGC-scoped: /p/, /rounds/, /plan/,
//     /messages, /profile, /activity, /auth, /admin, /api/ (see app/robots.ts).
//   - draft-gated Crawl Stories (/crawls/[slug]) and map deep links. Named
//     routes have public canonical pages under /routes/[slug].
//
// lastModified: price pages carry the newest price read they print, so a
// crawler sees the day the prices last moved, not the build. Historic pages
// retain their artifact mtime. The citable Pint Index uses its validated snapshot's
// generatedAt; that value describes publication, never when a price was seen.
// Legal pages share editorial dates from lib/legalRevisionDates.ts. Omit an
// unknown revision date rather than substituting the build clock.

const SITE_URL = "https://pubmaxxing.com";

// The grouped venue set comes from the shared per-instance index (the read path
// every priced surface uses). The sitemap's own wrapper FAILS LOUD: a
// read/parse/grouping failure - or an unexpectedly empty dataset - throws,
// aborting sitemap generation. This is intentional (CodeRabbit S1 review): that
// dataset derives the ledger, borough, venue and drink families, so publishing
// a 200 without it would be a near-empty sitemap over the whole core graph.
//
// WHERE THAT THROW LANDS is the thing to hold on to: this module declares no
// `dynamic` and no `revalidate` and reads no request, so Next PRERENDERS
// /sitemap.xml at build and the CDN serves that one artifact. Every pack below
// is therefore read ONCE, at build, out of the repository's own public/data -
// there is no lambda, no per-request read, and nothing for
// outputFileTracingIncludes to pin (Next skips include globs for a statically
// prerendered route). So a bad pack fails `next build` loudly rather than
// serving a 500, and the ops alarm for a stale or empty pack is the freshness
// audit over the registry, never sitemap generation.

async function dataFileModified(name: string): Promise<Date | undefined> {
  try {
    const { promises: fs } = await import("fs");
    const path = await import("path");
    const stat = await fs.stat(path.join(process.cwd(), "public", "data", name));
    return stat.mtime;
  } catch {
    return undefined;
  }
}

/** The newest pint price read for the page, or the ranking's own read date without one. */
async function readSpoonsValueModified(): Promise<Date | undefined> {
  const [priceRead, { pack }] = await Promise.all([newestSpoonsBeerRead(), readSpoonsValue()]);
  const read = priceRead ?? pack?.provenance.retrievedAt;
  return read ? new Date(read) : undefined;
}

async function guinnessZeroEntries(): Promise<MetadataRoute.Sitemap> {
  const landing = await loadGuinnessZeroLanding();
  if (!landing) return [];
  return [{
    url: `${SITE_URL}${GUINNESS_ZERO_ROUTE}`,
    lastModified: newestReadDate([landing.newestOn]),
    changeFrequency: "weekly",
    priority: 0.75,
  }];
}

async function lineCrawlEntries(): Promise<MetadataRoute.Sitemap> {
  const loadLineCrawl = lineCrawlLoader();
  return Promise.all(lineCrawls.map(async (line) => ({
    url: `${SITE_URL}${lineCrawlPath(line.slug)}`,
    lastModified: newestReadDate((await loadLineCrawl(line)).map(({ observedAt }) => observedAt || undefined)),
    changeFrequency: "weekly" as const,
    priority: 0.6,
  })));
}

async function cityCrawlEntries(): Promise<MetadataRoute.Sitemap> {
  const routes = await Promise.all(CITY_CRAWL_ROUTES.map(async (entry) => ({ entry, ...(await loadCityCrawlRoute(entry)) })));
  return routes.filter(({ fallback }) => !fallback).map(({ entry, route }) => ({
    url: `${SITE_URL}${cityCrawlRoutePath(entry.slug)}`,
    lastModified: newestReadDate(route.stops.map(({ pint }) => pint?.readDay)),
    changeFrequency: "weekly" as const,
    priority: 0.6,
  }));
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // loadHistoricPubs() swallows read errors to [] (shared lib contract), and the
  // historic index is never empty in practice (346 cited pubs), so an empty read
  // here means the pack is missing or unreadable. Refuse the build: this file is
  // baked once and then served from the CDN until the next deploy, so a
  // generation that quietly dropped every /historic/{slug} URL would stand as
  // the published sitemap and read to a crawler as those pages being removed.
  // It is read before the slow packs, so the refusal costs one file read.
  const historicPubs = await loadHistoricPubs();
  if (historicPubs.length === 0) {
    throw new Error(
      "sitemap: historic pub dataset is empty, refusing to build a truncated sitemap",
    );
  }

  const [
    venues,
    londonIndex,
    historicModified,
    pintIndexSnapshot,
    pintIndexEditions,
    drinkBrandLandings,
    drinkBrandAreaLandings,
    boroughBeers,
    stationBeers,
    spoonsValueModified,
    regions,
    cityPages,
    londonDrinks,
    menus,
  ] = await Promise.all([
    loadPintPriceLandingVenuesOrThrow(),
    readCityVenueIndex(getCity("london")),
    dataFileModified("historic_pubs.json"),
    loadPublicPintIndexSnapshotOrThrow(),
    loadPintIndexArchive(),
    loadDrinkBrandLandings(),
    loadDrinkBrandAreaLandings(),
    loadDrinkBrandPlaceLandings("borough"),
    loadDrinkBrandPlaceLandings("station"),
    readSpoonsValueModified(),
    loadRegionalPubPints(),
    loadCityPages(),
    loadLondonDrinkExamples(),
    ukPriceBundleReader(),
  ]);
  const pintIndexPublished = new Date(pintIndexSnapshot.generatedAt);

  const entries: MetadataRoute.Sitemap = [];
  const readTimes = new Map(venues.map((venue) => [venue.id, venueReadTime(venue)]));
  const pricesModified = newestReadDate(readTimes.values());
  const boroughs = listBoroughs(venues);
  const londonGuideModified = newestReadDate([
    ...boroughs.map((borough) => borough.cheapestPint?.evidence.observedAt),
    ...londonDrinks.map((drink) => drink.observedAt),
  ]);
  const boroughReads = new Map<string, (number | null)[]>();
  for (const venue of venues) {
    const name = canonicalBorough(venue);
    if (!name) continue;
    const slug = slugifyBorough(name);
    boroughReads.set(slug, [...(boroughReads.get(slug) ?? []), readTimes.get(venue.id) ?? null]);
  }

  // Static hubs.
  const staticRoutes: {
    path: string;
    priority: number;
    changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
    lastModified?: Date;
  }[] = [
    { path: "/", priority: 1.0, changeFrequency: "daily" },
    { path: "/map", priority: 0.9, changeFrequency: "weekly", lastModified: pricesModified },
    { path: "/borough", priority: 0.8, changeFrequency: "weekly", lastModified: londonGuideModified },
    { path: "/stations", priority: 0.8, changeFrequency: "weekly", lastModified: pricesModified },
    { path: "/pint-index", priority: 0.8, changeFrequency: "monthly", lastModified: pintIndexPublished },
    { path: "/historic", priority: 0.8, changeFrequency: "weekly", lastModified: historicModified },
    { path: "/historic?listed=1", priority: 0.7, changeFrequency: "weekly", lastModified: historicModified },
    // Pub of the week turns each Monday through the same cited history list.
    { path: "/guides", priority: 0.6, changeFrequency: "weekly", lastModified: historicModified },
    // The pint price time machine. Its own history file dates it: the rows are
    // curated by hand, so the page changes when the file is re-curated.
    {
      path: "/time-machine",
      priority: 0.5,
      changeFrequency: "monthly",
      lastModified: new Date(`${priceHistory.generatedAt}T00:00:00.000Z`),
    },
    // The Wetherspoons prices and ranking. The newest pint price dates the page,
    // so it changes when a price refresh lands and not on our build clock.
    {
      path: "/spoons-value",
      priority: 0.6,
      changeFrequency: "weekly",
      lastModified: spoonsValueModified,
    },
    // Price Pulse changes when the owner approves an edition, so its own
    // approvals date it, and the explainer's review day before the first.
    {
      path: "/price-pulse",
      priority: 0.6,
      changeFrequency: "weekly",
      lastModified: pricePulseLastModified(
        publishedEditions(PRICE_PULSE_EDITION_FILES),
        EXPLAINER_REVIEWED_ON,
      ),
    },
    { path: "/pubs", priority: 0.7, changeFrequency: "weekly", lastModified: pricesModified },
    { path: "/social?tab=discover", priority: 0.7, changeFrequency: "daily" },
    { path: "/pal", priority: 0.5, changeFrequency: "monthly" },
    {
      path: "/how-we-estimate",
      priority: 0.4,
      changeFrequency: "yearly",
    },
    // The two pages other sites are asked to link to (docs/growth/
    // BACKLINK_PLAYBOOK.md): the quotable findings and the free calculator.
    { path: "/pub-crawl-cost", priority: 0.5, changeFrequency: "yearly" },
    { path: "/crawls", priority: 0.6, changeFrequency: "weekly" },
    // The city picker. /choose-city held this row until the picker was made
    // one page: it now 308s to /places (proxy.ts), and the canonical moved in
    // the same commit, so the list keeps its place in the index.
    { path: "/places", priority: 0.5, changeFrequency: "monthly" },
    { path: "/about", priority: 0.5, changeFrequency: "monthly" },
    { path: "/founders", priority: 0.4, changeFrequency: "weekly" },
    // Static, token-free content pages a reader (or a crawler checking the site
    // is legitimate) must be able to find: they are linked from the footer and
    // carry no UGC, so they belong in the sitemap like /about.
    { path: "/privacy", priority: 0.3, changeFrequency: "yearly", lastModified: new Date(`${LEGAL_REVISION_DATES.privacy}T00:00:00Z`) },
    { path: "/terms", priority: 0.3, changeFrequency: "yearly", lastModified: new Date(`${LEGAL_REVISION_DATES.terms}T00:00:00Z`) },
    { path: "/credits", priority: 0.3, changeFrequency: "monthly" },
    { path: "/feedback", priority: 0.3, changeFrequency: "yearly" },
    {
      path: "/updates",
      priority: 0.4,
      changeFrequency: "weekly",
      lastModified: new Date(Math.max(
        ...PUBLIC_UPDATES.map((update) => Date.parse(`${update.date}T00:00:00Z`)),
      )),
    },
    // The public account-deletion page. Play Console holds this URL in its Data
    // safety form and expects to be able to open it, so it is listed like the
    // other token-free content pages rather than living only behind a link.
    { path: "/account/delete", priority: 0.3, changeFrequency: "yearly", lastModified: new Date(`${LEGAL_REVISION_DATES.accountDelete}T00:00:00Z`) },
  ];
  for (const r of staticRoutes) {
    entries.push({
      // The home page's canonical has no trailing slash, so its sitemap row has none.
      url: r.path === "/" ? SITE_URL : `${SITE_URL}${r.path}`,
      lastModified: r.lastModified,
      changeFrequency: r.changeFrequency,
      priority: r.priority,
    });
  }

  // City maps: /map is London; every other enabled city is /map/{id}.
  if (!regions) throw new Error("sitemap: regional pub data unavailable, refusing to publish a partial sitemap");
  const cityReads = new Map(regions.map(({ city, pubs }) => [city, newestReadDate(pubs.map(({ observedOn }) => observedOn))]));
  for (const city of listEnabledCities()) {
    if (city.id === "london") continue; // already covered by /map
    entries.push({
      url: `${SITE_URL}/map/${city.id}`,
      lastModified: cityReads.get(city.id),
      changeFrequency: "weekly",
      priority: 0.7,
    });
  }

  // Borough pages — one per borough present in the dataset.
  for (const borough of boroughs) {
    entries.push({
      url: `${SITE_URL}/borough/${borough.slug}`,
      lastModified: newestReadDate(boroughReads.get(borough.slug) ?? []),
      changeFrequency: "weekly",
      priority: 0.7,
    });
  }

  // Merge the map prices once. Each station still uses the guide's national fallback.
  const stationVenues = stationPintVenues(venues, londonIndex);
  for (const station of stations) {
    const pubs = await stationListedPints(station, stationVenues, null);
    const lastModified = newestReadDate(pubs.map(({ evidence }) => evidence?.observedAt));
    entries.push({ url: `${SITE_URL}/stations/${stationSlug(station.name)}`, lastModified, changeFrequency: "weekly", priority: 0.7 });
  }

  // Governed drink brand pages. Eligibility and route order come from the same
  // loader the route and generateStaticParams use, so the three cannot disagree
  // about which pages exist.
  for (const landing of drinkBrandLandings) {
    entries.push({
      url: `${SITE_URL}/drink/${encodeURIComponent(landing.slug)}`,
      lastModified: newestReadDate(landing.rows.map(({ observedAt }) => observedAt)),
      changeFrequency: "weekly",
      priority: 0.75,
    });
  }

  // Pages for a drink that is not a pint, London then each borough, from the same loaders as the routes.
  for (const landing of [...await loadDrinkCategoryLandings(), ...await loadDrinkCategoryBoroughLandings()]) {
    entries.push({
      url: `${SITE_URL}${drinkCategoryRoute(landing)}`,
      lastModified: newestReadDate(landing.rows.map(({ observedAt }) => observedAt)),
      changeFrequency: "weekly",
      priority: landing.place ? 0.6 : 0.75,
    });
  }

  entries.push(...await guinnessZeroEntries());

  // Area root pages: every London Night Area with the area floor of priced
  // pubs (lib/areaLanding.ts, captain 30 Oct 2026). Same dataset read as the
  // rows above, so the route and this list cannot disagree.
  for (const landing of listAreaLandings(venues)) {
    // An area that points its ranking at a borough page is not advertised itself.
    if (areaCanonicalRoute(landing) !== areaLandingRoute(landing.areaSlug)) continue;
    entries.push({
      url: `${SITE_URL}${areaLandingRoute(landing.areaSlug)}`,
      lastModified: newestReadDate(landing.rows.map(({ observedAt }) => observedAt)),
      changeFrequency: "weekly",
      priority: 0.7,
    });
  }

  // Governed brand-by-area pages. Same rule, same loader.
  for (const landing of drinkBrandAreaLandings) {
    entries.push({
      url: `${SITE_URL}${drinkBrandAreaLandingRoute(landing)}`,
      lastModified: newestReadDate(landing.rows.map(({ observedAt }) => observedAt)),
      changeFrequency: "weekly",
      priority: 0.75,
    });
  }

  // One beer in one borough, or near one station, above the place floor. The
  // same builder the routes prerender from, so the lists cannot disagree.
  for (const landing of [...boroughBeers, ...stationBeers]) {
    entries.push({
      url: `${SITE_URL}${drinkBrandPlaceRoute(landing)}`,
      lastModified: newestReadDate(landing.rows.map(({ observedAt }) => observedAt)),
      changeFrequency: "weekly",
      priority: 0.6,
    });
  }

  // UK city pages and their beer pages, then the UK and Irish towns, from the
  // loaders the routes prerender from, each dated by its newest listed price.
  const townPages = [...(await loadTownPages()).values()].map(({ town, drinks }) => ({ city: town, drinks }));
  for (const { city, drinks } of [...cityPages.values(), ...townPages]) {
    const pages = [
      { path: cityLandingRoute(city.citySlug), newestAt: city.newestAt, priority: 0.7 },
      ...drinks.map((drink) => ({ path: cityDrinkLandingRoute(drink), newestAt: drink.newestAt, priority: 0.6 })),
    ];
    for (const page of pages) {
      entries.push({
        url: `${SITE_URL}${page.path}`,
        lastModified: page.newestAt ? new Date(page.newestAt) : undefined,
        changeFrequency: "weekly",
        priority: page.priority,
      });
    }
  }

  // Dated Pint Index editions. Frozen by contract, so they never change again
  // once published: "yearly" is the honest change frequency, not a hedge.
  for (const edition of pintIndexEditions) {
    entries.push({
      url: `${SITE_URL}/pint-index/${edition.archive.month}`,
      lastModified: new Date(edition.archive.publishedAt),
      changeFrequency: "yearly",
      priority: 0.6,
    });
  }

  function routeModified(slug: NamedRouteSlug) {
    if (!londonIndex?.size) return undefined;
    const route = buildNamedRoute(slug, venues, londonIndex);
    return newestReadDate(route?.stops.map((stop) => stop.pint?.readDay) ?? []);
  }

  for (const { slug } of NAMED_ROUTES) {
    entries.push({
      url: `${SITE_URL}${namedRoutePath(slug)}`,
      lastModified: routeModified(slug),
      changeFrequency: "weekly",
      priority: 0.6,
    });
  }

  entries.push(...await cityCrawlEntries());
  entries.push(...await lineCrawlEntries());

  // Landmark story chapters.
  for (const landmark of landmarks) {
    entries.push({
      url: `${SITE_URL}/landmark/${landmark.id}`,
      lastModified: (await landmarkPubs(landmark, stationVenues)).newestRead,
      changeFrequency: "monthly",
      priority: 0.5,
    });
  }

  // Historic pub detail pages (the cited-heritage moat). A page that only
  // labels the place is noindex, so it is not advertised.
  for (const pub of historicPubs.filter(hasOwnHistory)) {
    entries.push({
      url: `${SITE_URL}/historic/${pub.slug}`,
      lastModified: historicModified,
      changeFrequency: "monthly",
      priority: 0.6,
    });
  }

  // Pub pages also show individual menu prices. An estimate never dates a listing.
  function pubModified(id: string, pintRead: number | string | undefined | null) {
    const rows = authoritativeBundleRows(menus.rowsFor(id));
    return newestReadDate([pintRead, ...rows.map((row) => row.observedAt)]);
  }

  for (const venue of venues) {
    entries.push({
      url: `${SITE_URL}/pubs/${encodeURIComponent(venue.id)}`,
      lastModified: pubModified(venue.id, readTimes.get(venue.id)),
      changeFrequency: "weekly",
      priority: 0.5,
    });
  }

  for (const { id, lastModified } of (await searchPubPages()).values()) {
    entries.push({
      url: `${SITE_URL}/pubs/${encodeURIComponent(id)}`,
      lastModified: lastModified ? new Date(lastModified) : undefined,
      changeFrequency: "weekly",
      priority: 0.5,
    });
  }

  for (const { pubs } of regions) {
    for (const { id, observedOn } of pubs) {
      entries.push({
        url: `${SITE_URL}/pubs/${encodeURIComponent(id)}`,
        lastModified: pubModified(id, `${observedOn}T00:00:00Z`),
        changeFrequency: "weekly",
        priority: 0.5,
      });
    }
  }

  // The request-time page rechecks approval and start time after this build snapshot.
  for (const { url } of await publicVibesDates()) entries.push({ url });
  return entries;
}
