import { comparablePint } from "@/lib/comparablePint.mjs";
import { haversineKm } from "@/lib/haversine";
import { rankCityCheapest, rankNearMe, walkMinutesFromKm, WIDENED_RADIUS_KM } from "@/lib/nearMeAnswer";
import { listedPriceExpired } from "@/lib/priceTier";
import { normalizeSearchText } from "@/lib/textSlug";
import type { SlimVenue } from "@/lib/venuesSlim";

export type NearbyOrigin = { lat: number; lng: number };
export type NearbyPint = NearbyOrigin & {
  id: string;
  name: string;
  drink: string;
  price: number;
  source: string;
  observedOn: string;
  walkMinutes: number;
};

const MAX_RESULTS = 12;

export function nearbyPints(
  venues: readonly SlimVenue[],
  origin: NearbyOrigin,
  { query = "", drink = "", maxPrice = Infinity, now }: {
    query?: string;
    drink?: string;
    maxPrice?: number;
    now?: number;
  } = {},
): NearbyPint[] {
  const terms = normalizeSearchText(query).split(/\s+/).filter(Boolean);
  const candidates = venues.filter((venue) => {
    const price = comparablePint(venue, now);
    if (venue.retired || price === null || price > maxPrice || listedPriceExpired(venue.priceObservedAt, now)) return false;
    if (drink && venue.cheapestPint !== drink) return false;
    if (terms.length === 0) return true;
    const text = normalizeSearchText([venue.name, venue.sourceName, venue.borough, venue.locality, venue.filterHints?.searchText].join(" "));
    return terms.every((term) => text.includes(term));
  });
  const byId = new Map(candidates.map((venue) => [venue.id, venue]));
  const cards = terms.length
    ? rankCityCheapest(candidates, MAX_RESULTS, now)
    : rankNearMe(origin.lat, origin.lng, candidates, { minAnswers: 1, maxAnswers: MAX_RESULTS, now }).cards;

  return cards.flatMap((card) => {
    const venue = byId.get(card.id);
    if (!venue || !card.priceSource || !card.priceObservedAt) return [];
    const distance = card.distanceKm ?? haversineKm([origin.lng, origin.lat], [venue.lng, venue.lat]);
    if (!terms.length && distance > WIDENED_RADIUS_KM) return [];
    return [{
      id: card.id,
      name: card.name,
      lat: venue.lat,
      lng: venue.lng,
      drink: venue.cheapestPint || "Listed pint",
      price: card.cheapestPrice,
      source: card.priceSource,
      observedOn: card.priceObservedAt.slice(0, 10),
      walkMinutes: card.walkMinutes ?? walkMinutesFromKm(distance),
    }];
  });
}
