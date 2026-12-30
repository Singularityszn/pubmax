import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { buildCrawlMapHref, encodeCrawl } from "@/lib/crawlUrl";
import { CHEAPEST_PINT_WINDOW_MONTHS } from "@/lib/cheapestPintFreshness";
import { enabledCityContainingPoint } from "@/lib/cities";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import { venueShareMapUrl } from "@/lib/venueMapUrl";
import { calculateCrawlCost, CRAWL_LIMITS } from "@/lib/crawlCostCalculator";
import { curatedCrawls, curatedCrawlMapHref, discoveredCuratedCrawls } from "@/lib/curatedCrawls";
import { haversineKm } from "@/lib/haversine";
import { loadHistoricPubs } from "@/lib/historic";
import { namedRoutePathForCrawl } from "@/lib/namedRoutes";
import { stations } from "@/lib/stationPageStations";
import { stationSlug } from "@/lib/stationSearch";
import { getVenueDetail } from "@/lib/venueDetailIndex";
import { buildCrawlRoute, initialFilters, type Venue } from "@/lib/venues";
import { namedBranches, publicPubDetails, searchDrinkPrices, searchMcpPubs } from "./data.server";
import { locate, nearby, resolvePubs, regionalStations } from "./places.server";
import { loadCityCrawlGroups } from "@/lib/cityCrawlDirectory.server";
import { identity, offers, pricedOffers, site } from "./drinks.server";
import { NightArchitectError } from "./error";
import { asksForLondonIndex, drinkIndex, londonPintPage, londonPintReport, pintIndex } from "./indices.server";
import { asksForPintGuides, pintGuides } from "./pintGuides.server";
import { listingPage, menuUnavailable, publicPrice, selectedPub, type Listing } from "./listing.server";
import { menuExamples } from "./priceExamples";
import { needsNearbyArea } from "./placeQuery";

const text = z.string().trim().min(1).max(120);
const area = text.describe("UK town, area, station or public landmark.");
const location = {
  place: text.optional().describe("UK town, area, station or public landmark. Omit when using a search centre."),
  lat: z.number().min(-90).max(90).optional().describe("Optional search centre latitude in degrees. Supply with lng instead of place."),
  lng: z.number().min(-180).max(180).optional().describe("Optional search centre longitude in degrees. Supply with lat instead of place."),
};
const resultCount = z.int().min(1).max(10);
const limit = resultCount.default(5).describe("Maximum number of results.");
const filters = {
  ...location,
  maxPriceGbp: z.number().positive().optional().describe("Maximum price per listed serving in pounds, inclusive."),
  limit,
};
const lookup = { name: text.describe("Pub name as listed."), area };
const boundedInt = ({ min, max }: { min: number; max: number }) => z.int().min(min).max(max);
const map = site + "/map";
export const areaPicker = { id: "nearby-pub-prices", title: "Nearby UK pub prices by town or area", url: site + "/near" };

function pubTitle(pub: Venue, selection?: Pick<Listing, "drink" | "measure"> | null) {
  return [pub.name, pub.address || pub.primaryBorough, selection?.drink, selection?.measure].filter(Boolean).join(", ");
}

async function details(pub: Venue, full: boolean, selection?: string) {
  const branch = await publicPubDetails(pub.id, full, "listed-menu");
  if (!branch) throw new NightArchitectError("That pub record is unavailable. Search for another pub.");
  const data = await selectedPub(branch, selection);
  const prices = menuExamples(data.prices).map(publicPrice);
  const message = prices[0]?.evidence === "city-map" ? "The selected pint comes from the city map ranking."
    : menuUnavailable(data) ? "Menu prices are temporarily unavailable."
    : selection ? "The selected menu listing."
    : prices.length ? "Price examples. Open the pub page or search by drink and branch."
    : "No listed menu prices available.";
  const basic = { ...identity(pub), prices, message, priceReads: data.priceReads };
  if (!full) return basic;
  const [record, history] = await Promise.all([getVenueDetail(pub.id), loadHistoricPubs()]);
  const historic = history.find(h => h.venueId === pub.id && !h.venueStatus);
  return { ...basic, openingHoursSundayZero: record?.openingHours ?? null, history: data.history.map(f => ({fact:f.fact, url:basic.url})),
    heritage: historic ? { listed: historic.listed, date: historic.dateLabel, url: site + "/historic/" + historic.slug } : null };
}

