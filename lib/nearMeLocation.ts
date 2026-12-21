// What Near me says when the browser cannot place you.
//
// A silent Near me is the worst outcome: the chip flips to "Try near me" and
// the reader is told neither why nor what to do next. So one module owns the
// two halves of that answer, and every Near me caller reads it:
//
//   - NEAR_ME_LOCATION_OPTIONS — the SAME request options for every call. An
//     options-free getCurrentPosition never times out, so a denied or dead
//     location left the chip on "Locating" for good.
//   - nearMeLocationMessage    — one honest sentence per reason, each naming a
//     way on. The area picker is always reachable, so no failure is a dead end.
//
// The copy sits at the honesty level of the /plan location step, which is the
// house precedent for a denied browser permission.

import { haversineKm } from "@/lib/haversine";
import { requestCurrentPosition } from "@/lib/mapLocationExposure";

/** Shared request options. The timeout is what makes a failure ARRIVE. */
export const NEAR_ME_LOCATION_OPTIONS: PositionOptions = {
  enableHighAccuracy: false,
  timeout: 7000,
  maximumAge: 60_000,
};

/**
 * A press on a page that already has your place asks the device again. A stored
 * position would answer with the place you have left.
 */
const NEAR_ME_UPDATE_OPTIONS: PositionOptions = { ...NEAR_ME_LOCATION_OPTIONS, maximumAge: 0 };

/** The newest position that the browser already holds, or a failure at once. */
const NEAR_ME_STORED_OPTIONS: PositionOptions = { ...NEAR_ME_LOCATION_OPTIONS, timeout: 0 };

/** Two fixes this close are one place: a phone that lies still drifts by a few metres. */
const SAME_PLACE_KM = 0.025;

export function isSamePlace(a: { lat: number; lng: number }, b: { lat: number; lng: number }): boolean {
  return haversineKm([a.lng, a.lat], [b.lng, b.lat]) <= SAME_PLACE_KM;
}

/** A position that Near me answered from, and when the device took it. */
export type NearMeFix = { lat: number; lng: number; at: number };

function nearMeFix({ coords, timestamp }: GeolocationPosition): NearMeFix {
  return { lat: coords.latitude, lng: coords.longitude, at: timestamp };
}

/**
 * Asks for the reader's position. After an answer (`last`), only a new one will do.
 *
 * Chrome holds a request for a new position while a watch runs, such as the live
 * share, and the reader stands still. That request times out although the browser
 * knows where the reader went. The position it holds then answers, but only when
 * the reader has moved on since `last`. Otherwise the failure stands.
 */
export function requestNearMePosition(
  last: NearMeFix | null,
  onFix: (fix: NearMeFix) => void,
  onError: PositionErrorCallback,
): void {
  if (!last) {
    requestCurrentPosition((position) => onFix(nearMeFix(position)), onError, NEAR_ME_LOCATION_OPTIONS);
    return;
  }
  requestCurrentPosition((position) => onFix(nearMeFix(position)), (error) => {
    if (nearMeLocationFailure(error) === "denied") {
      onError(error);
      return;
    }
    requestCurrentPosition((position) => {
      const stored = nearMeFix(position);
      if (stored.at > last.at && !isSamePlace(stored, last)) onFix(stored);
      else onError(error);
    }, () => onError(error), NEAR_ME_STORED_OPTIONS);
  }, NEAR_ME_UPDATE_OPTIONS);
}

export type NearMeLocationFailure =
  /** The reader refused the browser prompt, or the site is blocked. */
  | "denied"
  /** The request ran past NEAR_ME_LOCATION_OPTIONS.timeout. */
  | "timeout"
  /** The device answered, but with no usable fix. */
  | "position"
  /** No geolocation in this browser at all. */
  | "unsupported";

/**
 * Reads a GeolocationPositionError into one of our reasons. An unknown code
 * reads as "position": the device answered with something we cannot use, which
 * is the honest floor and never claims a denial that did not happen.
 */
export function nearMeLocationFailure(
  error: Pick<GeolocationPositionError, "code"> | null | undefined,
): NearMeLocationFailure {
  switch (error?.code) {
    case 1:
      return "denied";
    case 3:
      return "timeout";
    default:
      return "position";
  }
}

export function nearMeLocationMessage(failure: NearMeLocationFailure): string {
  switch (failure) {
    case "denied":
      return "Location access was denied. Pick an area or allow location in your browser settings.";
    case "timeout":
      return "We could not get your location in time. Try again or pick an area.";
    case "unsupported":
      return "This browser cannot share your location. Pick an area instead.";
    default:
      return "We could not find your location. Check your signal or pick an area.";
  }
}

/** The same failures on a page that keeps the answer it already has. */
export function nearMeUpdateMessage(failure: NearMeLocationFailure): string {
  return failure === "denied"
    ? "Location's off. Still showing your last position."
    : "We couldn't get your new position. Still showing your last one.";
}
