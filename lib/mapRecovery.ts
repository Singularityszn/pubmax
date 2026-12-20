import { haversineKm } from "@/lib/haversine";
import { buildPhoneMapVenueListModel, type PhoneMapVenueListInput } from "@/lib/mapPhoneVenueList";
import type { CityId } from "@/lib/cities";
import type { DrinkCategory } from "@/lib/drinks";

export const MAP_RECOVERY_RADIUS_KM = 3;
export const RECOVERY_LIMIT = 6;

type RecoveryView = { center: [number, number]; zoom: number };

export function mapRecoveryView(input: {
  nearby: { location: { lat: number; lng: number } } | null;
  nearbyRead: { city: CityId; lat: number; lng: number } | null;
  cityId: CityId;
  focus: RecoveryView | null;
  settled: RecoveryView;
  settledCityId: CityId | null;
  opening: RecoveryView;
}): RecoveryView & { centerLabel: string } {
  const location = input.nearby?.location;
  if (location && input.nearbyRead?.city === input.cityId && input.nearbyRead.lat === location.lat && input.nearbyRead.lng === location.lng) return { center: [location.lng, location.lat], zoom: 14, centerLabel: "your location" };
  if (input.focus) return { ...input.focus, centerLabel: "the selected area" };
  return { ...(input.settledCityId === input.cityId ? input.settled : input.opening), centerLabel: "the map centre" };
}

export function retryMapRecoveryPrices(input: {
  venueFailed: boolean;
  namedServing: boolean;
  listedFailed: boolean;
  category: DrinkCategory | null;
  noAlcohol: boolean;
  reloadVenues: () => void;
  retryListed: () => void;
  loadCategory: (category: DrinkCategory) => void;
  loadNoAlcohol: () => void;
}): () => void {
  return () => {
    if (input.venueFailed) input.reloadVenues();
    if (input.listedFailed) input.retryListed();
    if (input.namedServing) return;
    if (input.category) input.loadCategory(input.category);
    else if (input.noAlcohol) input.loadNoAlcohol();
  };
}

export function venuesNearRecoveryCentre<T extends { longitude: number; latitude: number }>(venues: readonly T[], center: [number, number]): T[] {
  return venues.filter((venue) =>
    Number.isFinite(venue.longitude) && Number.isFinite(venue.latitude) &&
    haversineKm(center, [venue.longitude, venue.latitude]) <= MAP_RECOVERY_RADIUS_KM,
  );
}

/** Use only already-loaded venues near the requested centre and the map's price model. */
export function buildMapRecoveryModel(input: PhoneMapVenueListInput, center: [number, number]) {
  const venues = venuesNearRecoveryCentre(input[0], center);
  const [, , , lens, category, status, sort, signals, zone, maxPrice, drink] = input;
  const model = buildPhoneMapVenueListModel(venues, center, undefined, lens, category, status, sort, signals, zone, maxPrice, drink);
  return { ...model, rows: model.rows.filter((row) => row.priceEvidence && (!model.uncappedPints || !row.anchor || row.rankGbp != null)).slice(0, RECOVERY_LIMIT) };
}
