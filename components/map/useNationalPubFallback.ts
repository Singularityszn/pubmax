import { useCallback, useEffect, useState } from "react";

import { isNationalPubLinkId } from "@/lib/cityVenueIds";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import { venueShareMapUrl } from "@/lib/venueMapUrl";
import { isMapPostcodeDistrict } from "@/lib/mapSearchRecovery";
import type { UkNationalPubHit } from "@/lib/ukNationalPubSearch.server";

export type NationalSuggestion = Pick<UkNationalPubHit, "id" | "name" | "address"> & { href: string };
const EMPTY: NationalSuggestion[] = [];

/** Null when the search did not run, which is not the same as no match. */
function suggestions(data: unknown): NationalSuggestion[] | null {
  if (!data || typeof data !== "object" || !("nationalPubs" in data) || !Array.isArray(data.nationalPubs)) return null;
  if ("nationalStatus" in data && data.nationalStatus === "degraded") return null;
  return data.nationalPubs.slice(0, 8).flatMap((row: UkNationalPubHit | null) => {
    if (!row || typeof row.id !== "string" || !isNationalPubLinkId(row.id) ||
        typeof row.name !== "string" || !row.name.trim() || typeof row.address !== "string" ||
        !Number.isFinite(row.lat) || !Number.isFinite(row.lng) ||
        Math.abs(row.lat) > 90 || Math.abs(row.lng) > 180) return [];
    // A deep link restores the complete pub from its cell. The search response
    // intentionally has no venue kind, prices or other pub details.
    return [{ id: row.id, name: row.name, address: row.address, href: venueShareMapUrl(row.id, formatSelectionHint(row.lat, row.lng)) }];
  });
}

/** Only search outside the viewport after the local search has settled with no results. */
export function useNationalPubFallback(miss: string) {
  const query = miss.length >= 3 && !isMapPostcodeDistrict(miss) ? miss : "";
  const [answer, setAnswer] = useState<{ query: string; rows: NationalSuggestion[] | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timeout: number | undefined;
    const start = window.setTimeout(async () => {
      timeout = window.setTimeout(() => {
        controller.abort();
        setAnswer({ query, rows: null });
      }, 4000);
      try {
        const response = await fetch(`/api/map-search?q=${encodeURIComponent(query)}`, { signal });
        const rows = response.ok ? suggestions(await response.json()) : null;
        if (!signal.aborted) setAnswer({ query, rows });
      } catch {
        if (!signal.aborted) setAnswer({ query, rows: null });
      } finally {
        window.clearTimeout(timeout);
      }
    }, 250);
    return () => {
      window.clearTimeout(start);
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt, query]);
  const retry = useCallback(() => {
    setAnswer(null);
    setAttempt((value) => value + 1);
  }, []);
  const current = query && answer?.query === query ? answer : null;
  return {
    rows: current?.rows ?? EMPTY,
    loading: !!query && !current,
    failed: current?.rows === null,
    retry,
  };
}
