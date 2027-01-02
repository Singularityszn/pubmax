// The ONE request-time listing-provider lane.
//
// A provider supplies its env var, the URL it builds and the normaliser that
// reads the answer. Everything else - reading the key at call time (never at
// import, never logged), the 3s timeout, the per (city x window) memo, draining
// a non-2xx body before throwing - is policy and lives here.

import {
  EVENT_DROP_REASONS,
  cityGeo,
  type EventDropCounts,
} from "@/lib/whatson/eventNormalise.mjs";
import type { EventsProvider, EventsProviderContext, ProviderListings } from "@/lib/events/provider";
import { log } from "@/lib/log";
import { londonServiceDayBounds, type WhatsOnRow } from "@/lib/whatsOn";

// A reader waits on this lane while the stored listings are ready, and the
// browser gives up on /api/out at 8 s, so a hung upstream must fail well before.
const REQUEST_TIMEOUT_MS = 3_000;
const CACHE_TTL_MS = 5 * 60 * 1000;
// The three /out day windows, on both sides of the 04:00 London rollover.
const MAX_CACHED_WINDOWS = 6;

type LiveProviderWindow = { startIso: string; endIso: string };

type LiveProviderGeo = { lat: number; lng: number; radiusMiles: number };

export type LiveProviderDescriptor = {
  /** Attribution / report name. Also the log tag. */
  name: string;
  /** Env var holding this provider's key. Read at CALL time, never logged. */
  envVar: string;
  /** Human label for the thrown error on a non-2xx answer. */
  upstreamLabel: string;
  buildUrl(input: { key: string; geo: LiveProviderGeo; window: LiveProviderWindow }): URL;
  normalise(
    payload: unknown,
    opts: { observedAt: string },
  ): { rows: WhatsOnRow[]; dropped?: EventDropCounts; withdrawnIds: string[] };
};

type CacheEntry = ProviderListings & { at: number };

export type LiveEventsProvider = EventsProvider & {
  /** Drop the memo. Tests and a key change both need this. */
  reset(): void;
};

function readKey(envVar: string): string | undefined {
  const value = process.env[envVar];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * The window a request asks for, as instants. A caller that already resolved
 * the window it will keep (a day chip on /out) hands it in, so an upstream call
 * is never spent on rows the caller would then discard.
 */
function providerWindow(ctx: EventsProviderContext): LiveProviderWindow {
  if (ctx.window && Number.isFinite(ctx.window.startMs) && Number.isFinite(ctx.window.endMs)) {
    return {
      startIso: new Date(ctx.window.startMs).toISOString(),
      endIso: new Date(ctx.window.endMs).toISOString(),
    };
  }
  const { start, end } = londonServiceDayBounds(ctx.now);
  return { startIso: start, endIso: end };
}

export function createLiveEventsProvider(
  descriptor: LiveProviderDescriptor,
): LiveEventsProvider {
  const cache = new Map<string, CacheEntry>();

  async function fetchTonight(ctx: EventsProviderContext): Promise<ProviderListings> {
    const key = readKey(descriptor.envVar);
    if (!key) return { rows: [], withdrawnIds: [] };

    const city = ctx.city ?? "london";
    const window = providerWindow(ctx);
    const cacheKey = `${city}|${window.startIso}|${window.endIso}`;
    const held = cache.get(cacheKey);
    if (ctx.cache !== "bypass" && held && ctx.now - held.at < CACHE_TTL_MS) {
      return held;
    }

    const fetchImpl = ctx.fetchImpl ?? fetch;
    const url = descriptor.buildUrl({ key, geo: cityGeo(city), window });
    const res = await fetchImpl(url, {
      headers: { accept: "application/json", "user-agent": "PUBMAXX-out/1" },
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
      // Drain before throwing: an unread body leaves the request open.
      await res.arrayBuffer();
      throw new Error(`${descriptor.upstreamLabel} returned ${res.status}`);
    }
    const payload = await res.json();
    const { rows, dropped, withdrawnIds } = descriptor.normalise(payload, {
      observedAt: new Date(ctx.now).toISOString(),
    });
    // A row the mapper cannot name is DROPPED, and a drop is never silent - the
    // build-time lane already says so in its own log, and this is the lane that
    // actually serves readers.
    if (dropped && dropped.total > 0) {
      const byReason: Record<string, number> = {};
      for (const reason of EVENT_DROP_REASONS) byReason[reason] = dropped[reason] ?? 0;
      log("warn", "out.provider_drops", {
        provider: descriptor.name,
        city,
        total: dropped.total,
        ...byReason,
      });
    }
    cache.delete(cacheKey);
    const answer = { at: ctx.now, rows, withdrawnIds };
    cache.set(cacheKey, answer);
    const [oldest] = cache.keys();
    if (oldest && cache.size > MAX_CACHED_WINDOWS) cache.delete(oldest);
    return answer;
  }

  return {
    name: descriptor.name,
    isConfigured: () => readKey(descriptor.envVar) !== undefined,
    fetchTonight,
    reset: () => cache.clear(),
  };
}
