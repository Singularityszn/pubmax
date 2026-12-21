import { useCallback, useEffect, useState } from "react";

import { normalizeLateFoodArea, type LateFoodApiResponse, type LateFoodTerminal } from "@/lib/lateFood";

const READ_LIMIT_MS = 8_000;
const NONE: LateFoodTerminal[] = [];

export type LateFoodRead = {
  /** Null until a read answers. An empty list is a real "none". */
  terminals: LateFoodTerminal[] | null;
  failed: boolean;
  pending: boolean;
  retry: () => void;
};

/** The late food near the last stop. We hold none outside our own late food areas, so those are not asked. */
export function useLateFood(nightArea: string | null | undefined, from: { lat: number; lng: number } | null): LateFoodRead {
  const area = normalizeLateFoodArea(nightArea);
  const lat = from?.lat;
  const lng = from?.lng;
  const [answer, setAnswer] = useState<{ area: string; terminals: LateFoodTerminal[] | null } | null>(null);
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!area) return;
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
      // The list is read again when the pub's position arrives. A failure then keeps the list we have.
      setAnswer((held) => (!terminals && held?.area === area && held.terminals ? held : { area, terminals }));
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
  }, [area, attempt, lat, lng]);

  const retry = useCallback(() => {
    setPending(true);
    setAttempt((value) => value + 1);
  }, []);

  if (!area) return { terminals: NONE, failed: false, pending: false, retry };
  const current = answer?.area === area ? answer : null;
  return { terminals: current?.terminals ?? null, failed: current?.terminals === null, pending, retry };
}
