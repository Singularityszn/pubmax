import "server-only";
import glasgow from "@/public/data/cities/glasgow/subway_stations.json";
import liverpool from "@/public/data/cities/liverpool/merseyrail_stations.json";
import manchester from "@/public/data/cities/manchester/metrolink_stations.json";
import stationData from "@/data/tfl_station_zones.json";
import { canonicalBorough } from "@/lib/boroughs";
import { enabledCityContainingPoint, listEnabledCities, type CityConfig } from "@/lib/cities";
import { comparisonPubs, isComparisonPub, nearbyComparisonPubs, loadComparisonAddresses } from "@/lib/comparisonPubs.server";
import { haversineKm } from "@/lib/haversine";
import { landmarks } from "@/lib/landmarks";
import { nightAreaForMapQuery, nightAreaOverBorough } from "@/lib/nightAreas";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { slimVenueToPin } from "@/lib/slimPins";
import { stationLabels, stationQuery } from "@/lib/stationSearch";
import { getUkNationalPubCatalog } from "@/lib/ukNationalPubSearch.server";
import { ukPlacesNamed } from "@/lib/ukPlaceIndex.server";
import { lookupCanonicalVenue } from "@/lib/venueIndex";
import { fullPostcodeOutward } from "@/lib/venuePermalinkSlug";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { menuBorough, nationalLondonMenuPubs } from "@/lib/londonMenuPubs.server";
import { NightArchitectError } from "./error";

export const regionalStations = Object.entries({ glasgow, liverpool, manchester })
  .flatMap(([city, data]) => data.stations.map(s => ({ ...s, city, name: s.name.replace(/ \(underground\)$/i, "") })));

export type Location = { place?: string; lat?: number; lng?: number };
type Origin = { lat: number; lng: number; radiusKm: number; borough?: string; city?: CityConfig };
export async function london() {
  const venues = await loadPintPriceLandingVenuesOrThrow();
  return venues.filter(pub => isPublicRankablePub(pub) && !isVerifiedClosedVenue(pub.id));
}

const requestWords = /\b(?:where|what|which|can|could|i|we|get|find|show|me|is|are|the|a|an|some|best|good|top|cheap|cheapest|cheaper|budget|pubs?|bars?|pints?|beers?|drinks?|lagers?|coffees?|teas?|prices?|crawl|for|under|below|around|near|nearby|in|at|by|of|to|on|tonight|today)\b/gi;

function placeInRequest(place: string) {
  const phrases = /\b(?:(?:hot|soft|any|all|non[ -]alcoholic|alcohol[ -]free|zero[ -]proof) drinks?|tea (?:and|or) coffee|coffee (?:and|or) tea)\b/gi;
  return place.replace(/[£$]\s*\d+(?:\.\d+)?/g, " ").replace(/[?!.]/g, " ").replace(phrases, " ").replace(requestWords, " ").replace(/\s+/g, " ").trim();
}

export async function locate(input: Location, inferPlace = true): Promise<Origin> {
  if (!inferPlace || input.lat !== undefined || input.lng !== undefined) return locateExact(input);
  try {
    return await locateExact(input);
  } catch (error) {
    const place = input.place && placeInRequest(input.place);
    if (!(error instanceof NightArchitectError) || !place || place === input.place) throw error;
    return locateExact({ place });
  }
}

export async function locatePriceSearch(input: Location): Promise<Origin & { postcodeDistrict?: string }> {
  try {
    return await locate(input);
  } catch (error) {
    if (!(error instanceof NightArchitectError) || !input.place || input.lat !== undefined || input.lng !== undefined) throw error;
    const district = fullPostcodeOutward(input.place);
    if (!district || input.place.replace(/\s/g, "").length !== district.length + 3) throw error;
    return { ...await locateExact({ place: district }), postcodeDistrict: district.toUpperCase() };
  }
}

