import { useCallback, useEffect, useState } from "react";

import { isLateFoodOpenAt, normalizeLateFoodArea, type LateFoodApiResponse, type LateFoodTerminal } from "@/lib/lateFood";
import { useLiveClock } from "@/lib/useLiveClock";

const READ_LIMIT_MS = 8_000;
const CLOSING_CHECK_MS = 30_000;
const NONE: LateFoodTerminal[] = [];
const isOpen = (terminal: LateFoodTerminal, at: Date) => isLateFoodOpenAt(terminal.hours, at) !== false;

export type LateFoodRead = {
  /** Null until a read answers. An empty list is a real "none". */
  terminals: LateFoodTerminal[] | null;
  failed: boolean;
  pending: boolean;
  retry: () => void;
};

/**
 * The late food near this stop. We hold none outside our own late food areas, so those are not asked.
 * An answer belongs to the stop it was read for, and a place leaves it when it closes.
 */
export function useLateFood(
  nightArea: string | null | undefined,
  stopVenueId: string | null | undefined,
  from: { lat: number; lng: number } | null,
): LateFoodRead {
  const area = normalizeLateFoodArea(nightArea);
  const place = area && stopVenueId ? `${area}:${stopVenueId}` : null;
  const lat = from?.lat;
  const lng = from?.lng;
  const [answer, setAnswer] = useState<{ place: string; terminals: LateFoodTerminal[] | null } | null>(null);
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const now = useLiveClock(CLOSING_CHECK_MS, place !== null);

  const held = answer?.place === place ? answer?.terminals ?? null : null;
  const open = now && held ? held.filter((terminal) => isOpen(terminal, now)) : held;
  // A place that closes sends the list to be read again.
  const closed = held && open ? held.length - open.length : 0;
  const [seenClosed, setSeenClosed] = useState(0);
  if (closed !== seenClosed) {
    setSeenClosed(closed);
    if (closed > seenClosed) setAttempt(attempt + 1);
  }

  useEffect(() => {
    if (!area || !place) return;
    const params = new URLSearchParams({ area, limit: "3", at: new Date().toISOString() });
    if (lat !== undefined && lng !== undefined) {
      params.set("fromLat", String(lat));
      params.set("fromLng", String(lng));
    }
    let active = true;
    const controller = new AbortController();
    const settle = (terminals: LateFoodTerminal[] | null) => {
      if (!active) return;
      active = false;
      window.clearTimeout(limit);
      setPending(false);
      const at = new Date();
      // The list is read again when the pub's position arrives and when a place closes. A failure then keeps what still holds.
      setAnswer((last) => !terminals && last?.place === place && last.terminals &&
        (!last.terminals.length || last.terminals.some((terminal) => isOpen(terminal, at))) ? last : { place, terminals });
    };
    const limit = window.setTimeout(() => {
      settle(null);
      controller.abort();
    }, READ_LIMIT_MS);
    fetch(`/api/late-food?${params}`, { cache: "no-store", signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: LateFoodApiResponse | null) => settle(Array.isArray(body?.terminals) ? body.terminals : null))
      .catch(() => settle(null));
    return () => {
      active = false;
      window.clearTimeout(limit);
      controller.abort();
    };
  }, [area, place, attempt, lat, lng]);

  const retry = useCallback(() => {
    setPending(true);
    setAttempt((value) => value + 1);
  }, []);

  if (!area) return { terminals: NONE, failed: false, pending: false, retry };
  // A list whose places have all closed is no answer: others may be open.
  const terminals = held?.length && !open?.length ? null : open;
  return { terminals, failed: answer?.place === place && !held, pending, retry };
}
