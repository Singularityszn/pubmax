"use client";

import { useCallback, useState, type ReactNode } from "react";

import { lazyPanel } from "@/components/map/lazyPanel";
import type { CuratedCrawl } from "@/lib/curatedCrawls";

const ConfirmDialog = lazyPanel(() => import("@/components/messages/MessageConfirmDialog"), "The question did not open. Check your signal.");

/** A featured crawl never takes the place of a route the reader made until they say so. */
export function useReplaceRouteQuestion({ builtIds, activeCrawl, onLoad }: {
  builtIds: readonly string[];
  /** The featured crawl on the map. A stop change clears it, and the route is then the reader's own. */
  activeCrawl: CuratedCrawl | null;
  onLoad: (crawl: CuratedCrawl) => void;
}): { loadCuratedCrawl: (crawl: CuratedCrawl) => void; replaceRouteQuestion: ReactNode } {
  const [asked, setAsked] = useState<CuratedCrawl | null>(null);
  const ownStops = activeCrawl ? 0 : builtIds.length;
  const loadCuratedCrawl = useCallback((crawl: CuratedCrawl) => {
    if (ownStops > 0 && crawl.venueIds.join() !== builtIds.join()) setAsked(crawl);
    else onLoad(crawl);
  }, [builtIds, onLoad, ownStops]);
  return {
    loadCuratedCrawl,
    replaceRouteQuestion: asked ? <ConfirmDialog
      title="Replace your route?"
      line={`${asked.name} replaces your ${ownStops === 1 ? "1 stop" : `${ownStops} stops`}.`}
      confirmLabel="Replace my route" cancelLabel="Keep my route" busy={false} error=""
      onConfirm={() => { setAsked(null); onLoad(asked); }} onCancel={() => setAsked(null)}
    /> : null,
  };
}
