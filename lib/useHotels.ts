"use client";

import { useCallback, useEffect, useState } from "react";

import { isHotel, NO_HOTEL_MATCHES, readHotelMatches, type Hotel, type HotelMatches } from "@/lib/hotels";

const PAUSE_MS = 250;
const LIMIT_MS = 4_000;
const MIN_QUERY = 3;
const ask = (params: Record<string, string>, signal: AbortSignal) =>
  fetch(`/api/map-search?${new URLSearchParams(params)}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(LIMIT_MS)]) });

/** Hotels for a typed name. Towns and pubs still answer when this read fails. */
export function useHotelMatches(typed: string) {
  const query = typed.length >= MIN_QUERY ? typed : "";
  const [answer, setAnswer] = useState<{ query: string; matches: HotelMatches | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const settle = (matches: HotelMatches | null) => { if (!controller.signal.aborted) setAnswer({ query, matches }); };
    const start = window.setTimeout(async () => {
      try {
        const response = await ask({ hotels: "1", q: query }, controller.signal);
        settle(response.ok ? readHotelMatches(await response.json()) : null);
      } catch {
        settle(null);
      }
    }, PAUSE_MS);
    return () => { window.clearTimeout(start); controller.abort(); };
  }, [attempt, query]);
  const retry = useCallback(() => { setAnswer(null); setAttempt((count) => count + 1); }, []);
  const current = query && answer?.query === query ? answer : null;
  return { matches: current?.matches ?? NO_HOTEL_MATCHES, loading: Boolean(query) && !current, failed: Boolean(current && !current.matches), retry };
}

/** The hotel a link names. */
export function useHotel(id: string) {
  const [state, setState] = useState<{ key: string; answer: Hotel | "unknown" | "failed" } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${id}:${attempt}`;
  useEffect(() => {
    const controller = new AbortController();
    const settle = (answer: Hotel | "unknown" | "failed") => { if (!controller.signal.aborted) setState({ key, answer }); };
    void ask({ hotel: id }, controller.signal).then(async (response) => {
      if (response.status === 404 || response.status === 400) return settle("unknown");
      const hotel = response.ok ? (await response.json() as { hotel?: unknown }).hotel : null;
      settle(isHotel(hotel) ? hotel : "failed");
    }).catch(() => settle("failed"));
    return () => controller.abort();
  }, [id, key]);
  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  return { answer: state?.key === key ? state.answer : null, retry };
}
