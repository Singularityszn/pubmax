import redraws from "../../data/uk_prices/reviewed_uk_redraws.json" with { type: "json" };
import { haversineMeters } from "./venueCanonicalization.mjs";

// A reviewed point uses the five-decimal precision of the published shards.
// A later move, rename or change of owner needs a new review.
function atPoint(pub, lat, lng) {
  return Number.isFinite(pub.lat) && Number.isFinite(pub.lng) &&
    haversineMeters(pub.lat, pub.lng, lat, lng) < 1;
}

function matches(review, pub) {
  return pub?.name === review.name && atPoint(pub, review.lat, review.lng) &&
    (pub.curatedVenueId || "") === (review.owner || "") &&
    (!review.address || pub.address === review.address);
}

// Existing buildings, renames and the Black Swan's 78 m move fall outside
// ordinary arrival matching. Check both ends of each exceptional link.
export function reviewedSuccessor(previous, next) {
  const review = redraws.pairs[previous.osmId];
  if (!review?.previousName || previous.name !== review.previousName ||
      !atPoint(previous, review.previousLat, review.previousLng) ||
      (review.previousAddress && previous.address !== review.previousAddress)) return null;
  return matches(review, next.get(review.successor)) ? review.successor : null;
}

const osmId = (ref) => ({ n: "node/", w: "way/", r: "relation/" })[ref[0]] + ref.slice(1);

// Saved links can follow any known alias. Public prices have a tighter rule.
// Only transfer the reviewed refs, with the original URL and observation date.
export function addReviewedRedrawOwners(pubs, owners, identities, aliases) {
  const active = new Map(pubs.map((pub) => [pub.ref, pub]));
  for (const [old, review] of Object.entries(redraws.pairs)) {
    if (active.has(old) || owners.has(old) || !matches(review, active.get(review.successor))) continue;
    owners.set(old, review.owner ?? `venue-uk-${review.successor}`);
    // A location-specific operator URL still has to pass the branch check.
    // Use the verified successor's location for a retired site-harvest ref.
    const successor = identities.get(osmId(review.successor));
    if (successor && !identities.has(osmId(old))) identities.set(osmId(old), successor);
  }
  for (const [old, { id: owner }] of Object.entries(redraws.curated)) {
    if (!active.has(old) && !owners.has(old) && aliases[`venue-uk-${old}`] === owner) owners.set(old, owner);
  }
}

// PubWatch links keep the original OSM ref. The drinks snapshot is read
// independently, so check the new point in that snapshot as well.
export function addReviewedListingIdentities(identities, owners, cityPubs) {
  // A retired building with no replacement can still have a city pin.
  // Require the exact reviewed alias, city venue, name and point together.
  for (const [ref, prior] of Object.entries(redraws.curated)) {
    if (owners.get(ref) !== prior.id || identities.has(osmId(ref))) continue;
    const pin = cityPubs.find((row) => row.id === prior.id);
    if (!pin || (pin.kind && pin.kind !== "pub") || pin.name !== prior.name || !atPoint(pin, prior.lat, prior.lng)) continue;
    identities.set(osmId(ref), { name: pin.name, address: prior.address, lat: pin.lat, lng: pin.lng });
  }
  for (const [old, review] of Object.entries(redraws.pairs)) {
    const owner = review.owner ?? `venue-uk-${review.successor}`;
    if (owners.get(old) !== owner || identities.has(osmId(old))) continue;
    const current = identities.get(osmId(review.successor));
    if (current?.name !== review.name || !atPoint(current, review.lat, review.lng)) continue;
    if (review.address && current.address !== review.address) continue;
    identities.set(osmId(old), current);
  }
}
