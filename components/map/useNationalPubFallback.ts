import { useEffect, useState } from "react";

import { isMapPostcodeQuery } from "@/lib/mapSearchRecovery";
import type { UkNationalPubHit } from "@/lib/ukNationalPubSearch.server";

export type NationalSuggestion = Pick<UkNationalPubHit, "id" | "name" | "address"> & { href: string };
const EMPTY: NationalSuggestion[] = [];

function suggestions(data: unknown): NationalSuggestion[] {
  if (!data || typeof data !== "object" || !("nationalPubs" in data) || !Array.isArray(data.nationalPubs)) return EMPTY;
  return data.nationalPubs.slice(0, 8).flatMap((row: UkNationalPubHit | null) => {
    if (!row || typeof row.id !== "string" || !/^venue-uk-[nwr]\d+$/.test(row.id) ||
        typeof row.name !== "string" || !row.name.trim() || typeof row.address !== "string" ||
        !Number.isFinite(row.lat) || !Number.isFinite(row.lng) ||
        Math.abs(row.lat) > 90 || Math.abs(row.lng) > 180) return [];
    // A deep link restores the complete pub from its cell. The search response
    // intentionally has no venue kind, prices or other pub details.
    return [{ id: row.id, name: row.name, address: row.address, href: `/map?sel=${row.id}&at=${row.lat},${row.lng}` }];
  });
}

/** Only search outside the viewport after the local search has settled with no results. */
export function useNationalPubFallback(miss: string) {
  const query = miss.length >= 3 && !isMapPostcodeQuery(miss) ? miss : "";
  const [answer, setAnswer] = useState<{ query: string; rows: NationalSuggestion[] } | null>(null);
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timeout: number | undefined;
    const start = window.setTimeout(async () => {
      timeout = window.setTimeout(() => {
        controller.abort();
        setAnswer({ query, rows: EMPTY });
      }, 4000);
      try {
        const response = await fetch(`/api/map-search?q=${encodeURIComponent(query)}`, { signal });
        const rows = response.ok ? suggestions(await response.json()) : EMPTY;
        if (!signal.aborted) setAnswer({ query, rows });
      } catch {
        if (!signal.aborted) setAnswer({ query, rows: EMPTY });
      } finally {
        window.clearTimeout(timeout);
      }
    }, 250);
    return () => {
      window.clearTimeout(start);
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [query]);
  return {
    rows: query && answer?.query === query ? answer.rows : EMPTY,
    loading: !!query && answer?.query !== query,
  };
}
