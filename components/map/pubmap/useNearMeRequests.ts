import { useCallback, useEffect, useRef, type RefObject } from "react";
import { useRouter } from "next/navigation";

import type { ReplaceRoute } from "@/components/map/pubmap/useReplaceRouteQuestion";
import { currentCameraRequestToken, isLatestCameraRequest, nextCameraRequestToken } from "@/lib/cameraIntent";
import { getCity, type CityId } from "@/lib/cities";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { writeMapChosenArea } from "@/lib/mapChosenArea";
import { latchMapReaderLocationWatch } from "@/lib/mapReaderPosition";
import {
  isSamePlace, nearMeLocationFailure, nearMeLocationMessage, nearMeUpdateMessage, requestNearMePosition, type NearMeFix,
} from "@/lib/nearMeLocation";
import { nearMePlace, OUTSIDE_MAP_COPY } from "@/lib/nearMePlace";
import { isMobileViewport } from "@/lib/usePhoneLayout";
import { initialFilters } from "@/lib/venues";

type UserLocation = { lat: number; lng: number };
type NearMeMode = "tap" | "arrival" | "resume" | "update";
type LocationRefused = (error: Pick<GeolocationPositionError, "code">) => boolean;
type NearMeRequest = { requestToken: number; isCurrent: () => boolean; finish: () => void };
export type PendingNearMeRequest = NearMeRequest & { location: UserLocation } & (
  | { kind: "map"; mode: NearMeMode }
  | { kind: "crawl"; stopCount: number }
);

/** A reader in another of our cities goes to that city's map. It answers the same request from this fix, once, and never asks again. */
let carriedFix: { cityId: CityId; fix: NearMeFix; crawlStops: number | null } | null = null;

/**
 * A page that fails to load makes the browser open it again, and the fix is lost with the old page.
 * This tab keeps which city it was going to, never the place, so that the new page can say so.
 */
const TRIP_KEY = "pubmaxx:near-me-trip:v1";
const TRIP_LASTS_MS = 60_000;
function noteTrip(cityId: CityId, crawl: boolean) {
  try { sessionStorage.setItem(TRIP_KEY, JSON.stringify({ cityId, crawl, at: Date.now() })); } catch { /* the page then opens without the words */ }
}
function takeTrip(): { cityId?: unknown; crawl?: unknown; at?: unknown } | null {
  try {
    const kept = sessionStorage.getItem(TRIP_KEY);
    sessionStorage.removeItem(TRIP_KEY);
    return kept ? JSON.parse(kept) : null;
  } catch { return null; }
}

