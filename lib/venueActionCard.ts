import { haversineKm } from "@/lib/haversine";
import { mapReaderPositionMeasures } from "@/lib/mapReaderPosition";

/** The one painted control the card carries, by class. Pinned by the card's tests. */
export const ACTION_CARD_CORAL_CLASS = "mobileVenuePeekPlanDoor";

/** Minutes a kilometre takes on foot, at the pace the phone peek always used. */
const WALK_MINUTES_PER_KM = 12.5;

/** Past this walk a position the reader never offered is only "far". */
const SHOWN_POSITION_WALK_CEILING_MINUTES = 60;

/**
 * The walk from where the reader stands to the pub, in whole minutes and never
 * less than one, or null when the reader has not shared a location. A
 * straight-line estimate, as the peek always printed it, so the card says
 * "walk" beside it and never a route.
 */
export function venueActionCardWalkMinutes(
  from: { lat: number; lng: number } | null | undefined,
  to: { latitude: number; longitude: number },
): number | null {
  if (!from) return null;
  const km = haversineKm([from.lng, from.lat], [to.longitude, to.latitude]);
  return Number.isFinite(km) ? Math.max(1, Math.ceil(km * WALK_MINUTES_PER_KM)) : null;
}

/** The card's walk result. See venueActionCardWalk for location priority and states. */
export type VenueActionCardWalk = number | "far" | "rough" | null;

/**
 * The walk the card prints. `from` is the location the reader offered. `shown`
 * is the current position the map paints for a reader who granted location
 * earlier. A measurable shown position takes priority and answers "far" past
 * an hour, because a reader looking across the city did not ask for a long walk.
 * The offered position is a fallback when the shown position cannot supply minutes.
 * A coarse fix without an offered position answers "rough", because minutes
 * from it would claim a precision nobody measured. Neither may read as location
 * being off. Worked out on the device.
 */
export function venueActionCardWalk(
  from: { lat: number; lng: number } | null | undefined,
  to: { latitude: number; longitude: number },
  shown: { lat: number; lng: number; accuracyMeters?: number } | null | undefined,
): VenueActionCardWalk {
  if (shown && mapReaderPositionMeasures(shown)) {
    const minutes = venueActionCardWalkMinutes(shown, to);
    if (minutes !== null) return minutes > SHOWN_POSITION_WALK_CEILING_MINUTES ? "far" : minutes;
  }
  if (from) return venueActionCardWalkMinutes(from, to);
  return shown && !mapReaderPositionMeasures(shown) ? "rough" : null;
}
