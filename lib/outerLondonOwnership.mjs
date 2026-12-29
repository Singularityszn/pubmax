import {
  haversineMeters,
  namesLikelySamePub,
  normalizeVenueIdentityName,
  stableVenueIdFromKey,
  venueGroupingKey,
} from "../scripts/lib/venueCanonicalization.mjs";
import reviewedLondonLinks from "./reviewedLondonLinks.json" with { type: "json" };
import separatePubs from "./reviewedSeparatePubs.json" with { type: "json" };
import { areReviewedSeparatePubs } from "./reviewedSeparatePubs.mjs";

// A reviewed rename's curated id joins only its own reviewed building, so an
// ordinary name match never pins another pub to it.
const renamedCuratedBuildings = new Map(reviewedLondonLinks.filter((link) => link.sourceName).map((link) => [link.id, link.osmId]));

const CURATED_MATCH_RADIUS_M = 150;
// A great-circle distance is never shorter than its latitude arc, so a venue
// further than this many degrees north or south cannot be inside the radius.
// The small margin keeps float rounding from dropping an edge match; the
// haversine below still decides.
const CURATED_MATCH_LAT_DEGREES = 0.0014;

export function outerLondonOwnerForPub(pub, curatedVenues, venueAliases = {}) {
  return resolveOwner(pub, venueAliases, (id) => curatedVenues.some((venue) => venue.id === id), curatedVenues);
}

function resolveOwner(pub, venueAliases, hasVenue, candidates) {
  return exactOwner(outerLondonId(pub), venueAliases, hasVenue) ?? nearestOwner(pub, candidates);
}

export function outerLondonOwnerIndex(curatedVenues, venueAliases = {}) {
  const ids = new Set();
  const rows = new Map();
  for (const venue of curatedVenues) {
    if (!Number.isFinite(venue?.lat)) return (pub) => outerLondonOwnerForPub(pub, curatedVenues, venueAliases);
    ids.add(venue.id);
    const row = Math.floor(venue.lat / CURATED_MATCH_LAT_DEGREES);
    // Insert into adjacent rows in source order. Scanning three rows in turn
    // would give the southernmost venue priority on a distance tie.
    for (const key of [row - 1, row, row + 1]) {
      const bucket = rows.get(key);
      if (bucket) bucket.push(venue);
      else rows.set(key, [venue]);
    }
  }
  const hasVenue = (id) => ids.has(id);
  return (pub) => {
    const candidates = Number.isFinite(pub?.lat)
      ? rows.get(Math.floor(pub.lat / CURATED_MATCH_LAT_DEGREES)) ?? []
      : curatedVenues;
    return resolveOwner(pub, venueAliases, hasVenue, candidates);
  };
}

function outerLondonId(pub) {
  return stableVenueIdFromKey(
    venueGroupingKey({
      pub_name: String(pub?.name ?? ""),
      address: String(pub?.address ?? ""),
      latitude: Number(pub?.lat),
      longitude: Number(pub?.lng),
    }),
  );
}

function exactOwner(ownId, venueAliases, hasVenue) {
  // A pub whose own record canonicalize:venues merged away is owned by the
  // venue that kept it.
  const exactId = venueAliases[ownId] ?? ownId;
  return hasVenue(exactId) ? exactId : null;
}

function nearestOwner(pub, curatedVenues) {
  const normalizedName = normalizeVenueIdentityName(pub?.name);
  let bestId = null;
  let bestDistance = Infinity;
  for (const venue of curatedVenues) {
    if (Math.abs(venue.lat - pub.lat) > CURATED_MATCH_LAT_DEGREES) continue;
    if (renamedCuratedBuildings.has(venue.id) && renamedCuratedBuildings.get(venue.id) !== pub.osmId) continue;
    if (areReviewedSeparatePubs(pub, venue.id)) continue;
    const distance = haversineMeters(pub.lat, pub.lng, venue.lat, venue.lng);
    if (distance > CURATED_MATCH_RADIUS_M || distance >= bestDistance) continue;
    if (!namesLikelySamePub(normalizedName, normalizeVenueIdentityName(venue.name))) {
      continue;
    }
    bestId = venue.id;
    bestDistance = distance;
  }
  return bestId;
}

// Keep the original order. A later alias can give an outer pub an exact
// owner, or remove one, so the build keeps its nearest eligible owner too.
export function londonOsmCandidates(venues, pubs) {
  const rows = [];
  for (const pub of pubs) {
    if (typeof pub?.osmId !== "string") continue;
    const ref = pub.curatedRef;
    if (ref?.source === "curated-london-slim" && typeof ref.id === "string" && ref.id) {
      rows.push([pub.osmId, ref.id]);
    } else if (ref?.source === "outer-london-osm-seed") {
      rows.push([pub.osmId, outerLondonId(pub), nearestOwner(pub, venues)]);
    }
  }
  return rows;
}

