import { useEffect, useState } from "react";

import { planCopyOwner } from "@/lib/planCopyOwner";
import type { PlanMutationOutboxEntry } from "@/lib/planHeldCheckIns";
import {
  flushPlanMutationOutbox, listPlanMutationOutbox, subscribePlanMutationOutbox, type PlanMutationFlushResult,
} from "@/lib/planMutationOutbox";

const waiting = (planId: string) => listPlanMutationOutbox(planId).filter((row) => row.status === "pending");

/**
 * The check-ins and skips that this device holds for a plan. The Night card and Night mode both read the night from
 * the plan and these (`withHeldActions`), so a tap on one shows on the other. `onResults` must keep its identity.
 */
export function useHeldTaps(planId: string, onResults: (results: readonly PlanMutationFlushResult[]) => void) {
  const [held, setHeld] = useState<PlanMutationOutboxEntry[]>([]);

  useEffect(() => {
    let active = true;
    const show = (rows: PlanMutationOutboxEntry[], settled: boolean) => setHeld((shown) =>
      // Nobody can say who is here yet, or a row left before its answer is read. Keep it until the plan has the tap.
      planCopyOwner() === undefined || (!settled && rows.length < shown.length) ? shown : rows);
    const sync = () => {
      if (!active) return;
      show(waiting(planId), false);
      void flushPlanMutationOutbox({ planId }).then((results) => {
        if (!active) return;
        onResults(results);
        show(waiting(planId), true);
      });
    };
    queueMicrotask(sync);
    window.addEventListener("online", sync);
    const unsubscribe = subscribePlanMutationOutbox(sync);
    return () => {
      active = false;
      window.removeEventListener("online", sync);
      unsubscribe();
    };
  }, [planId, onResults]);

  return held;
}
