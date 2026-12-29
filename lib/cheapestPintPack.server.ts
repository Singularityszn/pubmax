import "server-only";

// The map card and /about share the recent ranking from the hunt.

import { loadCheapestHunt, loadCityHuntPintsOrNull, loadRecentCityPintsOrNull } from "@/lib/cheapestHunt.server";
import {
  topCheapestPintRows,
  type CheapestPintPack,
  type CheapestPintPackScope,
  type CheapestPintRow,
} from "@/lib/cheapestPintScope";
import { getCity, type CityId } from "@/lib/cities";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { getUkNationalPubRows } from "@/lib/ukNationalPubSearch.server";
import { getPricedVenues } from "@/lib/venuePriceIndex";

/** Four decimal places is about 10 m, which is finer than the near radius needs. */
const roundDegrees = (value: number) => Math.round(value * 1e4) / 1e4;

function firstBundlePoint(rows: readonly UkPriceBundleRow[] | undefined) {
  for (const { lat, lng } of rows ?? []) {
    if (typeof lat === "number" && typeof lng === "number") return { lat, lng };
  }
  return null;
}

/** One city's pack, or null when the hunt could not be read. A failed read makes no claim. */
export async function loadCheapestPintPack(cityId: CityId, scope: CheapestPintPackScope): Promise<CheapestPintPack | null> {
  const [pints, ranked, hunt, venues, bundle, cityVenues] = await Promise.all([
    loadCityHuntPintsOrNull(cityId),
    loadRecentCityPintsOrNull(cityId),
    loadCheapestHunt(),
    getPricedVenues(),
    ukPriceBundleRowsByVenue(),
    loadConciergeVenues(cityId),
  ]);
  if (!pints || !ranked) return null;
  const rows = ranked.map((row): CheapestPintRow => ({
    id: row.venueId,
    name: row.name,
    area: row.borough,
    priceGbp: row.priceGbp,
    on: (row.observedAt ?? "").slice(0, 10),
  }));
  const selected = scope === "top" ? topCheapestPintRows(rows) : rows;
  const ids = new Set(selected.map((row) => row.id));
  const points = new Map<string, { lat: number; lng: number }>();
  for (const venue of venues) {
    if (ids.has(venue.id)) points.set(venue.id, { lat: venue.latitude, lng: venue.longitude });
  }
  for (const venue of cityVenues) {
    if (ids.has(venue.id)) points.set(venue.id, venue);
  }

  // Iterating the binary index decodes and retains every pub's prices.
  const missing = new Set<string>();
  for (const id of ids) {
    if (points.has(id)) continue;
    const point = bundle.status === "unavailable" ? null : firstBundlePoint(bundle.byVenue.get(id));
    if (point) points.set(id, point);
    else missing.add(id);
  }
  if (missing.size) {
    for (const pub of getUkNationalPubRows() ?? []) {
      if (missing.has(pub.id)) points.set(pub.id, pub);
    }
  }
  for (const row of selected) {
    const point = points.get(row.id);
    if (point) row.at = [roundDegrees(point.lat), roundDegrees(point.lng)];
  }
  const cityRow = hunt.cities.find((city) => city.cityId === cityId);
  return {
    cityId,
    cityName: getCity(cityId).displayName,
    rows: selected,
    noPrices: rows.length === 0 && cityRow !== undefined && cityRow.pint === null && !cityRow.unnamedPricesHeld,
    ...(rows.length === 0 && pints.length > 0 ? { noRecentPrices: true } : {}),
  };
}