export function londonOsmOwner([, id, nearest], aliases, hasVenue) {
  return nearest === undefined ? id : exactOwner(id, aliases, hasVenue) ?? nearest;
}

// Order breaks distance ties. Only the fields the matcher uses belong here.
export function londonOsmIdentity(venues, source, rows) {
  const inputs = venues.map(({ id, name, lat, lng }) => [id, name, lat, lng]);
  return JSON.stringify([1, source, inputs, reviewedLondonLinks, separatePubs, rows]);
}

// THE NEAR-NAME FALLBACK. A base pub the seed's `curatedRef` and the OSM-id
// owners both miss is still the curated pub when the two spell one name two
// ways ("The King & Queen" and "The King and Queen", "Royal Oak" and "The
// Royal Oak Public House"). A near name is weaker evidence than an exact one,
// so it is gated at the 45 m the fuzzy merge in canonicalize:venues uses, not
// the 150 m an exact name earns.
export const NEAR_NAME_OWNER_RADIUS_M = 45;
const METRES_PER_LAT_DEGREE = 111_000;

// "Public House" and a possessive "'s" are the two spellings
// normalizeVenueIdentityName keeps apart and namesLikelySamePub then refuses:
// "The Champion" against "The Champion Public House", "Paxtons Head" against
// "Paxton’s Head".
function nearNameKey(name) {
  return normalizeVenueIdentityName(
    String(name ?? "")
      .replace(/[’‘`']s\b/gi, "s")
      .replace(/\bpublic\s+house\b/gi, " "),
  );
}

// These operators confirm the address and name. A district or “Arms” can
// distinguish different pubs elsewhere, so never strip it across the UK.
const reviewedBuildings = new Map([
  ["node/27245287", {
    name: "The Shaftesbury Arms", address: "121-123, Kew Road, Richmond, TW9 2PN",
    id: "venue-i4w5zs", ownerName: "shaftesbury", metres: 10,
  }],
  ["way/274708128", {
    name: "The Counting House", address: "50, Cornhill, London, EC3V 3PD",
    id: "venue-25y8c7", ownerName: "counting house ec3", metres: 15,
  }],
  ["way/142680573", {
    name: "The Ship", address: "3, Hart Street, London, EC3R 7NB",
    id: "venue-uor2nt", ownerName: "ship ec3", metres: 15,
  }],
  ["way/251032188", {
    name: "The Beehive", address: "197, Saint John's Hill, London, SW11 1TH",
    id: "venue-1mk5cdp", ownerName: "beehive wandsworth", metres: 15,
  }],
  // A renamed place that OpenStreetMap does not map has no osmId and joins no base pub.
  ...reviewedLondonLinks.filter((link) => link.osmId).map(({ osmId, ...building }) => [osmId, building]),
]);

/**
 * `(pub) => curated venue id | null`: the nearest curated venue within
 * `radiusM` whose name `namesLikelySamePub` reads as the pub's.
 */
export function nearNameOwnerIndex(curatedVenues, { radiusM = NEAR_NAME_OWNER_RADIUS_M } = {}) {
  const cellDegrees = radiusM / METRES_PER_LAT_DEGREE;
  const cells = new Map();
  for (const venue of curatedVenues) {
    if (!Number.isFinite(venue?.lat) || !Number.isFinite(venue?.lng)) continue;
    const key = Math.floor(venue.lat / cellDegrees);
    const entry = { id: venue.id, lat: venue.lat, lng: venue.lng, name: nearNameKey(venue.name) };
    const bucket = cells.get(key);
    if (bucket) bucket.push(entry);
    else cells.set(key, [entry]);
  }
  return (pub) => {
    if (!Number.isFinite(pub?.lat) || !Number.isFinite(pub?.lng)) return null;
    const name = nearNameKey(pub.name);
    if (!name) return null;
    const reviewed = reviewedBuildings.get(pub.osmId);
    const row = Math.floor(pub.lat / cellDegrees);
    let bestId = null;
    let bestDistance = Infinity;
    for (let dRow = -1; dRow <= 1; dRow += 1) {
      for (const venue of cells.get(row + dRow) ?? []) {
        const distance = haversineMeters(pub.lat, pub.lng, venue.lat, venue.lng);
        if (distance > radiusM || distance >= bestDistance) continue;
        if (areReviewedSeparatePubs(pub, venue.id)) continue;
        const reviewedPair = reviewed && pub.name === reviewed.name && pub.address === reviewed.address &&
          venue.id === reviewed.id && venue.name === reviewed.ownerName && distance <= reviewed.metres;
        if (!reviewedPair && (renamedCuratedBuildings.has(venue.id) || !namesLikelySamePub(name, venue.name))) continue;
        bestId = venue.id;
        bestDistance = distance;
      }
    }
    return bestId;
  };
}
