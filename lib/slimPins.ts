// Issue #35 - staged map load. The map paints from the compact slim index before
// any selected-venue detail request, so the first interactive pin appears fast.
// This module is the pure bridge: it turns a SlimVenue into a minimal,
// Venue-shape-compatible object that PubMapCanvas can render.
//
// The slim row carries geometry, price, venue kind, type-relative band, anchor
// provenance, and fast filter hints. Detail-only fields use inert defaults until
// that venue is opened. In particular, `prices: []` prevents a favourite-pint
// lookup from inventing a beer match, while kind and anchor fields remain
// available so bars and late food never render as pint-priced pubs.

import type { Venue } from "@/lib/venues";
import { isNationalBaseVenueId, venueCityPrefix } from "@/lib/cityVenueIds";
import { getVenueAccessibility } from "@/lib/venueAccessibilitySeeds";
import { displayVenueAddress, readableVenueAddress, slimVenueNameFields } from "@/lib/venueDisplay";
import type { SlimVenue } from "@/lib/venuesSlim";
import { omitClosedCuratedVenues, omitVerifiedClosedPubs } from "@/lib/verifiedClosedPubs";

/**
 * City slim packs embed the OSM address inside filterHints.searchText as
 *   "{name lower} {address lower} {borough lower}"
 * Recover it so drink/food price updates keyed by name|address|lat|lng attach
 * to city venues that have no VenuePrice rows.
 */
export function addressFromSlimSearchText(slim: {
  name: string;
  sourceName?: string;
  borough: string;
  filterHints?: { searchText?: string };
}): string {
  const search = (slim.filterHints?.searchText ?? "").trim().toLowerCase();
  if (!search) return "";
  const borough = slim.borough.trim().toLowerCase();
  let rest = search;
  // searchText opens with the dataset's own name, so its operator-suffixed
  // spelling is tried before the reader-facing one.
  const nameVariants: string[] = [];
  for (const raw of [slim.sourceName, slim.name]) {
    const name = raw?.trim().toLowerCase();
    if (!name) continue;
    nameVariants.push(name);
    if (name.startsWith("the ")) nameVariants.push(name.slice(4));
  }
  for (const variant of nameVariants) {
    if (variant && rest.startsWith(variant)) {
      rest = rest.slice(variant.length).trim();
      break;
    }
  }
  // If we couldn't strip the name (London fixtures often use a short searchText),
  // don't invent an address from the whole search blob.
  if (rest === search) return "";
  return borough ? beforeBorough(rest, borough) : rest;
}

// Drink names and other areas follow the borough, and an address can name its
// borough too ("74 bexley high st, bexley da5 1aj"). The cut is the borough
// that follows the end of an address: a postcode, "uk", "england" or "london".
const ADDRESS_END = /(?:\b[a-z]{1,2}\d[a-z\d]?(?:\s*\d[a-z]{2})?|\buk|\bengland|\blondon)$/;

function beforeBorough(rest: string, borough: string): string {
  const escaped = borough.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const occurrences = [...rest.matchAll(new RegExp(`(?:^|\\s)${escaped}(?=\\s|$)`, "g"))].map((match) => match.index);
  if (occurrences.length === 0) return rest;
  const cut = occurrences.find((at) => ADDRESS_END.test(rest.slice(0, at).trim())) ?? occurrences[occurrences.length - 1];
  return rest.slice(0, cut).trim();
}

