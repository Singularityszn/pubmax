"use client";

// Selected venue → viewer travel summary. Walking is instant and city-agnostic;
// TfL is London-only, abortable, and fail-soft.

import { useCallback, useEffect, useMemo, useState } from "react";

import { formatJourneySummary } from "@/lib/formatJourney";
import { coarsenViewerPoint } from "@/lib/geo";
import { walkLabel as formatWalkLabel, walkMinutes as estimateWalkMinutes } from "@/lib/tonight";
import {
  optimalJourney,
  type JourneyPoint,
  type VenueJourney,
  parseJourneys,
} from "@/lib/venueJourney";

type VenueJourneyStatus = "idle" | "loading" | "ready" | "empty" | "error";

export type VenueJourneyResult = {
  walkMinutes: number | null;
  walkLabel: string | null;
  journeys: VenueJourney[];
  status: VenueJourneyStatus;
  bestSummary: string | null;
  retry: () => void;
};

type FetchState = {
  key: string;
  journeys: VenueJourney[];
  status: VenueJourneyStatus;
};

const EMPTY_JOURNEYS: VenueJourney[] = [];
const INITIAL_STATE: FetchState = {
  key: "",
  journeys: EMPTY_JOURNEYS,
  status: "idle",
};

function requestKey(
  user: JourneyPoint | null,
  venue: JourneyPoint | null,
  enabled: boolean,
): string {
  if (
    !enabled ||
    !user ||
    !venue ||
    !Number.isFinite(user.lat) ||
    !Number.isFinite(user.lng) ||
    !Number.isFinite(venue.lat) ||
    !Number.isFinite(venue.lng)
  ) {
    return "";
  }
  const roundedUser = coarsenViewerPoint(user);
  const roundedVenue = coarsenViewerPoint(venue);
  return `${roundedUser.lat},${roundedUser.lng}:${roundedVenue.lat},${roundedVenue.lng}`;
}

export function useVenueJourney(
  user: JourneyPoint | null,
  venue: JourneyPoint | null,
  enabled: boolean,
): VenueJourneyResult {
  const userLat = user?.lat;
  const userLng = user?.lng;
  const venueLat = venue?.lat;
  const venueLng = venue?.lng;
  const estimatedMinutes = useMemo(
    () => estimateWalkMinutes(user, venue),
    [user, venue],
  );
  const estimatedLabel = formatWalkLabel(estimatedMinutes);
  const key = requestKey(user, venue, enabled);
  const [fetchState, setFetchState] = useState<FetchState>(INITIAL_STATE);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const retry = useCallback(() => setRetryAttempt((attempt) => attempt + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const defer = (update: () => void) => {
      void Promise.resolve().then(() => {
        if (!controller.signal.aborted) update();
      });
    };

    if (
      !key ||
      userLat === undefined ||
      userLng === undefined ||
      venueLat === undefined ||
      venueLng === undefined
    ) {
      defer(() => setFetchState(INITIAL_STATE));
      return () => controller.abort();
    }

    defer(() =>
      setFetchState({
        key,
        journeys: EMPTY_JOURNEYS,
        status: "loading",
      }),
    );

    const roundedUser = coarsenViewerPoint({ lat: userLat, lng: userLng });
    const roundedVenue = coarsenViewerPoint({ lat: venueLat, lng: venueLng });

    // Viewer coordinates are private request data: keep them out of URLs,
    // browser history, proxy logs, and shared CDN caches. Public venue-to-venue
    // crawl requests continue to use the cacheable GET contract.
    void fetch("/api/citymcp/journey", {
      method: "POST",
      signal: controller.signal,
      cache: "no-store",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        fromLat: roundedUser.lat,
        fromLng: roundedUser.lng,
        toLat: roundedVenue.lat,
        toLng: roundedVenue.lng,
        limit: 3,
      }),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Journey request failed (${response.status})`);
        return (await response.json()) as unknown;
      })
      .then((body) => {
        if (controller.signal.aborted) return;
        const record =
          body && typeof body === "object" ? (body as Record<string, unknown>) : null;
        const journeys = parseJourneys(record?.journeys);
        const hasError = typeof record?.error === "string" && record.error.trim().length > 0;
        defer(() =>
          setFetchState({
            key,
            journeys,
            status: journeys.length > 0 ? "ready" : hasError ? "error" : "empty",
          }),
        );
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        defer(() =>
          setFetchState({
            key,
            journeys: EMPTY_JOURNEYS,
            status: "error",
          }),
        );
      });

    return () => controller.abort();
  }, [key, retryAttempt, userLat, userLng, venueLat, venueLng]);

  const currentState =
    key.length === 0
      ? INITIAL_STATE
      : fetchState.key === key
        ? fetchState
        : { key, journeys: EMPTY_JOURNEYS, status: "loading" as const };
  const best = optimalJourney(currentState.journeys);

  return {
    walkMinutes: estimatedMinutes,
    walkLabel: estimatedLabel,
    journeys: currentState.journeys,
    status: currentState.status,
    bestSummary: best ? formatJourneySummary(best) : null,
    retry,
  };
}
