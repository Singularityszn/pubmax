"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { CityId } from "@/lib/cities";
import type { MapSearchIndex } from "@/lib/mapSearchIndex";
import { isCompleteMapSearchIndex, loadMapSearchIndex } from "@/lib/mapSearchIndexLoader";
import type { Venue } from "@/lib/venues";

const RECHECK_INTERVAL_MS = 2_000;

export function useMapSearchIndex(cityId: CityId, venues: Venue[], overlay: boolean, panelEnabled: boolean) {
  const [searchIndex, setSearchIndex] = useState<MapSearchIndex | null>(null);
  const [venueIndexLoading, setLoading] = useState(overlay);
  const [indexUnread, setUnread] = useState(false);
  const pending = useRef(false);
  const complete = useRef(false);
  const nextCheck = useRef(0);
  const [deferredCheck, setDeferredCheck] = useState<number | null>(null);

  const ensureSearchIndex = useCallback((trigger?: "typing") => {
    if (complete.current || pending.current) return;
    if (trigger === "typing" && nextCheck.current > performance.now()) {
      setDeferredCheck(nextCheck.current);
      return;
    }
    setDeferredCheck(null);
    pending.current = true;
    setLoading(true);
    const typingAfter = trigger === "typing" ? searchIndex : null;
    void loadMapSearchIndex({ currentCityId: cityId, currentVenues: venues, typingAfter })
      .then((index) => {
        complete.current = isCompleteMapSearchIndex(index);
        // The loader returns the same partial index only after the follow-up
        // request also failed. A single lost request never delays the next key.
        nextCheck.current = index === typingAfter ? performance.now() + RECHECK_INTERVAL_MS : 0;
        setUnread(!complete.current);
        setSearchIndex(index);
      })
      .catch(() => setUnread(true))
      .finally(() => {
        pending.current = false;
        setLoading(false);
      });
  }, [cityId, venues, searchIndex]);

  useEffect(() => {
    if (overlay && !searchIndex) ensureSearchIndex();
  }, [overlay, searchIndex, ensureSearchIndex]);

  useEffect(() => {
    if (!panelEnabled || !indexUnread) return;
    const reconnect = () => ensureSearchIndex();
    window.addEventListener("online", reconnect);
    // Only queued input needs a trailing check. The browser can regain a
    // connection without firing online, even while onLine still says false.
    const timer = deferredCheck === null ? undefined : window.setTimeout(
      () => ensureSearchIndex("typing"), Math.max(0, deferredCheck - performance.now()),
    );
    return () => {
      window.removeEventListener("online", reconnect);
      window.clearTimeout(timer);
    };
  }, [panelEnabled, indexUnread, deferredCheck, ensureSearchIndex]);

  return { searchIndex, venueIndexLoading, indexUnread, ensureSearchIndex };
}