async function lookupPub(input: { name: string; area: string }, full: boolean) {
  const origin = await locate({ place: input.area });
  const matches = await namedBranches(input.name, input.area, origin) ?? [];
  if (matches.length > 1) return { url: map, chooseByAddress: matches.map(identity) };
  if (!matches.length) return { url: map, pubs: [], message: "No matching pub in this area." };
  return { url: identity(matches[0]!).url, pubs: await Promise.all(matches.map(p => details(p, full))) };
}

function openCrawl(route: Venue[]) {
  const builtIds = route.map(p => p.id);
  if (!builtIds.some(isNationalBaseVenueId)) return buildCrawlMapHref(builtIds);
  const first = route[0]!;
  const city = enabledCityContainingPoint(first.latitude, first.longitude);
  const search = encodeCrawl({ mode: "build", filters: initialFilters, builtIds, selectedVenueId: "" });
  if (city) return cityAwareMapPath(city.id, search);
  const url = new URL(venueShareMapUrl(first.id, formatSelectionHint(first.latitude, first.longitude)), site);
  new URLSearchParams(search).forEach((value, key) => url.searchParams.set(key,value));
  return url.pathname + url.search;
}

async function plan({area, stops, budgetGbp}: {area: string; stops: number; budgetGbp: number}) {
  const places = await nearby({place: area});
  const pubs = places.map(p => p.pub);
  const prices = await pricedOffers(places);
  if (!prices.length) throw new NightArchitectError("No recent listed pint prices here.");
  const budget = Math.round(budgetGbp * 100);
  // Try the cheapest set first, then a local cluster when those pubs are too far apart.
  for (const count of new Set([stops, prices.length])) {
    const selected = prices.slice(0, count);
    const candidates = pubs.filter(pub => selected.some(price => price.id === pub.id));
    const route = buildCrawlRoute(candidates, { ...initialFilters, crawlStyle: "balanced", stopCount: stops });
    const href = openCrawl(route);
    if (!href || route.length !== stops) continue;
    const ordered = route.map(pub => selected.find(p => p.id === pub.id)!);
    const totalPence = ordered.reduce((sum,p) => sum + Math.round(p.priceGbp * 100), 0);
    if (totalPence <= budget) return {
      url: site + href, stops: ordered, totalPence, basis: "One listed pint per stop per person",
      windowMonths: CHEAPEST_PINT_WINDOW_MONTHS,
    };
  }
  throw new NightArchitectError("No complete route found. Try fewer stops, another area or a higher budget.");
}

