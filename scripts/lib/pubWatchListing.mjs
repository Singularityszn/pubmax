import { readFileSync } from "node:fs";
import { PUBWATCH_PACKS, pubWatchPageNamesPub, pubWatchVenueRef } from "@/lib/harvest/pubwatch";
import { haversineMeters, normalizeVenueIdentityName } from "./venueCanonicalization.mjs";

const { pairs } = JSON.parse(readFileSync(new URL("../../data/uk_prices/pubwatch_redraws.json", import.meta.url), "utf8"));

function osmId(ref) {
  return ref.replace(/^([nwr])(\d+)$/, (_, type, id) => `${{ n: "node", w: "way", r: "relation" }[type]}/${id}`);
}

function sameLocation(prior, current, radius) {
  return current && current.postcode === prior.postcode &&
    normalizeVenueIdentityName(current.name) === normalizeVenueIdentityName(prior.name) &&
    [prior.lat, prior.lng, current.lat, current.lng].every(Number.isFinite) &&
    haversineMeters(prior.lat, prior.lng, current.lat, current.lng) <= radius;
}

// The URL always identifies the original object. Only a reviewed replacement
// that is still served at the same location can inherit a retired ref's prices.
export function resolvePubWatchListing(pathname, ref, { servedRefs, owners, pubIdentities, radius }) {
  if (!ref || !Object.keys(PUBWATCH_PACKS).some((pack) => pubWatchVenueRef(pathname, pack) === ref)) {
    return { refusal: "droppedOtherBranch" };
  }
  const original = pubIdentities.get(osmId(ref));
  const missing = servedRefs.size > 0 && !servedRefs.has(ref) && !owners.has(ref);
  const prior = missing ? pairs[ref] : null;
  if (missing && (!prior || !servedRefs.has(prior.successor))) return { refusal: "droppedUnresolvedVenue" };

  const name = original ? original.name : prior?.name;
  if (typeof name !== "string" || !name.trim()) return { refusal: "droppedUnnamed" };
  if (!pubWatchPageNamesPub(pathname, name, original)) return { refusal: "droppedOtherBranch" };
  if (!prior) return { ref };

  const current = pubIdentities.get(osmId(prior.successor));
  if (!sameLocation(prior, current, radius) || (original && !sameLocation(prior, original, radius))) {
    return { refusal: "droppedUnresolvedVenue" };
  }
  if (!pubWatchPageNamesPub(pathname, current.name)) return { refusal: "droppedOtherBranch" };
  return { ref: prior.successor };
}
