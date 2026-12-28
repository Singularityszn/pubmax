import { withReviewedOwners } from "../../lib/reviewedSeparatePubs.mjs";
import { addRedrawnPubKeys } from "../../lib/osmPubFactsFile.mjs";
import { canonicalOsmId } from "../../lib/harvestFold.ts";
import { londonOsmOwner } from "../../lib/outerLondonOwnership.mjs";
import { flattenVenueAliasChains } from "../../lib/venueAliasesFile.mjs";
import { venueFeatureInstant } from "../../lib/venueFeatureEvidence.ts";

const positiveOutdoor = new Set(["yes", "garden", "sidewalk", "pavement", "terrace"]);
// Fall back to the snapshot day if the tag gives only a month.
const validDate = (value) => typeof value === "string" && venueFeatureInstant(value) <= Date.now();

/** Ambiguous identities state no feature. */
export function buildVenueFeatureHints(venues, candidates, facts, places, siteFacts = [], venueAliases = {}) {
  const aliases = flattenVenueAliasChains(Object.entries(venueAliases));
  const resolvedAliases = Object.fromEntries(aliases);
  const ids = new Set(venues.map((venue) => venue.id));
  const osmIdsByVenue = new Map();
  const hasVenue = (id) => ids.has(id);
  for (const candidate of candidates) {
    const owner = londonOsmOwner(candidate, resolvedAliases, hasVenue);
    const id = aliases.get(owner) ?? owner;
    const key = canonicalOsmId(candidate[0]);
    if (!ids.has(id) || !key) continue;
    const keys = osmIdsByVenue.get(id) ?? new Set();
    keys.add(key);
    osmIdsByVenue.set(id, keys);
  }
  const factsById = new Map(facts.map((row) => [canonicalOsmId(row.osmId ?? ""), row]));
  addRedrawnPubKeys(factsById);
  const placesById = new Map();
  for (const row of places) {
    const key = canonicalOsmId(row.venueId ?? "");
    if (!key) continue;
    const rows = placesById.get(key) ?? [];
    rows.push(row);
    placesById.set(key, rows);
  }
  const result = new Map();
  for (const [id, keys] of osmIdsByVenue) {
    const feature = {};
    const stated = [...new Set([...keys].flatMap((key) => factsById.get(key) ?? []))];
    if (stated.length === 1) {
      const row = stated[0];
      const observedAt = validDate(row.checkDate) ? row.checkDate : row.readOn;
      if (validDate(observedAt)) {
        if (["yes", "no"].includes(row.liveSport)) feature.liveSportsSource = [row.liveSport === "yes", "OpenStreetMap", observedAt];
        if (["yes", "leashed", "no", "outside"].includes(row.dog)) feature.dogsWelcome = [["yes", "leashed"].includes(row.dog), "OpenStreetMap", observedAt];
        if (row.beerGarden === "yes") feature.beerGarden = [true, "OpenStreetMap", observedAt];
        if (positiveOutdoor.has(row.outdoorSeating) || row.outdoorSeating === "no") feature.outdoorSeating = [positiveOutdoor.has(row.outdoorSeating), "OpenStreetMap", observedAt];
      }
    }
    const matches = [...keys].flatMap((key) => placesById.get(key) ?? []);
    if (new Set(matches.map((row) => row.googlePlaceId)).size === 1) {
      const observation = matches.map((row) => row.outdoorSeating)
        .filter((row) => row?.source === "google_places" && typeof row.value === "boolean" && validDate(row.observedAt))
        .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0];
      if (observation) feature.outdoorSeating = [observation.value, "Google Places", observation.observedAt];
    }
    if (Object.keys(feature).length) result.set(id, feature);
  }
  addSiteDogHints(result, ids, siteFacts);
  return result;
}

function addSiteDogHints(result, ids, siteFacts) {
  for (const row of withReviewedOwners(siteFacts)) {
    if (!ids.has(row.venueId) || !validDate(row.readOn) || !/^https?:\/\//.test(row.sourceUrl ?? "")
      || !row.dogs?.evidence?.trim() || !["welcome", "not-allowed"].includes(row.dogs?.policy)) continue;
    const feature = result.get(row.venueId) ?? {};
    const previous = feature.dogsWelcome;
    if (!previous || Date.parse(row.readOn) >= Date.parse(previous[2])) {
      feature.dogsWelcome = [row.dogs.policy === "welcome", "Pub website", row.readOn];
    }
    result.set(row.venueId, feature);
  }
}