async function locateExact({ place: raw, lat, lng }: Location): Promise<Origin> {
  if (!raw && lat !== undefined && lng !== undefined) return { lat, lng, radiusKm: 1 };
  if (!raw || lat !== undefined || lng !== undefined) throw new NightArchitectError("Give a single UK town, area or station.");
  const place = raw.replace(/,\s*(?:UK|United Kingdom)$/i, "").replace(/^Greater London$/i, "London");
  const inLondon = /^([^,]+),\s*(?:Greater )?London$/i.exec(place);
  if (inLondon) {
    const local = await locateExact({ place: inLondon[1]!.trim() });
    if (enabledCityContainingPoint(local.lat, local.lng)?.id === "london") return local;
    throw new NightArchitectError("We could not identify that place in London. Try a London area or station.");
  }
  const borough = canonicalBorough({ primaryBorough: place.replace(/ borough$/i, "").replace(/&/g, "and") });
  if (borough && !nightAreaOverBorough("london", place)) {
    const members = (await london()).filter(pub => canonicalBorough(pub) === borough);
    if (members.length) return {
      borough, radiusKm: 0, lat: members.reduce((n,p) => n + p.latitude, 0) / members.length,
      lng: members.reduce((n,p) => n + p.longitude, 0) / members.length,
    };
  }
  const { needle } = stationQuery(place);
  const city = listEnabledCities().find(c => c.displayName.toLowerCase() === place.toLowerCase());
  if (city) return { city, lat: city.mapView.center[1], lng: city.mapView.center[0], radiusKm: 2 };
  const regional = regionalStations.filter(s =>
    [s.name, s.city + " " + s.name, s.name + " " + s.city].some(label => stationQuery(label).needle === needle));
  if (regional.length === 1 && (needle.includes(regional[0]!.city) || /station$/i.test(place))) {
    return { lat: regional[0]!.lat, lng: regional[0]!.lng, radiusKm: 1 };
  }
  const station = stationData.stations.find(s => stationLabels(s.name).includes(needle));
  if (station) return { lat: station.lat, lng: station.lng, radiusKm: 1 };
  for (const c of listEnabledCities()) {
    const area = nightAreaForMapQuery(c.id, place.replaceAll("’", "'"));
    if (area) return { ...area.centre, radiusKm: Math.min(2,area.radiusKm) };
  }
  const landmark = landmarks.find(l => l.name.toLowerCase() === place.toLowerCase());
  if (landmark) return { lat: landmark.coordinates[1], lng: landmark.coordinates[0], radiusKm: 1 };
  if (regional.length === 1) return { lat: regional[0]!.lat, lng: regional[0]!.lng, radiusKm: 1 };
  const [town, context] = place.split(/,\s*/);
  const matches = ukPlacesNamed(town!).filter(m => !context || m.context.toLowerCase() === context.toLowerCase());
  if (matches.length === 1) return { lat: matches[0]!.lat, lng: matches[0]!.lng, radiusKm: 2 };
  // Exact names such as City of London and Tower of London take priority.
  // Reuse the comma form so the same London boundary check still applies.
  const qualified = /^([^,]+?)\s+(?:Greater\s+)?London(?:\s+(?:UK|United Kingdom))?$/i.exec(place);
  if (qualified) return locateExact({ place: `${qualified[1]}, London` });
  if (/^[a-z]{1,2}\d[\da-z]?\s*(?:\d[a-z]{2})?$/i.test(place)) {
    const postcode = place.toLowerCase().replaceAll(" ", "");
    const catalog = getUkNationalPubCatalog();
    const local = (await london()).map(p => ({lat:p.latitude, lng:p.longitude, address:p.address}));
    const entries = [...local,...catalog.pubs].filter(p => {
      const code = p.address.toLowerCase().match(/\b[a-z]{1,2}\d[\da-z]?\s*\d[a-z]{2}\b/)?.[0]?.replaceAll(" ", "");
      return code === postcode || code?.slice(0,-3) === postcode;
    });
    if (entries.length) return {
      lat: entries.reduce((sum,p) => sum+p.lat,0)/entries.length,
      lng: entries.reduce((sum,p) => sum+p.lng,0)/entries.length, radiusKm: 1,
    };
  }
  throw new NightArchitectError("We could not identify one place. Try a UK town, area or station.");
}

type Found = Extract<Awaited<ReturnType<typeof comparisonPubs>>[number], {status:"found"}>;
async function toVenues(matches: Found[]) {
  const [venues, addresses] = await Promise.all([london(), loadComparisonAddresses()]);
  const byId = new Map(venues.map(p => [p.id,p]));
  return Promise.all(matches.map(async ({venue, address}) => {
    const local = byId.get(venue.id);
    if (local) return local;
    const national = isNationalBaseVenueId(venue.id);
    const indexed = national ? null : await lookupCanonicalVenue(venue.id);
    const borough = national ? menuBorough(venue.lat, venue.lng) ?? venue.borough : venue.borough;
    const pin = slimVenueToPin(indexed?.status === "found" ? indexed.slimVenue : {...venue, borough, cheapestPrice: null});
    return {...pin, address: address || pin.address || addresses.get(venue.id) || ""};
  }));
}

export async function resolvePubs(ids: string[]) {
  const matches = await comparisonPubs(ids);
  if (matches.some(m => m.status === "unavailable")) throw new Error("Pub index unavailable");
  return toVenues(matches.filter(isComparisonPub));
}

export async function nearby(input: Location, inferPlace = true) {
  return nearbyFrom(await locate(input, inferPlace));
}

export async function londonMenus(origin: Origin, includeNational = false) {
  const pubs = await london();
  if (includeNational) pubs.push(...await nationalLondonMenuPubs());
  return pubs.filter(pub => origin.borough ? canonicalBorough(pub) === origin.borough : canonicalBorough(pub))
    .map(pub => ({
      pub, supplementalMenu: includeNational && isNationalBaseVenueId(pub.id),
      distanceMetres: Math.round(1000 * haversineKm([origin.lng, origin.lat], [pub.longitude, pub.latitude])),
    }));
}

export async function nearbyFrom(origin: Origin) {
  if (origin.borough) return londonMenus(origin);
  const hits = await nearbyComparisonPubs({point: [origin.lng, origin.lat]}, new Set());
  if (!hits) throw new Error("Pub index unavailable");
  const local = hits.filter(h => h.distance <= origin.radiusKm).sort((a,b) => a.distance - b.distance);
  const pubs = await toVenues(local.map(h => h.lookup));
  return pubs.map((pub,i) => ({pub,distanceMetres:Math.round(local[i]!.distance*1000)}));
}
