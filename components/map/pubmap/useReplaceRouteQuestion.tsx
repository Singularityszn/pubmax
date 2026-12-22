"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { lazyPanel } from "@/components/map/lazyPanel";
import type { CuratedCrawl } from "@/lib/curatedCrawls";

const ConfirmDialog = lazyPanel(() => import("@/components/messages/MessageConfirmDialog"), "The question did not open. Check your signal.");

/** Loads a ready-made route, or asks first and returns true. `name` starts the question: "Pubs near me replaces your 3 stops." */
export type ReplaceRoute = (name: string, venueIds: readonly string[], load: () => void) => boolean;

/** A ready-made route never takes the place of a route the reader made until they say so. */
export function useReplaceRouteQuestion({ builtIds, activeCrawl }: {
  builtIds: readonly string[];
  /** The featured crawl on the map. A stop change clears it, and the route is then the reader's own. */
  activeCrawl: CuratedCrawl | null;
}): { replaceRoute: ReplaceRoute; replaceRouteQuestion: ReactNode } {
  const [asked, setAsked] = useState<{ name: string; load: () => void } | null>(null);
  const ownStops = activeCrawl ? 0 : builtIds.length;
  const current = useRef({ ownStops, stops: "" });
  const loaded = useRef<{ name: string; stops: string } | null>(null);
  useLayoutEffect(() => { current.current = { ownStops, stops: builtIds.join() }; }, [builtIds, ownStops]);
  const agreed = useRef<(() => void) | null>(null);
  useEffect(() => {
    const load = agreed.current;
    if (asked || !load) return;
    agreed.current = null;
    // The question gives its focus back in a microtask. Loaded after that, the route's own sheet takes the focus and keeps it.
    queueMicrotask(load);
  }, [asked]);
  // Its identity stays, because the map's location read restarts when this changes.
  const replaceRoute = useCallback<ReplaceRoute>((name, venueIds, load) => {
    const next = { name, stops: venueIds.join() };
    const loadNext = () => { loaded.current = next; load(); };
    const { ownStops: own, stops } = current.current;
    // The same button over its own route, with no stop changed, replaces nothing the reader made.
    const untouched = loaded.current?.name === name && loaded.current.stops === stops;
    const asks = own > 0 && stops !== next.stops && !untouched;
    if (asks) setAsked({ name, load: loadNext });
    else loadNext();
    return asks;
  }, []);
  return {
    replaceRoute,
    replaceRouteQuestion: asked ? <ConfirmDialog
      title="Replace your route?"
      line={`${asked.name} replaces your ${ownStops === 1 ? "1 stop" : `${ownStops} stops`}.`}
      confirmLabel="Replace my route" cancelLabel="Keep my route" busy={false} error=""
      onConfirm={() => { agreed.current = asked.load; setAsked(null); }} onCancel={() => setAsked(null)}
    /> : null,
  };
}
