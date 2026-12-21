import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import { requestCurrentPosition } from "@/lib/mapLocationExposure";
import { NEAR_ME_LOCATION_OPTIONS, NEAR_ME_UPDATE_OPTIONS } from "@/lib/nearMeLocation";

type NearMeRefusal = "denied" | "unavailable";
type LocationError = Pick<GeolocationPositionError, "code">;
/** A press on "Update location": the device is looking, or it gave no position. */
export type NearMeUpdate = "waiting" | NearMeRefusal | null;

/** The map asks for the location on behalf of its sheet, so one request moves both. */
export type NearMeHostLocate = {
  /** True until the map holds the pubs around the new place, or gives up. */
  locating: boolean;
  /** `refused` returns false when the sheet is gone, so the map says why instead. */
  locate: (refused: (error: LocationError) => boolean) => void;
};

/**
 * "Update location" and every other ask for the reader's own place. An answer
 * from the reader's own place stays while the device looks for a new one, and
 * stays when it finds none.
 */
export function useNearMeLocate({
  host, near, held, askRef, isOpen, beginAnswer, answerLocation, answerWithoutFix, showWait,
}: {
  host: NearMeHostLocate | undefined;
  near: { lat: number; lng: number } | null;
  /** The page shows an answer from the reader's own place. */
  held: boolean;
  /** Counts the asks. An area answer counts too, so it ends an older ask. */
  askRef: RefObject<number>;
  isOpen: () => boolean;
  beginAnswer: () => void;
  answerLocation: (lat: number, lng: number) => void;
  answerWithoutFix: (reason: NearMeRefusal) => void;
  showWait: (state: "requesting" | NearMeRefusal) => void;
}): { locate: () => void; awaitingHost: RefObject<number | null>; update: NearMeUpdate } {
  const awaitingHost = useRef<number | null>(null);
  const askedFrom = useRef(near);
  const [update, setUpdate] = useState<NearMeUpdate>(null);
  const hostLocate = host?.locate;
  const locating = host?.locating ?? false;

  const locate = useCallback(() => {
    const refuse = (reason: NearMeRefusal) => {
      setUpdate(held ? reason : null);
      if (held) return;
      showWait(reason);
      answerWithoutFix(reason);
    };
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      refuse("unavailable");
      return;
    }
    if (held) askRef.current += 1;
    else {
      beginAnswer();
      showWait("requesting");
    }
    setUpdate(held ? "waiting" : null);
    const ask = askRef.current;
    const ownsAsk = () => ask === askRef.current && isOpen();
    const refused = (error: LocationError) => {
      if (!ownsAsk()) return false;
      awaitingHost.current = null;
      // PERMISSION_DENIED === 1; anything else (timeout, position
      // unavailable) is treated as unavailable - both answer from an area.
      refuse(error.code === 1 ? "denied" : "unavailable");
      return true;
    };
    if (hostLocate) {
      awaitingHost.current = ask;
      askedFrom.current = near;
      hostLocate(refused);
      return;
    }
    requestCurrentPosition(
      (position) => {
        if (!ownsAsk()) return;
        setUpdate(null);
        answerLocation(position.coords.latitude, position.coords.longitude);
      },
      refused,
      held ? NEAR_ME_UPDATE_OPTIONS : NEAR_ME_LOCATION_OPTIONS,
    );
  }, [answerLocation, answerWithoutFix, askRef, beginAnswer, held, hostLocate, isOpen, near, showWait]);

  useEffect(() => {
    const ask = awaitingHost.current;
    if (ask === null) return;
    if (locating) {
      if (near === askedFrom.current) return;
      // The new place is known, but its pubs are not. The old answer would name the wrong ones.
      askedFrom.current = near;
      beginAnswer();
      awaitingHost.current = askRef.current;
      setUpdate(null);
      showWait("requesting");
      return;
    }
    awaitingHost.current = null;
    if (near && ask === askRef.current && isOpen()) {
      setUpdate(null);
      answerLocation(near.lat, near.lng);
    }
  }, [answerLocation, askRef, beginAnswer, isOpen, locating, near, showWait]);

  return { locate, awaitingHost, update };
}
