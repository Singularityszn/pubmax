import { useCallback, useEffect, useRef, type RefObject } from "react";

import { requestCurrentPosition } from "@/lib/mapLocationExposure";
import { NEAR_ME_LOCATION_OPTIONS } from "@/lib/nearMeLocation";

type NearMeRefusal = "denied" | "unavailable";
type LocationError = Pick<GeolocationPositionError, "code">;

/** The map asks for the location on behalf of its sheet, so one request moves both. */
export type NearMeHostLocate = {
  /** True until the map holds the pubs around the new place, or gives up. */
  locating: boolean;
  /** `refused` returns false when the sheet is gone, so the map says why instead. */
  locate: (refused: (error: LocationError) => boolean) => void;
};

/** "Update location" and every other ask for the reader's own place. */
export function useNearMeLocate({
  host, near, beginAnswer, ownsAnswer, answerLocation, answerWithoutFix, showWait,
}: {
  host: NearMeHostLocate | undefined;
  near: { lat: number; lng: number } | null;
  beginAnswer: () => number;
  ownsAnswer: (generation: number) => boolean;
  answerLocation: (lat: number, lng: number) => void;
  answerWithoutFix: (reason: NearMeRefusal) => void;
  showWait: (state: "requesting" | NearMeRefusal) => void;
}): { locate: () => void; awaitingHost: RefObject<number | null> } {
  const awaitingHost = useRef<number | null>(null);
  const hostLocate = host?.locate;
  const locating = host?.locating ?? false;

  const locate = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      showWait("unavailable");
      answerWithoutFix("unavailable");
      return;
    }
    const generation = beginAnswer();
    showWait("requesting");
    const refused = (error: LocationError) => {
      if (!ownsAnswer(generation)) return false;
      awaitingHost.current = null;
      // PERMISSION_DENIED === 1; anything else (timeout, position
      // unavailable) is treated as unavailable - both answer from an area.
      const reason = error.code === 1 ? "denied" : "unavailable";
      showWait(reason);
      answerWithoutFix(reason);
      return true;
    };
    if (hostLocate) {
      awaitingHost.current = generation;
      hostLocate(refused);
      return;
    }
    requestCurrentPosition(
      (position) => {
        if (!ownsAnswer(generation)) return;
        answerLocation(position.coords.latitude, position.coords.longitude);
      },
      refused,
      NEAR_ME_LOCATION_OPTIONS,
    );
  }, [answerLocation, answerWithoutFix, beginAnswer, hostLocate, ownsAnswer, showWait]);

  useEffect(() => {
    const generation = awaitingHost.current;
    if (locating || generation === null) return;
    awaitingHost.current = null;
    if (near && ownsAnswer(generation)) answerLocation(near.lat, near.lng);
  }, [answerLocation, locating, near, ownsAnswer]);

  return { locate, awaitingHost };
}
