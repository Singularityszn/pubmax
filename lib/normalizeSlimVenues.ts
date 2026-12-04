import { isSampledPintEstimate } from "@/lib/sampledPintEstimate";
import { isFoodCategory } from "@/lib/food";
import { isVenueKind } from "@/lib/venueKinds";
import type { VenueFilterHints } from "@/lib/venues";
import type { SlimVenue } from "@/lib/venuesSlim";
import { slimVenueNameFields } from "@/lib/venueDisplay";
import { isVenueFeatureObservation } from "@/lib/venueFeatureEvidence";

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function isFilterHints(value: unknown): value is VenueFilterHints {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  if (typeof row.searchText !== "string") return false;
  if (typeof row.amenities !== "object" || row.amenities === null) return false;
  if (typeof row.curation !== "object" || row.curation === null) return false;
  const amenities = row.amenities as Record<string, unknown>;
  const curation = row.curation as Record<string, unknown>;
  // Optional soft arrays (Wave C drink lens + Wave E cuisine tags).
  if (row.cuisineTags !== undefined && !isStringArray(row.cuisineTags))
    return false;
  if (row.drinkCategories !== undefined && !isStringArray(row.drinkCategories))
    return false;
  if (row.drinkBrands !== undefined && !isStringArray(row.drinkBrands))
    return false;
  if (row.drinkSubtypes !== undefined && !isStringArray(row.drinkSubtypes))
    return false;
  if (row.drinkText !== undefined && typeof row.drinkText !== "string")
    return false;
  for (const field of ["outdoorSeating", "beerGardenSource", "liveSportsSource", "dogsWelcome"] as const) {
    const value = row[field];
    if (value === undefined) continue;
    if (!isVenueFeatureObservation(value)) return false;
  }
  if (![amenities.darts, amenities.pool].every((value) => value === undefined || isBoolean(value))) return false;
  if (row.topShelf !== undefined && !isBoolean(row.topShelf)) return false;
  if (row.scraped !== undefined && !isBoolean(row.scraped)) return false;
  return (
    isBoolean(amenities.food) &&
    isBoolean(amenities.cocktails) &&
    isBoolean(amenities.beerGarden) &&
    (amenities.liveSports === undefined || isBoolean(amenities.liveSports)) &&
    isBoolean(amenities.nonAlcoholic) &&
    isBoolean(curation.nearWater) &&
    isBoolean(curation.hasStory) &&
    isBoolean(row.canonical)
  );
}

function hasValidAnchor(row: Record<string, unknown>): boolean {
  const hasAnyAnchor =
    row.anchorLabel !== undefined ||
    row.anchorCourse !== undefined ||
    row.anchorObservedAt !== undefined ||
    row.anchorSourceUrl !== undefined;
  if (row.legacyOsmBar !== undefined) {
    return (
      row.legacyOsmBar === true &&
      row.kind === "bar" &&
      typeof row.id === "string" &&
      /^venue-[a-z0-9]+$/.test(row.id) &&
      row.priceBand === undefined &&
      !hasAnyAnchor &&
      (row.cheapestPrice === null ||
        (typeof row.cheapestPrice === "number" &&
          row.cheapestPrice > 0 &&
          typeof row.priceSource === "string" &&
          row.priceSource.trim().length > 0 &&
          typeof row.priceObservedAt === "string" &&
          Number.isFinite(Date.parse(row.priceObservedAt))))
    );
  }
  // Presence records carry no price claim and therefore need no price anchor.
  // Partial anchor claims still fail the complete-provenance checks below.
  if (row.cheapestPrice === null && !hasAnyAnchor) return true;
  const courseOk =
    row.kind === "restaurant"
      ? isFoodCategory(row.anchorCourse)
      : row.anchorCourse === undefined || isFoodCategory(row.anchorCourse);
  const hasCompleteAnchor =
    courseOk &&
    typeof row.anchorLabel === "string" &&
    row.anchorLabel.trim().length > 0 &&
    typeof row.anchorObservedAt === "string" &&
    row.anchorObservedAt.trim().length > 0 &&
    typeof row.anchorSourceUrl === "string" &&
    row.anchorSourceUrl.trim().length > 0;

  return row.kind === "bar" || row.kind === "food" || row.kind === "restaurant"
    ? hasCompleteAnchor
    : !hasAnyAnchor || hasCompleteAnchor;
}

function isOldListedPrice(value: unknown): value is import("@/lib/priceTier").OldListedPrice {
  if (typeof value !== "object" || value === null) return false;
  const old = value as Record<string, unknown>;
  return typeof old.priceGbp === "number" && Number.isFinite(old.priceGbp) && old.priceGbp > 0 &&
    typeof old.observedAt === "string" && Number.isFinite(Date.parse(old.observedAt)) &&
    (old.publisher === null || typeof old.publisher === "string");
}

