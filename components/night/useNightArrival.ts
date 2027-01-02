import { useCallback, useEffect, useRef, useState } from "react";

import { arriveAtActivePlanStop, readActivePlan, setActivePlanStopIndex, undoActivePlanArrival, type ActivePlanRef } from "@/lib/activePlan";
import { trackEvent } from "@/lib/analytics";
import {
  NIGHT_CRAWL_ROUTE_CHANGED_NOTE, nightCrawlActionNote, nightCrawlActionPayload, nightCrawlIdempotencyScope,
} from "@/lib/nightCrawl";
import { requestNightModeEndingFromFlush } from "@/lib/nightModeHandoff";
import type { PlanState, PlanStopDTO } from "@/lib/plan";
import type { PlanMutationOutboxEntry } from "@/lib/planHeldCheckIns";
import {
  canUndoArrival, enqueueNightCrawlAction, flushPlanMutationOutbox, listPlanMutationOutbox, subscribePlanMutationOutbox,
  takeRefusedPlanMutations, undoHeldArrival,
} from "@/lib/planMutationOutbox";
import { persistentPlanMutationKey } from "@/lib/planMutationKey";

/** The next pub's button lands where the last one was, so a double tap must not arrive twice. */
const SECOND_TAP_MS = 1_000;

const waiting = (planId: string) => listPlanMutationOutbox(planId).filter((row) => row.status === "pending");

/** This device's check-ins that the server does not have yet, and what became of a refused one. */
export function useHeldArrivals(planId: string, onPlan: (plan: PlanState) => void, readAgain: () => unknown) {
  const [held, setHeld] = useState<PlanMutationOutboxEntry[]>([]);
  const [refused, setRefused] = useState("");
  const [unsent, setUnsent] = useState(false);

  useEffect(() => {
    let active = true;
    const sync = () => {
      if (!active) return;
      const rows = waiting(planId);
      // A row leaves before its answer is read. Keep showing it until the plan has the check-in.
      setHeld((shown) => rows.length >= shown.length ? rows : shown);
      void flushPlanMutationOutbox({ planId }).then((results) => {
        if (!active) return;
        for (const result of results) {
          if (result.outcome !== "confirmed") continue;
          // The last pub's ending is on screen here. This records it as opened, so a later read does not open it again.
          requestNightModeEndingFromFlush(result);
          if (result.plan) onPlan(result.plan);
          else void readAgain();
        }
        setHeld(waiting(planId));
        setUnsent((before) => results.length
          ? results.some((result) => result.outcome === "offline") : before && waiting(planId).length > 0);
        const refusal = takeRefusedPlanMutations(planId, (row) => row.undoable === true).at(-1);
        if (!refusal) return;
        setRefused(refusal.routeChanged ? NIGHT_CRAWL_ROUTE_CHANGED_NOTE
          : nightCrawlActionNote(refusal.type, refusal.venueName, refusal.outcome === "forbidden" ? "forbidden" : "rejected"));
        if (refusal.routeChanged) void readAgain();
      });
    };
    queueMicrotask(sync);
    const unsubscribe = subscribePlanMutationOutbox(sync);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [planId, onPlan, readAgain]);

  return { held, setHeld, unsent, refused, setRefused };
}

/**
 * "I'm here" and its Undo. A person with a seat checks in, as in Night mode. The
 * server keeps every check-in it gets, so this one waits on the device for a
 * moment, and Undo takes it back before it is sent. Without a seat the place is
 * only a cursor on this device, and Undo puts it back.
 */
export function useNightArrival({ plan, entry, cursor, shared, canCheckIn, held, setHeld, setRefused }: {
  plan: PlanState;
  entry: ActivePlanRef;
  cursor: number;
  shared: boolean;
  canCheckIn: boolean;
} & Pick<ReturnType<typeof useHeldArrivals>, "held" | "setHeld" | "setRefused">) {
  const planId = entry.id;
  const tappedAt = useRef(-SECOND_TAP_MS);
  const row = held.findLast((item) => item.body.type === "arrived") ?? null;
  const undoable = row ? canUndoArrival(row) : !shared && entry.arrivedFrom !== undefined;

  const arrive = useCallback(async (stop: PlanStopDTO, index: number): Promise<boolean> => {
    const now = performance.now();
    if (now - tappedAt.current < SECOND_TAP_MS) return false;
    tappedAt.current = now;
    setRefused("");
    if (!canCheckIn) {
      arriveAtActivePlanStop(planId, cursor, index);
      return true;
    }
    const expectedRouteRevision = Number(plan.plan.routeRevision ?? 1);
    const scope = nightCrawlIdempotencyScope(planId, "arrived", stop.position);
    const payload = nightCrawlActionPayload("arrived", stop, expectedRouteRevision);
    try {
      await enqueueNightCrawlAction({
        planId, type: "arrived", stop, expectedRouteRevision, optimisticCursor: index, undoable: true,
        idempotencyKey: await persistentPlanMutationKey(scope, payload),
        fingerprint: `${scope}:${JSON.stringify(payload)}`,
        previousCursor: readActivePlan()?.stopIndex ?? cursor,
      });
    } catch {
      setRefused(nightCrawlActionNote("arrived", stop.venueName, "offline"));
      return false;
    }
    setActivePlanStopIndex(index);
    return true;
  }, [canCheckIn, cursor, plan, planId, setRefused]);

  const undo = useCallback((): boolean => {
    const taken = row && undoHeldArrival(planId, row.id);
    if (row ? !taken : !undoActivePlanArrival(planId)) return false;
    if (taken) {
      setActivePlanStopIndex(taken.previousCursor);
      setHeld(waiting(planId));
    }
    tappedAt.current = -SECOND_TAP_MS;
    trackEvent("night_arrival_undone");
    return true;
  }, [planId, row, setHeld]);

  return { arrive, undo, undoable };
}