type Result = { structuredContent: Record<string, unknown>; content: { type: "text"; text: string }[] };
export function registerPubTools(server: McpServer, annotations: ToolAnnotations,
  safely: (fn: () => Promise<Result>) => Promise<Result | (Result & { isError: boolean })>,
  result: (data: Record<string, unknown>) => Result) {
  function add<S extends z.ZodRawShape>(name: string, title: string, description: string, shape: S,
    call: (input: z.output<z.ZodObject<S>>) => Promise<Record<string, unknown>>) {
    const inputSchema = z.strictObject(shape);
    server.registerTool<z.ZodRawShape, typeof inputSchema>(name, { title, description, inputSchema, annotations: { ...annotations, title }, _meta: { securitySchemes: [{ type: "noauth" }] } },
      args => safely(async () => result(await call(inputSchema.parse(args)))));
  }
  const near = "Use a UK place or a supplied coarse search centre. Distances are straight lines.";
  const compare = "Results show the area, serving and price date where known. Use listingId to reopen a specific price. " + near;
  add("find_cheap_pints", "Compare UK pint prices",
    "Ranks pubs by listed pint price. City searches for beer pints use the recent map ranking where available. " + compare, {
      ...filters, drink: text.optional().describe("Optional drink name or category. Defaults to beer pints."),
    }, input => offers({ ...input, serving: "pint" }));
  add("find_cheap_drinks", "Compare UK drink prices",
    "Compares listed prices for a named drink or the lowest price in each drink group, including coffee, tea, soft drinks and alcohol. Serving sizes can differ. " + compare, {
      ...filters,
      drink: text.default("drinks").describe("Name, category, hot drinks or non-alcoholic drinks. Omit for the cheapest drink across all groups."),
      serving: z.enum(["any","pint"]).optional().describe("Filter to pints or allow any serving. Beer defaults to pints."),
      limit: resultCount.default(10).describe("Maximum number of results."),
    }, input => offers(input));
  add("pub_prices", "Check pub prices by name",
    "Looks up a UK pub by exact name and area. Returns a pub page link and up to three examples with prices in pounds, measures and dates where available, or branch choices for ambiguous names.", lookup, input => lookupPub(input, false));
  add("pub_details", "Pub details", "Returns a UK pub’s address, price examples, page link, recorded opening hours and available history by name and area.", lookup, input => lookupPub(input, true));
  add("plan_crawl", "Preview a pub walk by budget",
    "Finds a UK pub walk within a per-person budget using one listed pint per stop. Returns the stops, total in pence and map link. Excludes food and travel. Nothing is saved or booked.", {
      area, stops: z.int().min(2).max(8).describe("Number of pubs on the walk."),
      budgetGbp: z.number().positive().describe("Maximum total per person in pounds."),
    }, plan);
  add("crawl_cost", "Estimate group drink costs",
    "Calculates per-person and group costs in pence for the supplied quantities. Uses the London average pint price when no unit price is supplied. No payment is taken.", {
      stops: boundedInt(CRAWL_LIMITS.stops).describe("Number of stops."),
      rounds: boundedInt(CRAWL_LIMITS.drinksPerStop).describe("Number of drinks per person at each stop."),
      people: boundedInt(CRAWL_LIMITS.people).default(1).describe("Number of people in the group."),
      pricePence: boundedInt(CRAWL_LIMITS.pricePence).optional().describe("Price of one drink in pence, including for coffee or soft drinks."),
    }, async ({stops, rounds, people, pricePence}) => {
    const average = pricePence === undefined ? (await pintIndex()).averageGbp : null;
    const unit = pricePence ?? Math.round((average ?? 0) * 100);
    const bill = calculateCrawlCost({stops, people, drinksPerStop: rounds, pricePence: unit});
    if (!bill.ok) throw new NightArchitectError(bill.message);
    return { url: site + "/pub-crawl-cost", ...bill, pricePence: unit, basis: pricePence === undefined ? "London average" : "Supplied price" };
  });
  add("crawl_routes", "Browse published pub walks",
    "Lists existing UK pub walks with their names, stop counts and public route links. Does not create an itinerary.", {
      query: text.optional().describe("Optional text to match in a route name, description or city."),
    }, async ({query}) => ({
    url: site + "/crawls", routes: [...discoveredCuratedCrawls(curatedCrawls)
      .filter(r => !query || (r.name + " " + r.blurb).toLowerCase().includes(query.toLowerCase()))
      .map(r => ({ name: r.name, url: site + (namedRoutePathForCrawl(r.id) ?? curatedCrawlMapHref(r)), stops: r.venueIds.length })),
      ...(await loadCityCrawlGroups()).flatMap(group => group.crawls
        .filter(c => !query || (group.cityName + " " + c.name).toLowerCase().includes(query.toLowerCase()))
        .map(c => ({name:c.name, stops:c.stops, url:site+c.href})))],
  }));
  add("pint_index", "Read the London Pint Index",
    "Returns London and borough average pint prices in pounds, sample counts, fare zone medians and dates. The published league shows the highest borough average and the highest recorded pint price separately.", {}, pintIndex);
  add("drink_index", "Read UK drink price reports",
    "Returns a selected report on London pints, Guinness prices, regional averages or historical Wetherspoon basket totals. Basket totals do not give individual drink prices.", {
      index: z.enum(["pint","guinness","spoons","regional"]).describe("pint for London, guinness for brand prices, spoons for historical basket totals, regional for 30-day city averages."),
    }, ({index}) => drinkIndex(index));
  add("nearby_stations", "Nearby stations", "Returns nearby stations, distances and links for covered UK networks. " + near, {...location, limit}, async input => {
    const centre = await locate(input);
    const pages = stations.map(s => ({ ...s, url: site + "/stations/" + stationSlug(s.name) }));
    const regional = regionalStations.map(s => ({ ...s, zone: null, url: site + "/map/" + s.city }));
    const results = [...pages,...regional].map(s => ({ name: s.name, zone: s.zone, url: s.url,
      distanceMetres: Math.round(1000 * haversineKm([centre.lng, centre.lat],[s.lng,s.lat])) }));
    return { url: site + "/stations", stations: results.filter(s => s.distanceMetres <= 5000).sort((a,b) => a.distanceMetres-b.distanceMetres).slice(0,input.limit) };
  });
  add("search", "Search", "Finds UK pub pages, city pint guides and the London Pint Index. A nearby search without a place returns an area picker. Returns IDs for fetch, titles and canonical URLs. Each ranked price has its own listing ID.", {query: text}, async ({query}) => {
    if (needsNearbyArea(query)) return { results: [areaPicker] };
    if (asksForPintGuides(query)) return { results: (await pintGuides()).map(guide => guide.page) };
    if (asksForLondonIndex(query)) return { results: await londonPintReport() ? [londonPintPage] : [] };
    const priced = await searchDrinkPrices(query, 10);
    const page = (pub: Venue, selection?: Listing & { listingId?: string }) => ({
      id: selection?.listingId ?? pub.id, title: pubTitle(pub, selection), url: identity(pub).url,
    });
    if (priced) return { results: priced.map(({ pub, price }) => page(pub, price)) };
    const { found, qualified, venues } = await searchMcpPubs(query, 10);
    if (qualified && !found.length) return { results: [] };
    const hits = found.length ? await resolvePubs(found.map(p => p.id)) : (await nearby({place: query})).map(p => p.pub);
    return { results: hits.flatMap(pub => {
      const branch = venues?.find(v => v.id === pub.id);
      if (branch?.prices.length) return branch.prices.map(price => page(pub, price));
      const result = page(pub);
      if (branch && menuUnavailable(branch)) result.title += " (menu prices temporarily unavailable)";
      return [result];
    }).slice(0, 10) };
  });
  add("fetch", "Fetch", "Returns the text, title and canonical URL of a pub page, area picker, city pint guide or London Pint Index for an ID from search.", {id: text}, async ({id}) => {
    if (id === areaPicker.id) {
      return { ...areaPicker, text: "Choose a UK town or area to compare nearby pub prices. No area has been selected yet." };
    }
    if (id.startsWith("pint-guide:")) {
      const guide = (await pintGuides()).find(item => item.page.id === id);
      if (!guide) throw new NightArchitectError("Unknown city guide. Use search first.");
      return { ...guide.page, text: JSON.stringify({ scope: guide.scope, pints: guide.pints }) };
    }
    if (id === londonPintPage.id) {
      const report = await londonPintReport();
      if (!report) throw new NightArchitectError("The London Pint Index has no published prices.");
      return { ...londonPintPage, text: JSON.stringify(report) };
    }
    const selection = listingPage.exec(id);
    if (!selection && id.includes(":")) throw new NightArchitectError("Unknown page ID. Use search first.");
    const [pub] = await resolvePubs([selection?.[1] ?? id]);
    if (!pub) throw new NightArchitectError("Unknown pub ID. Use search first.");
    const doc = await details(pub, true, selection ? id : undefined);
    return { id, title: pubTitle(pub, selection ? doc.prices[0] : null), url: doc.url, text: JSON.stringify(doc) };
  });
}
