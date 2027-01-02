"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";

import { DEFAULT_CITY_ID, type CityId } from "@/lib/cities";
import { outWindowToApiDay, type OutDayWindow } from "@/lib/outListings";
import { outAnswerView, outListingsHealth } from "@/lib/out/outStatus";
import type { OutDate, OutDay, OutResponse } from "@/lib/out/types";
import { discardBody } from "@/lib/responseBody";
import { loadSurfaceJson } from "@/lib/surfaceDataCache";
import { authedActionFetch } from "@/lib/authedFetch";
import { londonServiceDayRollover, PUBLIC_TONIGHT_FRESH_MS } from "@/lib/tonightListingCache";

type HeldOutAnswer = {
  viewer: string;
  day: OutDay;
  url: string;
  body: OutResponse | null;
  failed: boolean;
};

/**
 * Abort a hung /api/out request after this long, then report a failed read.
 *
 * The same ceiling the What's-On spine keeps (useWhatsOnTonight), and for the
 * same reason twice over: /tonight now waits on BOTH reads, so a request that
 * never answers would pin the loading skeleton for good over a night What's-On
 * had already described. Every read here settles, one way or the other.
 */
const OUT_FETCH_TIMEOUT_MS = 8_000;

/**
 * One client read of GET /api/out. Shared by /out and /tonight so a ready
 * Ticketmaster answer cannot sit behind a second, idle What's-On wait.
 *
 * The URL scopes both the held answer and the public cache to the city, day
 * and requested data. A change to any of them must start with a pending read.
 */
export function useOutListings(
  window: OutDayWindow | OutDate,
  city: CityId = DEFAULT_CITY_ID,
  options: { shareCurrentNight?: boolean; vibesOnly?: boolean; near?: string | null; enabled?: boolean } = {},
) {
  const apiDay = outWindowToApiDay(window);
  const audience = options.shareCurrentNight || options.vibesOnly ? "&audience=vibes" : "";
  const eventsOnly = (window === "tonight" ? options.shareCurrentNight : options.vibesOnly) === true;
  const url = `/api/out?city=${encodeURIComponent(city)}&day=${apiDay}${audience}${eventsOnly ? "&only=events" : ""}${options.near ? `&near=${options.near}` : ""}`;
  const { accountRevision, providerAuthState } = useAuth();
  const authenticated = providerAuthState === "authenticated";
  const viewer = `${providerAuthState}:${accountRevision}`;
  const sharedTonight = providerAuthState === "signed-out" && window === "tonight" && options.shareCurrentNight === true;
  const [answer, setAnswer] = useState<HeldOutAnswer | null>(null);
  const [generation, setGeneration] = useState(0);
  const view = outAnswerView(
    answer && answer.url === url && answer.viewer === viewer ? answer : null,
    apiDay,
  );

  const retry = useCallback(() => {
    setAnswer(null);
    setGeneration((n) => n + 1);
  }, [setAnswer, setGeneration]);

  const enabled = options.enabled !== false;
  useEffect(() => {
    if (!enabled || providerAuthState === "unresolved") return;
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), OUT_FETCH_TIMEOUT_MS);
    const request = { viewer, day: apiDay, url };
    void (async () => {
      try {
        if (sharedTonight) {
          const now = Date.now();
          const rollover = londonServiceDayRollover(now);
          const source = await loadSurfaceJson<OutResponse>(url, {
            signal: controller.signal,
            fresh: generation > 0,
            freshForMs: PUBLIC_TONIGHT_FRESH_MS,
            maxAgeMs: generation > 0 ? -1 : Math.min(PUBLIC_TONIGHT_FRESH_MS, now - rollover),
            requestNotBefore: rollover,
            validate: (body) => Array.isArray(body?.events),
          }, (body) => {
            setAnswer({ ...request, body, failed: false });
            return outListingsHealth(body).status === "ready" && body.venueMatch !== "unavailable";
          });
          if (!cancelled && source === "failed") setAnswer({ ...request, body: null, failed: true });
          return;
        }
        const res = authenticated
          ? await authedActionFetch(url, { cache: "no-store", signal: controller.signal }, { requiresIdentity: true })
          : await fetch(url, { signal: controller.signal });
        if (cancelled) {
          discardBody(res);
          return;
        }
        if (!res.ok) {
          discardBody(res);
          setAnswer({ ...request, body: null, failed: true });
          return;
        }
        const json = (await res.json()) as OutResponse;
        if (cancelled) return;
        setAnswer({
          ...request, failed: false,
          // Older servers can still return unfiltered plans for an events-only request.
          body: providerAuthState === "unavailable" && (!eventsOnly || json.openPlans !== null)
            ? { ...json, openPlans: [], openPlansStatus: "degraded" }
            : json,
        });
      } catch {
        // Offline, DNS, a timeout abort: the reader is owed the same honest
        // line as a refused read, never day chips over an empty page with no
        // status, and never a skeleton that outlives the request behind it.
        if (cancelled) return;
        setAnswer({ ...request, body: null, failed: true });
      } finally {
        clearTimeout(timer);
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [apiDay, authenticated, enabled, eventsOnly, generation, providerAuthState, sharedTonight, url, viewer]);

  return { ...view, retry };
}
