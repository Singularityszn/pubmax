import "server-only";
import boundaries from "@/data/london_boroughs_simplified.json";
import { CITIES, pointInCityBounds } from "@/lib/cities";
import { isComparisonPub } from "@/lib/comparisonPubs.server";
import type { DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import { genuineTeaListing } from "@/lib/genuineTea";
import { haversineKm } from "@/lib/haversine";
import type { BoroughBoundaryCollection } from "@/lib/londonBoroughClassifier";
import { boroughNameForPoint } from "@/lib/londonBoroughPoint.mjs";
import { NEAR_NAME_OWNER_RADIUS_M } from "@/lib/outerLondonOwnership.mjs";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { slimVenueToPin } from "@/lib/slimPins";
import { ukBasePubsInBounds } from "@/lib/ukBaseIndex";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";
import type { Venue } from "@/lib/venues";

export function menuBorough(lat: number, lng: number) {
  return pointInCityBounds(lat, lng, CITIES.london)
    ? boroughNameForPoint(lat, lng, boundaries as BoroughBoundaryCollection) : null;
}

export function londonMenuDrinkType({ category, drinkName, servingSize }: DrinkPriceUpdate) {
  if (category === "coffee") return "coffee";
  if (category === "soft-drink") return "soft drinks";
  if (category === "other" && genuineTeaListing({ category, drinkLabel: drinkName, servingSize })) return "tea";
  if (category === "other" && /^hot chocolate$/i.test(drinkName)) return "hot chocolate";
  return null;
}

async function loadNationalMenus() {
  const { latMin: south, latMax: north, lonMin: west, lonMax: east } = CITIES.london.bounds;
  const [curated, bundle, aliases, local] = await Promise.all([
    loadPintPriceLandingVenuesOrThrow(), ukPriceBundleRowsByVenue(), loadVenueAliasResolver(),
    ukBasePubsInBounds({ south, north, west, east }),
  ]);
  if (bundle.status === "unavailable" || aliases.status !== "ready") throw new Error("London menu index unavailable");

  const candidates = local.flatMap(pub => {
    const { id, lat, lng, address, name, kind } = pub;
    if (pub.unnamed || pub.curatedVenueId || aliases.canonical(id) !== id || aliases.retired(id)) return [];
    const rows = bundle.byVenue.get(id);
    if (!rows?.some(row => row.standing === "listed" && row.drinkLabel && row.category !== "beer")) return [];
    const borough = menuBorough(lat, lng);
    if (!borough || rows.some(row => row.name && row.name !== name)) return [];
    const venue = { id, name, lat, lng, kind, borough };
    return isComparisonPub({ status: "found", canonicalId: id, venue }) ? [{ ...venue, address }] : [];
  });
  const pubs: Venue[] = [];
  for (const pub of candidates) {
    const { id, lat, lng, address } = pub;
    // A second ID can be the same premises under an older name. Do not
    // rank both or transfer a menu to the neighbouring pin.
    const overlaps = (y: number, x: number) => Math.abs(y - lat) < 0.001 &&
      haversineKm([x, y], [lng, lat]) * 1000 <= NEAR_NAME_OWNER_RADIUS_M;
    if (curated.some(p => overlaps(p.latitude, p.longitude)) ||
        candidates.some(p => p !== pub && (p.id === id || overlaps(p.lat, p.lng)))) continue;
    const drinks = namedBundleMenuUpdates(bundle.byVenue.get(id) ?? []);
    if (drinks.some(londonMenuDrinkType)) {
      pubs.push({ ...slimVenueToPin({ ...pub, cheapestPrice: null }), address });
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
