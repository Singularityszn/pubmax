import { useCallback, useRef, type RefObject } from "react";

import { currentCameraRequestToken, isLatestCameraRequest, nextCameraRequestToken } from "@/lib/cameraIntent";
import type { CityId } from "@/lib/cities";
import { haversineKm } from "@/lib/haversine";
import { requestCurrentPosition } from "@/lib/mapLocationExposure";
import { writeMapChosenArea } from "@/lib/mapChosenArea";
import { latchMapReaderLocationWatch, renewMapReaderLocationWatch } from "@/lib/mapReaderPosition";
import {
  NEAR_ME_LOCATION_OPTIONS, NEAR_ME_UPDATE_OPTIONS, nearMeLocationFailure, nearMeLocationMessage, nearMeUpdateMessage,
} from "@/lib/nearMeLocation";

type UserLocation = { lat: number; lng: number };
type NearMeMode = "tap" | "arrival" | "resume" | "update";
type LocationRefused = (error: Pick<GeolocationPositionError, "code">) => boolean;
type NearMeRequest = { requestToken: number; isCurrent: () => boolean; finish: () => void };
export type PendingNearMeRequest = NearMeRequest & { location: UserLocation } & (
  | { kind: "map"; mode: NearMeMode }
  | { kind: "crawl"; stopCount: number }
);

/** A page that already has the reader's place asks the device again. A first answer may be a recent position. */
function requestPosition(askAgain: boolean, onPosition: PositionCallback, onError: PositionErrorCallback): void {
  if (askAgain) renewMapReaderLocationWatch();
  requestCurrentPosition(onPosition, onError, askAgain ? NEAR_ME_UPDATE_OPTIONS : NEAR_ME_LOCATION_OPTIONS);
}

/** Two fixes this close are one place: a phone that lies still drifts by a few metres. */
const SAME_PLACE_KM = 0.025;

export function useNearMeRequests({
  cityId, stopCount, answeredLocation, invalidatePrivateCamera, setNearbyError, setNearbyLoading,
  setUserLocation, setNearbyRequestToken, setPendingNearMeRequest, openChooseAreaRef,
}: {
  cityId: CityId;
  stopCount: number;
  /** The place that the map's Near me pins answer for, or null when Near me is off. */
  answeredLocation: UserLocation | null;
  invalidatePrivateCamera: () => void;
  setNearbyError: (error: string | null) => void;
  setNearbyLoading: (loading: boolean) => void;
  setUserLocation: (location: UserLocation) => void;
  setNearbyRequestToken: (token: number) => void;
  setPendingNearMeRequest: (request: PendingNearMeRequest | null) => void;
  openChooseAreaRef: RefObject<(note?: string | null, openingFlow?: boolean) => void>;
}) {
  const activeRequest = useRef<NearMeRequest | null>(null);
  /** An earlier press already placed the reader, so the next one must ask the device again. */
  const placed = useRef(false);
  const beginRequest = useCallback((requestToken: number) => {
    const request: NearMeRequest = {
      requestToken,
      isCurrent: () => {
        if (activeRequest.current !== request) return false;
        if (isLatestCameraRequest(requestToken)) return true;
        request.finish();
        return false;
      },
      finish: () => {
        if (activeRequest.current !== request) return;
        activeRequest.current = null;
        setNearbyLoading(false);
        setPendingNearMeRequest(null);
      },
    };
    activeRequest.current = request;
    setPendingNearMeRequest(null);
    setNearbyError(null);
    setNearbyLoading(true);
    return request;
  }, [setNearbyError, setNearbyLoading, setPendingNearMeRequest]);

  const startNearbyCrawl = useCallback(() => {
    const request = beginRequest(nextCameraRequestToken());
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      request.finish();
      setNearbyError(nearMeLocationMessage("unsupported"));
      return;
    }
    requestPosition(placed.current, (position) => {
      if (!request.isCurrent()) return;
      const location = { lat: position.coords.latitude, lng: position.coords.longitude };
      placed.current = true;
      setUserLocation(location);
      latchMapReaderLocationWatch();
      invalidatePrivateCamera();
      setPendingNearMeRequest({ ...request, kind: "crawl", location, stopCount });
    }, (error) => {
      if (!request.isCurrent()) return;
      request.finish();
      setNearbyError(nearMeLocationMessage(nearMeLocationFailure(error)));
    });
  }, [stopCount, beginRequest, invalidatePrivateCamera, setNearbyError, setPendingNearMeRequest, setUserLocation]);

  const runNearMe = useCallback((mode: NearMeMode, refused?: LocationRefused) => {
    const request = beginRequest(mode === "resume" ? currentCameraRequestToken() : nextCameraRequestToken());
    const refuse = (message: string) => {
      if (mode === "resume") return;
      if (mode === "arrival") {
        openChooseAreaRef.current(message, true);
        return;
      }
      setNearbyError(message);
    };
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      request.finish();
      refuse(nearMeLocationMessage("unsupported"));
      return;
    }
    requestPosition(mode === "update" || (mode === "tap" && placed.current), (position) => {
      if (!request.isCurrent()) return;
      placed.current = true;
      const location = { lat: position.coords.latitude, lng: position.coords.longitude };
      if (mode === "update" && answeredLocation &&
        haversineKm([answeredLocation.lng, answeredLocation.lat], [location.lng, location.lat]) <= SAME_PLACE_KM) {
        setUserLocation(answeredLocation);
        request.finish();
        return;
      }
      setUserLocation(location);
      if (mode !== "resume") setNearbyRequestToken(request.requestToken);
      latchMapReaderLocationWatch();
      invalidatePrivateCamera();
      setPendingNearMeRequest({ ...request, kind: "map", location, mode });
      writeMapChosenArea({ cityId, label: "Near me", slug: "near-me", kind: "near-me" });
    }, (error) => {
      if (!request.isCurrent()) return;
      request.finish();
      if (refused?.(error)) return;
      refuse((answeredLocation ? nearMeUpdateMessage : nearMeLocationMessage)(nearMeLocationFailure(error)));
    });
  }, [answeredLocation, cityId, beginRequest, invalidatePrivateCamera, setNearbyError, setNearbyRequestToken, setPendingNearMeRequest, setUserLocation, openChooseAreaRef]);
  const showNearbyMap = useCallback(() => runNearMe("tap"), [runNearMe]);
  /** The open sheet's "Update location". A sheet closed during the wait stays closed. */
  const updateNearMe = useCallback((refused: LocationRefused) => runNearMe("update", refused), [runNearMe]);
  return { startNearbyCrawl, runNearMe, showNearbyMap, updateNearMe };
}
