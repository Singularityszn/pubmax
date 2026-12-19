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
import { calculateCrawlCost } from "@/lib/crawlCostCalculator";
import { curatedCrawls, curatedCrawlMapHref, discoveredCuratedCrawls } from "@/lib/curatedCrawls";
import { haversineKm } from "@/lib/haversine";
import { loadHistoricPubs } from "@/lib/historic";
import { namedRoutePathForCrawl } from "@/lib/namedRoutes";
import { stations } from "@/lib/stationPageStations";
import { stationSlug } from "@/lib/stationSearch";
import { getVenueDetail } from "@/lib/venueDetailIndex";
import { buildCrawlRoute, initialFilters, type Venue } from "@/lib/venues";
import { publicPubDetails, publishedBranches, searchDrinkPrices, searchMcpPubs } from "./data.server";
import { locate, londonMenus, nearby, nearbyFrom, resolvePubs, regionalStations } from "./places.server";
import { loadCityCrawlGroups } from "@/lib/cityCrawlDirectory.server";
import { byName, identity, offers, pricedOffers, pricesFor, site } from "./drinks.server";
import { NightArchitectError } from "./error";
import { drinkIndex, pintIndex } from "./indices.server";

const text = z.string().trim().min(1).max(120);
const location = { place: text.optional(), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional() };
const resultCount = z.int().min(1).max(10);
const limit = resultCount.default(5);
const filters = { ...location, maxPriceGbp: z.number().positive().optional(), limit };
const lookup = { name: text, area: text };
const map = site + "/map";

async function details(pub: Venue, full: boolean) {
  const prices = await pricesFor(pub);
  const basic = { ...identity(pub), prices, ...(!prices.length && { message: "No listed prices here yet." }) };
  if (!full) return basic;
  const [record, data, history] = await Promise.all([getVenueDetail(pub.id), publicPubDetails(pub.id, true), loadHistoricPubs()]);
  const historic = history.find(h => h.venueId === pub.id && !h.venueStatus);
  return { ...basic, openingHoursSundayZero: record?.openingHours ?? null, history: data?.history.map(f => ({fact:f.fact, url:basic.url})) ?? [],
    heritage: historic ? { listed: historic.listed, date: historic.dateLabel, url: site + "/historic/" + historic.slug } : null };
}