// A fare zone, when present, is a positive integer. Absent is fine.
function isOptionalFareZone(zone: unknown): boolean {
  return zone === undefined || (typeof zone === "number" && Number.isInteger(zone) && zone > 0);
}

function isOptionalPriceBand(band: unknown): boolean {
  return band === undefined || band === 0 || band === 1 || band === 2;
}

// Light runtime guard: a row must have a non-empty id + name, finite coords, a
// borough string, and a cheapestPrice that is either a finite number or null.
function isValidSlimVenue(value: unknown): value is SlimVenue {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || row.id.length === 0) return false;
  if (typeof row.name !== "string" || row.name.length === 0) return false;
  if (typeof row.borough !== "string") return false;
  if (typeof row.lat !== "number" || !Number.isFinite(row.lat)) return false;
  if (typeof row.lng !== "number" || !Number.isFinite(row.lng)) return false;
  const price = row.cheapestPrice;
  const priceOk =
    price === null || (typeof price === "number" && Number.isFinite(price));
  const localityOk =
    row.locality === undefined || typeof row.locality === "string";
  const zoneOk = isOptionalFareZone(row.zone);
  const kindOk = row.kind === undefined || isVenueKind(row.kind);
  const observedOk =
    row.priceObservedAt === undefined ||
    (typeof row.priceObservedAt === "string" && row.priceObservedAt.length > 0);
  const priceBandOk = isOptionalPriceBand(row.priceBand);
  return (
    priceOk &&
    (row.estimate === undefined || isSampledPintEstimate(row.estimate)) &&
    (row.priceSource === undefined || (typeof row.priceSource === "string" && row.priceSource.trim().length > 0)) &&
    observedOk &&
    localityOk &&
    zoneOk &&
    kindOk &&
    priceBandOk &&
    hasValidAnchor(row) &&
    (row.filterHints === undefined || isFilterHints(row.filterHints))
  );
}

// Normalise each surviving row to exactly the SlimVenue shape so no stray
// dataset field ever rides along into the client render path. Applied to BOTH
// the network payload and the IndexedDB fallback (a stored payload from an
// older build gets the same distrust as fresh JSON).
export function normalizeRows(data: unknown): SlimVenue[] {
  if (!Array.isArray(data)) return [];
  return data.filter(isValidSlimVenue).map((venue) => ({
    id: venue.id,
    // A built or stored row carries its own sourceName, which wins.
    ...slimVenueNameFields(venue),
    lat: venue.lat,
    lng: venue.lng,
    cheapestPrice: venue.cheapestPrice,
    ...(venue.estimate ? { estimate: venue.estimate } : {}),
    ...(Array.isArray(venue.fairPint) && venue.fairPint.length === 3 ? { fairPint: venue.fairPint } : {}),
    ...(typeof venue.hasRecordedPrice === "boolean" ? { hasRecordedPrice: venue.hasRecordedPrice } : {}),
    ...(typeof venue.cheapestPint === "string" ? { cheapestPint: venue.cheapestPint } : {}),
    ...(typeof venue.measure === "string" ? { measure: venue.measure } : {}),
    ...(venue.priceSource !== undefined ? { priceSource: venue.priceSource } : {}),
    ...(venue.priceObservedAt !== undefined
      ? { priceObservedAt: venue.priceObservedAt }
      : {}),
    ...(isOldListedPrice(venue.oldListedPrice)
      ? { oldListedPrice: venue.oldListedPrice }
      : {}),
    borough: venue.borough,
    ...(venue.locality !== undefined ? { locality: venue.locality } : {}),
    ...(venue.zone !== undefined ? { zone: venue.zone } : {}),
    ...(venue.filterHints ? { filterHints: venue.filterHints } : {}),
    ...(venue.kind !== undefined ? { kind: venue.kind } : {}),
    ...(venue.legacyOsmBar === true ? { legacyOsmBar: true as const } : {}),
    ...(venue.priceBand !== undefined ? { priceBand: venue.priceBand } : {}),
    ...(venue.anchorLabel !== undefined
      ? { anchorLabel: venue.anchorLabel }
      : {}),
    ...(venue.anchorCourse !== undefined
      ? { anchorCourse: venue.anchorCourse }
      : {}),
    ...(venue.anchorObservedAt !== undefined
      ? { anchorObservedAt: venue.anchorObservedAt }
      : {}),
    ...(venue.anchorSourceUrl !== undefined
      ? { anchorSourceUrl: venue.anchorSourceUrl }
      : {}),
  }));
}

