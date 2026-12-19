import "server-only";
import boundaries from "@/data/london_boroughs_simplified.json";
import { CITIES, pointInCityBounds } from "@/lib/cities";
import { comparisonPubs, isComparisonPub } from "@/lib/comparisonPubs.server";
import { haversineKm } from "@/lib/haversine";
import type { BoroughBoundaryCollection } from "@/lib/londonBoroughClassifier";
import { boroughNameForPoint } from "@/lib/londonBoroughPoint.mjs";
import { NEAR_NAME_OWNER_RADIUS_M } from "@/lib/outerLondonOwnership.mjs";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { slimVenueToPin } from "@/lib/slimPins";
import { getUkNationalPubCatalog } from "@/lib/ukNationalPubSearch.server";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import type { Venue } from "@/lib/venues";

export function menuBorough(lat: number, lng: number) {
  return pointInCityBounds(lat, lng, CITIES.london)
    ? boroughNameForPoint(lat, lng, boundaries as BoroughBoundaryCollection) : null;
}

async function loadNationalMenus() {
  const [curated, bundle, aliases] = await Promise.all([
    loadPintPriceLandingVenuesOrThrow(), ukPriceBundleRowsByVenue(), loadVenueAliasResolver(),
  ]);
  const catalog = getUkNationalPubCatalog();
  if (catalog.status !== "ready" || bundle.status === "unavailable" || aliases.status !== "ready") {
    throw new Error("London menu index unavailable");
  }

  const candidates = catalog.pubs.filter(p => !p.closed && pointInCityBounds(p.lat, p.lng, CITIES.london)
    && bundle.byVenue.get(p.id)?.some(row => row.standing === "listed" && row.drinkLabel && row.category !== "beer")
    && aliases.canonical(p.id) === p.id && !aliases.retired(p.id) && menuBorough(p.lat, p.lng));
  const ids = [...new Set(candidates.map(p => p.id))];
  const pubs: Venue[] = [];
  const batchSize = 64;
  for (let start = 0; start < ids.length; start += batchSize) {
    const batch = ids.slice(start, start + batchSize);
    const matches = await comparisonPubs(batch);
    for (const [index, match] of matches.entries()) {
      if (match.status === "unavailable") throw new Error("Pub index unavailable");
      if (!isComparisonPub(match) || match.canonicalId !== batch[index]) continue;
      const { venue, address } = match;
      const borough = menuBorough(venue.lat, venue.lng);
      if (!borough || bundle.byVenue.get(venue.id)?.some(row => row.name && row.name !== venue.name)) continue;
      // A second ID can be the same premises under an older name. Do not
      // rank both or transfer a menu to the neighbouring pin.
      const overlaps = (lat: number, lng: number) => Math.abs(lat - venue.lat) < 0.001 &&
        haversineKm([lng, lat], [venue.lng, venue.lat]) * 1000 <= NEAR_NAME_OWNER_RADIUS_M;
      if (curated.some(p => overlaps(p.latitude, p.longitude)) ||
          candidates.some(p => p.id !== venue.id && overlaps(p.lat, p.lng))) continue;
      pubs.push({ ...slimVenueToPin({ ...venue, borough, cheapestPrice: null }), address: address ?? "" });
    }
  }
  return pubs;
}

let national: Promise<Venue[]> | undefined;

export function nationalLondonMenuPubs() {
  return national ??= loadNationalMenus().catch(error => {
    national = undefined;
    throw error;
  });
}