async function lookupPub(input: { name: string; area: string }, full: boolean) {
  const origin = await locate({ place: input.area });
  const candidates = (origin.borough || origin.city?.id === "london"
    ? await londonMenus(origin, true) : await nearbyFrom(origin)).map(p => p.pub);
  if (origin.city?.id === "london") {
    // The nearby pool also holds pubs with no coffee, tea or soft drink listing.
    candidates.unshift(...(await nearbyFrom(origin)).map(p => p.pub));
  }
  const local = [...new Map(byName(input.name, candidates).map(pub => [pub.id, pub])).values()];
  const matches = local.length ? local : await publishedBranches(input.name, input.area, origin, 10) ?? [];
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
  function add<S extends z.ZodRawShape>(name: string, description: string, shape: S,
    call: (input: z.output<z.ZodObject<S>>) => Promise<Record<string, unknown>>) {
    const inputSchema = z.strictObject(shape);
    const title = name.replaceAll("_", " ").replace(/^./, s => s.toUpperCase());
    server.registerTool<z.ZodRawShape, typeof inputSchema>(name, { title, description, inputSchema, annotations: { ...annotations, title }, _meta: { securitySchemes: [{ type: "noauth" }] } },
      args => safely(async () => result(await call(inputSchema.parse(args)))));
  }
  const near = "Location accepts a UK place, postcode, station or latitude and longitude. Distances are straight lines from the search centre.";
  const compare = "City pint searches use the recent map ranking where available. Results include the search area, serving and price date where known. A missing postcode can give an approximate district search. " + near;
  add("find_cheap_pints", "Ranks UK pubs by listed pint price, with optional drink and maximum price filters. " + compare, { ...filters, drink: text.optional() }, input =>
    offers({ ...input, serving: "pint" }));
  add("find_cheap_drinks", "Compares listed UK drink prices. For 'cheapest drink', omit drink or use 'drinks' to compare across the menu, including coffee, tea, soft drinks and alcohol. Accepts a named drink, hot drinks or non-alcoholic drinks. Beer defaults to pints. " + compare,
    { ...filters, drink: text.default("drinks"), serving: z.enum(["any","pint"]).optional(), limit: resultCount.default(10) }, input => offers(input));
  add("pub_prices", "Returns listed drinks for an exact UK pub name and area, or matching branches when the name is ambiguous.", lookup, input => lookupPub(input, false));
  add("pub_details", "Returns a UK pub’s address, menu, recorded opening hours and available history by name and area.", lookup, input => lookupPub(input, true));
  add("plan_crawl", "Builds a UK pub walk for an area, stop count and budget in pounds per person. The total covers one listed pint per stop.", {
    area: text, stops: z.int().min(2).max(8), budgetGbp: z.number().positive(),
  }, plan);
  add("crawl_cost", "Estimates group and individual costs in pence from stops, rounds per stop, people and a unit price. The London average is the default.", {
    stops: z.int(), rounds: z.int(), people: z.int().default(1), pricePence: z.int().optional(),
  }, async ({stops, rounds, people, pricePence}) => {
    const average = pricePence === undefined ? (await pintIndex()).averageGbp : null;
    const unit = pricePence ?? Math.round((average ?? 0) * 100);
    const bill = calculateCrawlCost({stops, people, drinksPerStop: rounds, pricePence: unit});
    if (!bill.ok) throw new NightArchitectError(bill.message);
    return { url: site + "/pub-crawl-cost", ...bill, pricePence: unit, basis: pricePence === undefined ? "London average" : "Supplied price" };
  });
  add("crawl_routes", "Lists UK pub crawls and route links matching an optional place or description.", {query: text.optional()}, async ({query}) => ({
    url: site + "/crawls", routes: [...discoveredCuratedCrawls(curatedCrawls)
      .filter(r => !query || (r.name + " " + r.blurb).toLowerCase().includes(query.toLowerCase()))
      .map(r => ({ name: r.name, url: site + (namedRoutePathForCrawl(r.id) ?? curatedCrawlMapHref(r)), stops: r.venueIds.length })),
      ...(await loadCityCrawlGroups()).flatMap(group => group.crawls
        .filter(c => !query || (group.cityName + " " + c.name).toLowerCase().includes(query.toLowerCase()))
        .map(c => ({name:c.name, stops:c.stops, url:site+c.href})))],
  }));
  add("pint_index", "Returns average listed pint prices for London and its boroughs, fare zone medians and calculation dates.", {}, pintIndex);
  add("drink_index", "Returns the selected index for pints, Guinness, regional UK pubs or Wetherspoon value per £10.", {
    index: z.enum(["pint","guinness","spoons","regional"]),
  }, ({index}) => drinkIndex(index));
  add("nearby_stations", "Returns nearby stations, distances and links for covered UK networks. " + near, {...location, limit}, async input => {
    const centre = await locate(input);
    const pages = stations.map(s => ({ ...s, url: site + "/stations/" + stationSlug(s.name) }));
    const regional = regionalStations.map(s => ({ ...s, zone: null, url: site + "/map/" + s.city }));
    const results = [...pages,...regional].map(s => ({ name: s.name, zone: s.zone, url: s.url,
      distanceMetres: Math.round(1000 * haversineKm([centre.lng, centre.lat],[s.lng,s.lat])) }));
    return { url: site + "/stations", stations: results.filter(s => s.distanceMetres <= 5000).sort((a,b) => a.distanceMetres-b.distanceMetres).slice(0,input.limit) };
  });
  add("search", "Finds UK pub pages by name, area or station and returns IDs, titles and canonical URLs.", {query: text}, async ({query}) => {
    const priced = await searchDrinkPrices(query, 10);
    const page = (pub: Venue, area?: string) => ({
      id: pub.id, title: [pub.name, pub.address || area].filter(Boolean).join(", "), url: identity(pub).url,
    });
    if (priced) return { results: priced.map(({ pub, area }) => page(pub, area)) };
    const { found, qualified } = await searchMcpPubs(query, 10);
    if (qualified && !found.length) return { results: [] };
    const hits = found.length ? await resolvePubs(found.map(p => p.id)) : (await nearby({place: query})).map(p => p.pub);
    return { results: hits.slice(0,10).map(pub => page(pub)) };
  });
  add("fetch", "Returns the text, title and canonical URL of a UK pub page for its public venue ID.", {id: text}, async ({id}) => {
    const [pub] = await resolvePubs([id]);
    if (!pub) throw new NightArchitectError("Unknown pub ID. Use search first.");
    return { id, title: pub.name, url: identity(pub).url, text: JSON.stringify(await details(pub,true)) };
  });
}
