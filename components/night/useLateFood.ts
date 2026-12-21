import { useCallback, useEffect, useState } from "react";

import { isLateFoodOpenAt, normalizeLateFoodArea, type LateFoodApiResponse, type LateFoodTerminal } from "@/lib/lateFood";

const READ_LIMIT_MS = 8_000;
const NONE: LateFoodTerminal[] = [];

export function lateFoodHasClosed(terminal: LateFoodTerminal, now: Date | null): boolean {
  return now !== null && isLateFoodOpenAt(terminal.hours, now) === false;
}

export type LateFoodRead = {
  /** Null until a read answers. An empty list is a real "none". */
  terminals: LateFoodTerminal[] | null;
  failed: boolean;
  /** Clears the answer and asks again. */
  retry: () => void;
};

/**
 * The late food near this stop. We hold none outside our own late food areas, so those are not asked.
 * An answer belongs to the stop it was read for. Once a list shows, its places keep their order.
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
  const [attempt, setAttempt] = useState(0);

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
      // The list is read again when the pub's position arrives. The places that already show stay where they are.
      setAnswer((last) => {
        const shown = last?.place === place ? last.terminals : null;
        if (!shown) return { place, terminals };
        return { place, terminals: terminals ? keepOrder(shown, terminals) : shown };
      });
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
    setAnswer(null);
    setAttempt((value) => value + 1);
  }, []);

  if (!area) return { terminals: NONE, failed: false, retry };
  const held = answer?.place === place ? answer : null;
  return { terminals: held?.terminals ?? null, failed: held !== null && held.terminals === null, retry };
}

function keepOrder(shown: LateFoodTerminal[], read: LateFoodTerminal[]): LateFoodTerminal[] {
  return [
    ...shown.map((terminal) => read.find(({ id }) => id === terminal.id) ?? terminal),
    ...read.filter(({ id }) => !shown.some((terminal) => terminal.id === id)),
  ];
}