export function useNearMeRequests({
  cityId, stopCount, answeredLocation, invalidatePrivateCamera, setNearbyError, setNearbyLoading,
  setUserLocation, setNearbyRequestToken, setPendingNearMeRequest, openChooseAreaRef, openPlanning, replaceRoute,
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
  /** The planner holds "Plan a route near me" and the words beside it. */
  openPlanning: () => void;
  replaceRoute: ReplaceRoute;
}) {
  const router = useRouter();
  const activeRequest = useRef<NearMeRequest | null>(null);
  /** The last answer. An earlier press already placed the reader, so the next one must ask the device again. */
  const answered = useRef<NearMeFix | null>(null);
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
    carriedFix = null;
    setPendingNearMeRequest(null);
    setNearbyError(null);
    setNearbyLoading(true);
    return request;
  }, [setNearbyError, setNearbyLoading, setPendingNearMeRequest]);

  /** True when this map cannot answer from `fix`: another city's map does, or the reader is outside the map. */
  const answeredElsewhere = useCallback((fix: NearMeFix, request: NearMeRequest, refuse: (message: string) => void,
    { tapped = true, crawlStops = null }: { tapped?: boolean; crawlStops?: number | null } = {}) => {
    const place = nearMePlace(fix);
    if (place === cityId || place === "uncovered") return false;
    if (!tapped) {
      // A map that only opens again never sends its reader to another one.
      request.finish();
      return true;
    }
    if (place === "outside-map") {
      request.finish();
      refuse(OUTSIDE_MAP_COPY);
      return true;
    }
    const go = () => {
      carriedFix = { cityId: place, fix, crawlStops };
      noteTrip(place, crawlStops !== null);
      router.push<string>(cityAwareMapPath(place, crawlStops === null || crawlStops === initialFilters.stopCount ? null : `stops=${crawlStops}`));
    };
    // The stops of this city do not go along, so a map of another city replaces them too.
    if (replaceRoute(crawlStops === null ? `The ${getCity(place).displayName} map` : "A route near you", [], go)) request.finish();
    return true;
  }, [cityId, replaceRoute, router]);

  const crawlFrom = useCallback((fix: NearMeFix, stops: number, request: NearMeRequest) => {
    const location = { lat: fix.lat, lng: fix.lng };
    answered.current = fix;
    setUserLocation(location);
    latchMapReaderLocationWatch();
    invalidatePrivateCamera();
    setPendingNearMeRequest({ ...request, kind: "crawl", location, stopCount: stops });
  }, [invalidatePrivateCamera, setPendingNearMeRequest, setUserLocation]);

  const startNearbyCrawl = useCallback(() => {
    const request = beginRequest(nextCameraRequestToken());
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      request.finish();
      setNearbyError(nearMeLocationMessage("unsupported"));
      return;
    }
    requestNearMePosition(answered.current, (fix) => {
      if (!request.isCurrent() || answeredElsewhere(fix, request, setNearbyError, { crawlStops: stopCount })) return;
      crawlFrom(fix, stopCount, request);
    }, (error) => {
      if (!request.isCurrent()) return;
      request.finish();
      setNearbyError(nearMeLocationMessage(nearMeLocationFailure(error)));
    });
  }, [stopCount, answeredElsewhere, beginRequest, crawlFrom, setNearbyError]);

  const answerFrom = useCallback((fix: NearMeFix, mode: NearMeMode, request: NearMeRequest) => {
    answered.current = fix;
    const location = { lat: fix.lat, lng: fix.lng };
    if (mode === "update" && answeredLocation && isSamePlace(answeredLocation, location)) {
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
  }, [answeredLocation, cityId, invalidatePrivateCamera, setNearbyRequestToken, setPendingNearMeRequest, setUserLocation]);

  useEffect(() => {
    const carried = carriedFix;
    carriedFix = null;
    const trip = takeTrip();
    if (carried?.cityId !== cityId) {
      if (trip?.cityId === cityId && Date.now() - Number(trip.at) < TRIP_LASTS_MS) {
        const button = trip.crawl ? "Plan a route near me" : isMobileViewport() ? "Near me" : "Use my location";
        setNearbyError(`${getCity(cityId).displayName} didn’t load. Tap “${button}” again.`);
        if (trip.crawl) openPlanning();
      }
      return;
    }
    const request = beginRequest(nextCameraRequestToken());
    if (carried.crawlStops === null) answerFrom(carried.fix, "tap", request);
    else crawlFrom(carried.fix, carried.crawlStops, request);
  }, [answerFrom, beginRequest, cityId, crawlFrom, openPlanning, setNearbyError]);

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
    const last = answered.current ?? (mode === "update" && answeredLocation ? { ...answeredLocation, at: 0 } : null);
    requestNearMePosition(mode === "update" || mode === "tap" ? last : null, (fix) => {
      if (!request.isCurrent() || answeredElsewhere(fix, request, refuse, { tapped: mode !== "resume" })) return;
      answerFrom(fix, mode, request);
    }, (error) => {
      if (!request.isCurrent()) return;
      request.finish();
      if (refused?.(error)) return;
      refuse((answeredLocation ? nearMeUpdateMessage : nearMeLocationMessage)(nearMeLocationFailure(error)));
    });
  }, [answerFrom, answeredElsewhere, answeredLocation, beginRequest, setNearbyError, openChooseAreaRef]);
  const showNearbyMap = useCallback(() => runNearMe("tap"), [runNearMe]);
  /** The open sheet's "Update location". A sheet closed during the wait stays closed. */
  const updateNearMe = useCallback((refused: LocationRefused) => runNearMe("update", refused), [runNearMe]);
  return { startNearbyCrawl, runNearMe, showNearbyMap, updateNearMe };
}
