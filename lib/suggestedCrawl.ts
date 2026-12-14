import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { haversineKm } from "@/lib/haversine";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { buildCrawlRoute, distanceKm, type Filters, type Venue } from "@/lib/venues";

const AREA_KM = 2.5;

export function suggestedCrawl(
  venues: Venue[],
  filters: Filters,
  prices: ReadonlyMap<string, MapLensPrice> | undefined,
  centre: [number, number] | null,
  { areaPending = false }: { areaPending?: boolean } = {},
): Venue[] {
  if (!centre) return buildCrawlRoute(venues, filters, prices);

  // Limit the area before the route builder chooses candidates and seeds.
  // Outside coverage, start the search at the closest eligible pub.
  let closest: Venue | undefined;
  let nearest = Infinity;
  const local = venues.filter((venue) => {
    const km = haversineKm(centre, [venue.longitude, venue.latitude]);
    if (!areaPending && km < nearest && (filters.crawlStyle !== "cheapest" || comparableVenuePint(venue) !== null)) {
      closest = venue;
      nearest = km;
    }
    return km <= AREA_KM;
  });
  const anchor = closest;
  const candidates = anchor && nearest > AREA_KM
    ? venues.filter((venue) => distanceKm(anchor, venue) <= AREA_KM)
    : local;
  return buildCrawlRoute(candidates, filters, prices);
}
