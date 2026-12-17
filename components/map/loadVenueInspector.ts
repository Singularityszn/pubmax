// Warm and mount through the same import so both request the same chunk.
export function loadVenueInspector() {
  return import("@/components/map/VenueInspector");
}
