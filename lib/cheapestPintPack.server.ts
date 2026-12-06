import "server-only";

// The map card and Tonight share the recent ranking from the hunt.

import { loadCheapestHunt, loadCityHuntPintsOrNull } from "@/lib/cheapestHunt.server";
import {
  topCheapestPintRows,
  type CheapestPintPack,
  type CheapestPintPackScope,
  type CheapestPintRow,
} from "@/lib/cheapestPintScope";
import { getCity, type CityId } from "@/lib/cities";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { tonightCheapPintCandidates, tonightCheapPintHref, tonightCheapPintRows } from "@/lib/tonightCheapPints";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { getUkNationalPubCatalog } from "@/lib/ukNationalPubSearch.server";
import { getPricedVenues } from "@/lib/venuePriceIndex";

/** Four decimal places is about 10 m, which is finer than the near radius needs. */
const roundDegrees = (value: number) => Math.round(value * 1e4) / 1e4;

/** One city's pack, or null when the hunt could not be read. A failed read makes no claim. */
export async function loadCheapestPintPack(cityId: CityId, scope: CheapestPintPackScope): Promise<CheapestPintPack | null> {
  const [pints, hunt, venues, bundle, cityVenues] = await Promise.all([
    loadCityHuntPintsOrNull(cityId),
    loadCheapestHunt(),
    getPricedVenues(),
    ukPriceBundleRowsByVenue(),
    loadConciergeVenues(cityId),
  ]);
  if (!pints) return null;
  const catalog = getUkNationalPubCatalog();
  // A pub's own point: the city's venue index, then our London price list, its bundle row and the national catalogue.
  const points = new Map<string, { lat: number; lng: number }>();
  if (catalog.status === "ready") for (const pub of catalog.pubs) points.set(pub.id, pub);
  if (bundle.status !== "unavailable") {
    for (const [venueId, bundleRows] of bundle.byVenue) {
      const own = bundleRows.find((row) => typeof row.lat === "number" && typeof row.lng === "number");
      if (own) points.set(venueId, { lat: own.lat as number, lng: own.lng as number });
    }
  }
  for (const venue of venues) points.set(venue.id, { lat: venue.latitude, lng: venue.longitude });
  for (const venue of cityVenues) points.set(venue.id, { lat: venue.lat, lng: venue.lng });
  const ranked = tonightCheapPintRows(
    tonightCheapPintCandidates(pints, new Map(venues.map((venue) => [venue.id, venue])), new Set()),
  );
  const rows = ranked.map((row): CheapestPintRow => {
    const point = points.get(row.venueId);
    return {
      id: row.venueId,
      name: row.name,
      area: row.borough,
      priceGbp: row.priceGbp,
      on: (row.observedAt ?? "").slice(0, 10),
      ...(point ? { at: [roundDegrees(point.lat), roundDegrees(point.lng)] as [number, number] } : {}),
      ...(row.mapHref && isNationalBaseVenueId(row.venueId) ? { href: tonightCheapPintHref(row) } : {}),
    };
  });
  const cityRow = hunt.cities.find((city) => city.cityId === cityId);
  return {
    cityId,
    cityName: getCity(cityId).displayName,
    rows: scope === "top" ? topCheapestPintRows(rows) : rows,
    noPrices: rows.length === 0 && cityRow !== undefined && cityRow.pint === null && !cityRow.unnamedPricesHeld,
    ...(rows.length === 0 && pints.length > 0 ? { noRecentPrices: true } : {}),
  };
}
