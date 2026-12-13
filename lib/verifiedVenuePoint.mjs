// The map point of a curated venue whose source point misses its door.
//
// Only the shown point moves. A venue id hashes the dataset's own point
// (lib/venues.ts#venueGroupingKey), so the row keeps it. scripts/build_slim_index.mjs
// writes this point and lib/venues.ts shows the same point on the detail path.
// Each entry names independent location evidence. Plain ESM with a `.d.mts` sidecar.
const VERIFIED_POINTS = new Map([
  // The Bell, 29 Bush Lane EC4R 0AN. The centre of its building, OSM way/155428083,
  // 1 m from FHRS 1418170. The source point was 37 m away.
  ["venue-1sv40c8", Object.freeze({ lat: 51.5110067, lng: -0.0893996 })],
  // Piano, 80-82 Chiswick High Road W4 1SY. OSM node/11809363657, 8 m from
  // FHRS 1734250. The source point was the postcode centre, 70 m away.
  ["venue-cze06l", Object.freeze({ lat: 51.4931218, lng: -0.250357 })],
]);

/** The verified point for a venue id, or undefined when its source point stands. */
export function verifiedVenuePoint(id) {
  return VERIFIED_POINTS.get(id);
}
