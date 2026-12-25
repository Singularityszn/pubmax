"use client";

import { useEffect, useRef, useState } from "react";

import { trackEvent } from "@/lib/analytics";

export const UNREAD_SEARCH_SUBJECT = "every pub";
const NO_RESULTS_ANNOUNCE_DELAY_MS = 300;

/**
 * A typed search that settled with nothing to show. The empty line shows at
 * once. The live region speaks it, and analytics counts it, only once the
 * miss has held for a moment, and only once per query. A search that could not
 * read every pub list is not a miss: it says so, and analytics skips it.
 */
export function useMapSearchMiss({
  pints,
  showPanel,
  trimmed,
  deferredTrimmed,
  querySettled,
  searchIndexLoading,
  hasResults,
  readFailed,
}: {
  pints: boolean;
  showPanel: boolean;
  trimmed: string;
  deferredTrimmed: string;
  querySettled: boolean;
  searchIndexLoading: boolean;
  hasResults: boolean;
  readFailed: boolean;
}) {
  const [announcedQuery, setAnnouncedQuery] = useState("");
  const lastAnnouncedQuery = useRef("");
  const showEmptyLine =
    showPanel &&
    trimmed.length > 0 &&
    querySettled &&
    !searchIndexLoading &&
    !hasResults;

  const miss = `${readFailed ? "unread" : "none"}:${deferredTrimmed.toLocaleLowerCase()}`;

  useEffect(() => {
    if (!showEmptyLine) {
      if (trimmed.length === 0 || hasResults) lastAnnouncedQuery.current = "";
      return;
    }

    if (lastAnnouncedQuery.current === miss) return;

    const timer = window.setTimeout(() => {
      lastAnnouncedQuery.current = miss;
      setAnnouncedQuery(miss);
      // Fixed-schema, zero-property event: raw search text never enters telemetry.
      if (!readFailed) trackEvent("map_search_no_results");
    }, NO_RESULTS_ANNOUNCE_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [hasResults, miss, readFailed, showEmptyLine, trimmed.length]);

  const missText = pints ? "Nothing matching that. Try a pub, an area or a drink." : "Nothing matching that. Try a pub name or an area.";
  const message = readFailed ? `We couldn't check ${UNREAD_SEARCH_SUBJECT}.` : missText;
  const liveAnnouncement = showEmptyLine && announcedQuery === miss ? message : "";
  return { showEmptyLine, liveAnnouncement, message };
}
