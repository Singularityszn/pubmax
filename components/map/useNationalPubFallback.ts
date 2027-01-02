import { useCallback, useEffect, useState } from "react";

import { NO_HOTEL_MATCHES, readHotelMatches, type HotelMatches } from "@/lib/hotels";
import type { UkBasePubSuggestion } from "@/lib/ukBasePubSearch";
import { reviewedBaseClub, reviewedClubs } from "@/lib/ukBaseClubs";
import { normaliseUkPlaceQuery } from "@/lib/ukPlaceSearch";
import { isNationalPubLinkId } from "@/lib/cityVenueIds";
import { formatSelectionHint } from "@/lib/mapSelectionHistory";
import { venueShareMapUrl } from "@/lib/venueMapUrl";
import { isMapPostcodeDistrict } from "@/lib/mapSearchRecovery";
import type { UkNationalPubHit } from "@/lib/ukNationalPubSearch.server";

export type NationalSuggestion = Pick<UkNationalPubHit, "id" | "name" | "address"> & { href: string };
const EMPTY: NationalSuggestion[] = [];

function mapLink(row: Pick<UkNationalPubHit, "id" | "name" | "address" | "lat" | "lng">): NationalSuggestion {
  return { id: row.id, name: row.name, address: row.address, href: venueShareMapUrl(row.id, formatSelectionHint(row.lat, row.lng)) };
}

// A town prefix can suppress the national request. The club directory is
// already on the map, so an exact name needs no second search or new request.
const clubNames = reviewedClubs.map((club) => ({ club, key: normaliseUkPlaceQuery(club.name) }));

export function includeExactClubs(rows: UkBasePubSuggestion[], query: string) {
  const local = rows.slice(0, 12);
  if (!query) return local;
  const key = normaliseUkPlaceQuery(query);
  const exact = clubNames.filter((entry) => entry.key === key);
  if (!exact.length) return local;
  // Keep in-place selection and distance when the club is already on screen.
  const clubs = exact.map(({ club }) => local.find((item) => item.id === club.id) ?? mapLink(club));
  return [...clubs, ...local.filter((item) => !clubs.some((club) => club.id === item.id))].slice(0, 12);
}

const usualOrder = ["local", "places", "base"] as const;
const townFirst = ["places", "local", "base"] as const;
const clubBeforeTown = ["local", "base", "places"] as const;

/** Use the same group order for the listbox, arrow keys and Enter. */
export function mapResultOrder(placesLead: boolean, query: string, first?: { id: string; name: string }) {
  if (placesLead) return townFirst;
  if (first && reviewedBaseClub(first.id) && normaliseUkPlaceQuery(first.name) === normaliseUkPlaceQuery(query)) {
    return clubBeforeTown;
  }
  return usualOrder;
}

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
    return [mapLink(row)];
  });
}

/** Only search outside the viewport after the local search has settled with no results. */
export function useNationalPubFallback(miss: string) {
  const query = miss.length >= 3 && !isMapPostcodeDistrict(miss) ? miss : "";
  const [answer, setAnswer] = useState<{ query: string; rows: NationalSuggestion[] | null; hotels?: HotelMatches } | null>(null);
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
        const body: unknown = response.ok ? await response.json() : null;
        if (!signal.aborted) setAnswer({ query, rows: suggestions(body), hotels: readHotelMatches(body) });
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
    hotels: current?.hotels ?? NO_HOTEL_MATCHES,
    loading: !!query && !current,
    failed: current?.rows === null,
    retry,
  };
}
