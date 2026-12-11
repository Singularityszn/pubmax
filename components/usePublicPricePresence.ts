"use client";

import { useEffect, useMemo, useState } from "react";
import { discardBody } from "@/lib/responseBody";
import { MAX_PUBLIC_PRICE_VENUES, type PublicPricePresence } from "@/lib/publicPricePresence";

async function requestPresence(batch: readonly string[], signal: AbortSignal): Promise<Map<string, PublicPricePresence>> {
  try {
    const params = new URLSearchParams({ scope: "public-price-presence" });
    batch.forEach((id) => params.append("venueId", id));
    const response = await fetch(`/api/price-submit?${params}`, { signal, cache: "no-store" });
    if (!response.ok) { discardBody(response); return new Map(); }
    const body = await response.json();
    if (!body?.presence || body.degraded) return new Map();
    return new Map(batch.map((id) => [id, body.presence[id] === "absent" || body.presence[id] === "present" ? body.presence[id] : "unknown"]));
  } catch {
    return new Map();
  }
}

export function usePublicPricePresence(
  venueIds: readonly string[],
  refreshKey: unknown,
): { presence: ReadonlyMap<string, PublicPricePresence>; loading: boolean } {
  const [read, setRead] = useState<{ venueIds: readonly string[]; refreshKey: unknown; values: Map<string, PublicPricePresence>; loading: boolean } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    if (!venueIds.length) return () => controller.abort();
    void (async () => {
      for (let start = 0; start < venueIds.length && !controller.signal.aborted; start += MAX_PUBLIC_PRICE_VENUES) {
        const batch = venueIds.slice(start, start + MAX_PUBLIC_PRICE_VENUES);
        try {
          const values = await requestPresence(batch, controller.signal);
          if (controller.signal.aborted) return;
          setRead((current) => ({ venueIds, refreshKey, values: new Map([
            ...(current?.venueIds === venueIds && current.refreshKey === refreshKey ? current.values : []), ...values,
          ]), loading: true }));
        } catch {
          if (controller.signal.aborted) return;
        }
      }
      if (!controller.signal.aborted) {
        setRead((current) => current?.venueIds === venueIds && current.refreshKey === refreshKey
          ? { ...current, loading: false }
          : { venueIds, refreshKey, values: new Map(), loading: false });
      }
    })();
    return () => controller.abort();
  }, [venueIds, refreshKey]);
  return useMemo(() => {
    const matches = read?.venueIds === venueIds && read.refreshKey === refreshKey;
    return {
      presence: matches ? read.values : new Map(),
      loading: venueIds.length > 0 && (!matches || read.loading),
    };
  }, [read, venueIds, refreshKey]);
}

