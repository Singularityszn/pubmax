import type { VenueFeatureObservation } from "../../lib/venues";
import type { LondonOsmCandidate } from "../../lib/outerLondonOwnership.mjs";
export function buildVenueFeatureHints(
  venues: readonly { id: string; name: string; lat: number; lng: number }[],
  candidates: readonly LondonOsmCandidate[], facts: readonly unknown[], places: readonly unknown[], siteFacts?: readonly unknown[],
  venueAliases?: Readonly<Record<string, string>>,
): Map<string, { outdoorSeating?: VenueFeatureObservation; beerGarden?: VenueFeatureObservation; liveSportsSource?: VenueFeatureObservation; dogsWelcome?: VenueFeatureObservation }>;
