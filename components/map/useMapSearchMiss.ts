"use client";

import { useEffect, useRef, useState } from "react";

import { trackEvent } from "@/lib/analytics";

export const NO_RESULTS_MESSAGE = "Nothing matching that. Try a pub name or an area.";
export const UNREAD_SEARCH_SUBJECT = "every pub";
const NO_RESULTS_ANNOUNCE_DELAY_MS = 300;

/** Whether the open list had a row, other than a pub that the map's own filters can hide. */
export type MapSearchAnswer = (query: string, hasRow: boolean) => void;

/**
 * A typed search that settled with nothing to show. The empty line shows at
 * once. The live region speaks it, and analytics counts it, only once the
 * miss has held for a moment, and only once per query. A search that could not
 * read every pub list is not a miss: it says so, and analytics skips it.
 */
export function useMapSearchMiss({
  showPanel,
  trimmed,
  deferredTrimmed,
  querySettled,
  searchIndexLoading,
  hasResults,
  readFailed,
  hasRow,
  onAnswer,
}: {
  showPanel: boolean;
  trimmed: string;
  deferredTrimmed: string;
  querySettled: boolean;
  searchIndexLoading: boolean;
  hasResults: boolean;
  readFailed: boolean;
  hasRow: boolean;
  onAnswer?: MapSearchAnswer;
}): { showEmptyLine: boolean; liveAnnouncement: string } {
  const [announcedQuery, setAnnouncedQuery] = useState("");
  const lastAnnouncedQuery = useRef("");
  const answered = showPanel && trimmed.length > 0 && querySettled && !searchIndexLoading;
  const showEmptyLine = answered && !hasResults;

  useEffect(() => {
    if (answered && !readFailed) onAnswer?.(trimmed, hasRow);
  }, [answered, hasRow, onAnswer, readFailed, trimmed]);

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

  const message = readFailed ? `We couldn't check ${UNREAD_SEARCH_SUBJECT}.` : NO_RESULTS_MESSAGE;
  const liveAnnouncement = showEmptyLine && announcedQuery === miss ? message : "";
  return { showEmptyLine, liveAnnouncement };
}