// A slim pin is a real Venue value (so the canvas prop type is satisfied) built
// from the compact fields the pin paint and fast filters need; every other field carries a
// safe, inert default so nothing downstream throws before hydration.
export function slimVenueToPin(slim: SlimVenue): Venue {
  return {
    id: slim.id,
    ...slimVenueNameFields(slim),
    address: displayVenueAddress(addressFromSlimSearchText(slim)),
    latitude: slim.lat,
    longitude: slim.lng,
    primaryBorough: slim.borough,
    ...(slim.locality !== undefined ? { locality: slim.locality } : {}),
    // Carry the nearest-station fare zone so the zone lens filters slim pins
    // before detail hydrates (undefined stays undefined — honestly unknown).
    ...(slim.zone !== undefined ? { zone: slim.zone } : {}),
    visibleBoroughs: slim.borough ? [slim.borough] : [],
    // Existing curated access facts belong to legacy London pins only.
    accessibility: venueCityPrefix(slim.id) === null && !isNationalBaseVenueId(slim.id)
      ? getVenueAccessibility(slim.sourceName ?? slim.name, slim.borough)
      : undefined,
    prices: [],
    cheapestPrice: slim.cheapestPrice,
    ...(slim.estimate ? { bundlePrices: { estimate: slim.estimate } } : {}),
    ...(slim.fairPint ? { fairPint: slim.fairPint } : {}),
    ...(slim.bundlePint ? { bundlePint: true as const } : {}),
    ...(typeof slim.hasRecordedPrice === "boolean" ? { hasRecordedPrice: slim.hasRecordedPrice } : {}),
    cheapestPint: slim.cheapestPint ?? "",
    ...(slim.measure !== undefined ? { measure: slim.measure } : {}),
    averagePrice: null,
    // Prefer slim filterHints so heritage rings paint before full detail loads
    // (critical for non-London cities that have no detail artifact yet).
    hasStory: Boolean(slim.filterHints?.curation.hasStory),
    latestContributorPrice: null,
    latestContributorAt: null,
    amenities: {
      food: false,
      cocktails: false,
      beerGarden: false,
      liveSports: false,
      liveMusic: false,
      pubQuiz: false,
      darts: false,
      pool: false,
      happyHour: false,
      karaoke: false,
      nonAlcoholic: false,
    },
    website: "",
    bookingLink: "",
    imageUrl: "",
    description: "",
    dataQualityNotes: [],
    sourceDatasets: [],
    curation: {},
    ...(slim.filterHints ? { filterHints: slim.filterHints } : {}),
    ...(slim.priceObservedAt !== undefined
      ? { priceObservedAt: slim.priceObservedAt }
      : {}),
    ...(slim.kind !== undefined ? { kind: slim.kind } : {}),
    ...(slim.legacyOsmBar === true ? { legacyOsmBar: true as const } : {}),
    ...(slim.priceSource !== undefined ? { priceSource: slim.priceSource } : {}),
    ...(slim.priceBand !== undefined ? { priceBand: slim.priceBand } : {}),
    ...(slim.anchorLabel !== undefined ? { anchorLabel: slim.anchorLabel } : {}),
    ...(slim.anchorCourse !== undefined
      ? { anchorCourse: slim.anchorCourse }
      : {}),
    ...(slim.anchorObservedAt !== undefined
      ? { anchorObservedAt: slim.anchorObservedAt }
      : {}),
    ...(slim.anchorSourceUrl !== undefined
      ? { anchorSourceUrl: slim.anchorSourceUrl }
      : {}),
    ...(slim.retired ? { retired: true as const } : {}),
  };
}

/** One pub for a page or an answer. The map's thousands of pins keep the recorded address, so the first pin is not delayed. */
export function slimVenueToPub(slim: SlimVenue): Venue {
  const pin = slimVenueToPin(slim);
  return { ...pin, address: readableVenueAddress(pin.address) };
}

export function slimVenuesToPins(slim: SlimVenue[]): Venue[] {
  return omitVerifiedClosedPubs(omitClosedCuratedVenues(slim)).map(slimVenueToPin);
}

/** Re-compact resident pins for the optional last-view resume snapshot. */
function pinToSlimVenue(pin: Venue): SlimVenue {
  const estimate = (pin as Venue & { bundlePrices?: Pick<SlimVenue, "estimate"> | null }).bundlePrices?.estimate;
  return {
    id: pin.id,
    name: pin.name,
    ...(pin.sourceName ? { sourceName: pin.sourceName } : {}),
    lat: pin.latitude,
    lng: pin.longitude,
    cheapestPrice: pin.cheapestPrice,
    ...(pin.fairPint ? { fairPint: pin.fairPint } : {}),
    ...(pin.bundlePint ? { bundlePint: true as const } : {}),
    ...(typeof pin.hasRecordedPrice === "boolean" ? { hasRecordedPrice: pin.hasRecordedPrice } : {}),
    // Without its own estimate, a saved pub reads its zone's figure until today's row arrives.
    ...(estimate ? { estimate } : {}),
    ...(pin.cheapestPint ? { cheapestPint: pin.cheapestPint } : {}),
    ...(pin.measure !== undefined ? { measure: pin.measure } : {}),
    borough: pin.primaryBorough,
    ...(pin.locality !== undefined ? { locality: pin.locality } : {}),
    ...(pin.zone !== undefined ? { zone: pin.zone } : {}),
    ...(pin.filterHints ? { filterHints: pin.filterHints } : {}),
    ...(pin.kind !== undefined ? { kind: pin.kind } : {}),
    ...(pin.legacyOsmBar === true ? { legacyOsmBar: true as const } : {}),
    ...(pin.priceSource !== undefined ? { priceSource: pin.priceSource } : {}),
    ...(pin.priceBand !== undefined ? { priceBand: pin.priceBand } : {}),
    ...(pin.priceObservedAt !== undefined ? { priceObservedAt: pin.priceObservedAt } : {}),
    ...(pin.anchorLabel !== undefined ? { anchorLabel: pin.anchorLabel } : {}),
    ...(pin.anchorCourse !== undefined ? { anchorCourse: pin.anchorCourse } : {}),
    ...(pin.anchorObservedAt !== undefined
      ? { anchorObservedAt: pin.anchorObservedAt }
      : {}),
    ...(pin.anchorSourceUrl !== undefined
      ? { anchorSourceUrl: pin.anchorSourceUrl }
      : {}),
  };
}

export function pinsToSlimVenues(pins: Venue[]): SlimVenue[] {
  return pins.map(pinToSlimVenue);
}
