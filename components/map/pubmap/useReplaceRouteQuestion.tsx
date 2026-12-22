"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { lazyPanel } from "@/components/map/lazyPanel";
import { canonicalMapStops } from "@/components/map/pubmap/useMapPlanCoordinator";
import { useQuestionEntry } from "@/components/map/pubmap/useQuestionEntry";
import { nextCameraRequestToken } from "@/lib/cameraIntent";
import type { CuratedCrawl } from "@/lib/curatedCrawls";
import { MAP_ROUTE_DOOR_EVENT, NEW_PLAN, type MapRouteDoor } from "@/lib/mapRouteDoor";

const ConfirmDialog = lazyPanel(() => import("@/components/messages/MessageConfirmDialog"), "The question did not open. Check your signal.");

/** Loads a ready-made route, or asks first and returns true. `name` starts the question: "Pubs near me replaces your 3 stops." */
export type ReplaceRoute = (name: string, venueIds: readonly string[], load: () => void) => boolean;

/**
 * Opens another map, or asks first and returns true. This map's stops do not go along.
 * `name` is null for the map that is already open: a route on it stays, with no question, and the answer is true.
 */
export type LeaveMap = (name: string | null, go: () => void) => boolean;

/** A ready-made route never takes the place of a route the reader made until they say so. */
export function useReplaceRouteQuestion({ builtIds, activeCrawl, syncUrl }: {
  builtIds: readonly string[];
  /** The featured crawl on the map. A stop change clears it, and the route is then the reader's own. */
  activeCrawl: CuratedCrawl | null;
  /** Writes the map to the address. The question's own entry holds back a change made just before it, or under it. */
  syncUrl: () => void;
}): { replaceRoute: ReplaceRoute; leaveMap: LeaveMap; loadPlan: (venueIds: readonly string[], load: () => void) => void; replaceRouteQuestion: ReactNode } {
  const [asked, setAsked] = useState<{ name: string; load: () => void; opener: Element | null } | null>(null);
  const close = useCallback(() => { syncUrl(); setAsked(null); }, [syncUrl]);
  const answer = useQuestionEntry(asked !== null, close);
  const ownStops = activeCrawl ? 0 : builtIds.length;
  const current = useRef({ ownStops, stops: "" });
  const loaded = useRef<{ name: string; stops: string } | null>(null);
  useLayoutEffect(() => { current.current = { ownStops, stops: builtIds.join() }; }, [builtIds, ownStops]);
  const agreed = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!asked) return;
    const { opener } = asked;
    return () => {
      const load = agreed.current;
      agreed.current = null;
      // The question gives its focus back in a microtask. Loaded after that, the route's own sheet takes the focus and keeps it.
      queueMicrotask(load ?? (() => {
        // A search result lets go of its field before the question opens.
        if (document.activeElement === document.body && opener instanceof HTMLElement) opener.focus({ preventScroll: true });
      }));
    };
  }, [asked]);
  // Its identity stays, because the map's location read restarts when this changes.
  const replaceRoute = useCallback<ReplaceRoute>((name, venueIds, load) => {
    const next = { name, stops: venueIds.join() };
    // A door with no stops of its own brings its route later, or none if it fails.
    const loadNext = () => { if (venueIds.length) loaded.current = next; load(); };
    const { ownStops: own, stops } = current.current;
    // The same button over its own route, with no stop changed, replaces nothing the reader made.
    const untouched = loaded.current?.name === name && loaded.current.stops === stops;
    const asks = own > 0 && stops !== next.stops && !untouched;
    if (asks) setAsked({ name, load: loadNext, opener: document.activeElement });
    else loadNext();
    return asks;
  }, []);
  const leaveMap = useCallback<LeaveMap>((name, go) => {
    // The newest door counts. A Near me that still waits for the location ends here.
    nextCameraRequestToken();
    if (name !== null) return replaceRoute(`The ${name} map`, [], go);
    if (current.current.stops) return true;
    go();
    return false;
  }, [replaceRoute]);
  const planMayReplace = useRef("");
  /** Puts the planner's route on the map. A stop changed while the plan was on its way was never asked about, so it asks. */
  const loadPlan = useCallback((venueIds: readonly string[], load: () => void) => {
    const ids = canonicalMapStops(venueIds);
    if (planMayReplace.current !== current.current.stops) { replaceRoute(NEW_PLAN, ids, load); return; }
    loaded.current = { name: NEW_PLAN, stops: ids.join() };
    load();
  }, [replaceRoute]);
  useEffect(() => {
    const onDoor = (event: Event) => {
      const door = (event as CustomEvent<MapRouteDoor | null>).detail;
      const agree = () => { if (door?.name === NEW_PLAN) planMayReplace.current = current.current.stops; };
      if (!current.current.ownStops) { agree(); return; }
      event.preventDefault();
      if (!door) return;
      nextCameraRequestToken();
      replaceRoute(door.name, [], () => { agree(); door.go(); });
    };
    window.addEventListener(MAP_ROUTE_DOOR_EVENT, onDoor);
    return () => window.removeEventListener(MAP_ROUTE_DOOR_EVENT, onDoor);
  }, [replaceRoute]);
  return {
    replaceRoute,
    leaveMap,
    loadPlan,
    replaceRouteQuestion: asked ? <ConfirmDialog
      title="Replace your route?"
      line={`${asked.name} replaces your ${ownStops === 1 ? "1 stop" : `${ownStops} stops`}.`}
      confirmLabel="Replace my route" cancelLabel="Keep my route" busy={false} error=""
      onConfirm={() => { agreed.current = asked.load; answer(); }} onCancel={answer}
    /> : null,
  };
}
