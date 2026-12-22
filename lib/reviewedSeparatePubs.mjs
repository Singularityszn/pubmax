import { haversineMeters } from "./greatCircle.mjs";
import pairs from "./reviewedSeparatePubs.json" with { type: "json" };

const FULL_POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;

function fullPostcode(...texts) {
  for (const text of texts) {
    const match = FULL_POSTCODE.exec(String(text ?? ""));
    if (match) return `${match[1]}${match[2]}`.toUpperCase();
  }
  return null;
}

const finite = (value) => (typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN);

/**
 * True when `place` must not join `venueId`, because a review found the venue
 * and a same-named pub near it to be two pubs. The place's OSM id decides, then
 * its full postcode, then the nearer of the two points. A place that states
 * none of them could be either pub, so it joins neither.
 *
 * This is the one owner of the rule. Every matcher that joins a place to a
 * curated venue by name asks it.
 */
export function areReviewedSeparatePubs(place, venueId) {
  return pairs.some((pair) => {
    if (pair.notVenueId !== venueId) return false;
    if (place.osmId) return place.osmId === pair.osmId;
    const postcode = fullPostcode(place.postcode, place.address);
    if (postcode) return postcode === fullPostcode(pair.address);
    const [lat, lng] = [finite(place.lat), finite(place.lng)];
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return true;
    return haversineMeters(lat, lng, pair.lat, pair.lng) < haversineMeters(lat, lng, pair.notVenueLat, pair.notVenueLng);
  });
}

/** The venue id a stored read of this OSM pub may keep: null once a review separated the two. */
export function reviewedVenueId(osmId, venueId) {
  return venueId && !areReviewedSeparatePubs({ osmId }, venueId) ? venueId : null;
}

/** Stored rows without an owner that a review has since ruled out. */
export function withReviewedOwners(rows) {
  return rows.map((row) => (row.venueId ? { ...row, venueId: reviewedVenueId(row.osmId, row.venueId) } : row));
}
