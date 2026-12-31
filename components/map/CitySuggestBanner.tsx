"use client";

import { requestCurrentPosition } from "@/lib/mapLocationExposure";
import "./citySuggestBanner.css";
import Link from "next/link";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { X } from "lucide-react";

import {
  getCity,
  type CityId,
} from "@/lib/cities";
import { writePreferredCity } from "@/lib/cityPreference";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import {
  dismissCitySuggest,
  getMapLocationControlAvailable,
  getMapLocationControlServerSnapshot,
  saveDataPreferred,
  subscribeMapLocationControl,
} from "@/lib/mapLocationPrompt";
import { NEAR_ME_LOCATION_OPTIONS, nearMeLocationFailure, nearMeLocationMessage } from "@/lib/nearMeLocation";
import { nearMePlace, OUTSIDE_MAP_COPY } from "@/lib/nearMePlace";
import { nearestEnabledCity } from "@/lib/nearestCity";
import type { LeaveMap } from "@/components/map/pubmap/useReplaceRouteQuestion";

type CitySuggestBannerProps = {
  cityId: CityId;
  leaveMap: LeaveMap;
  /** The map already shows the reader's own place, so there is nothing to ask. */
  readerInView?: boolean;
  onLocationFound?: (location: { lat: number; lng: number }) => void;
};

/**
 * Opt-in geolocation city nudge. Does NOT call getCurrentPosition on mount —
 * the viewer taps "Near me?" first. Honours Save-Data and a session dismiss.
 * Outside our cities the map takes the location and moves there by itself.
 * The reader's point never goes into a link. A failed request says why.
 * Kept below the CitySwitcher dropdown in z-order so city picks stay tappable.
 */
export default function CitySuggestBanner({
  cityId,
  leaveMap,
  readerInView = false,
  onLocationFound,
}: CitySuggestBannerProps) {
  const visible = useSyncExternalStore(
    subscribeMapLocationControl,
    getMapLocationControlAvailable,
    getMapLocationControlServerSnapshot,
  );
  const [suggested, setSuggested] = useState<CityId | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [locatedHere, setLocatedHere] = useState(false);
  const checkGen = useRef(0);

  const dismiss = useCallback(() => {
    dismissCitySuggest();
    setSuggested(null);
  }, []);

  const checkNearby = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
    if (saveDataPreferred()) return;

    const gen = ++checkGen.current;
    setChecking(true);
    setSuggested(null);
    setLocatedHere(false);
    setProblem(null);

    requestCurrentPosition(
      (pos) => {
        if (gen !== checkGen.current) return;
        const location = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        setChecking(false);
        const nearestCity = nearestEnabledCity(location.lat, location.lng);
        if (nearestCity && nearestCity !== cityId) {
          setSuggested(nearestCity);
          return;
        }
        if (!nearestCity && nearMePlace(location) === "outside-map") {
          setProblem(OUTSIDE_MAP_COPY);
          return;
        }
        setLocatedHere(true);
        onLocationFound?.(location);
      },
      (error) => {
        if (gen !== checkGen.current) return;
        setChecking(false);
        setProblem(nearMeLocationMessage(nearMeLocationFailure(error)));
      },
      NEAR_ME_LOCATION_OPTIONS,
    );
  }, [cityId, onLocationFound]);

  const answering = checking || locatedHere || problem !== null || suggested !== null;
  if (!visible || (readerInView && !answering)) {
    return null;
  }

  if (suggested && suggested !== cityId) {
    const city = getCity(suggested);
    const href = cityMapShareUrl(suggested);

    return (
      <div className="citySuggestBanner" role="status" aria-live="polite">
        <p className="citySuggestBannerCopy">
          Looks like you&apos;re in {city.displayName}. Switch map?
        </p>
        <Link<string>
          href={href}
          prefetch={false}
          className="citySuggestBannerSwitch"
          onNavigate={(event) => {
            event.preventDefault();
            leaveMap(city.displayName, () => {
              writePreferredCity(suggested);
              window.location.assign(href);
            });
          }}
        >
          Switch
        </Link>
        <button
          type="button"
          className="citySuggestBannerDismiss"
          aria-label="Dismiss city suggestion"
          onClick={dismiss}
        >
          <X size={ICON_SIZE.control} aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div className="citySuggestBanner" role="status">
      <p className="citySuggestBannerCopy">
        {checking
          ? "Finding pubs near you…"
          : locatedHere
            ? "Showing pubs near you"
            : problem ?? "Visiting another city?"}
      </p>
      <button
        type="button"
        className="citySuggestBannerSwitch"
        disabled={checking}
        onClick={checkNearby}
      >
        {checking ? "Checking…" : locatedHere ? "Refresh" : problem ? "Try again" : "Near me?"}
      </button>
      <button
        type="button"
        className="citySuggestBannerDismiss"
        aria-label="Dismiss city suggestion"
        onClick={dismiss}
      >
        <X size={ICON_SIZE.control} aria-hidden="true" />
      </button>
    </div>
  );
}
