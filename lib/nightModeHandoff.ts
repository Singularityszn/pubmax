import { useCallback, useEffect, useState } from "react";

import { nightCrawlHandoffTarget, orderedStops, stopDisposition } from "@/lib/nightCrawl";
import { announceNightModeEnding, NIGHT_MODE_ENDING_HANDOFF_EVENT } from "@/lib/nightModeEndingRequest";
import type { PlanState } from "@/lib/plan";
import { isPlanTerminal } from "@/lib/planTerminal";
import type { PlanMutationFlushResult } from "@/lib/planMutationOutbox";
import { safeLocalStorage, safeStorageGet } from "@/lib/safeStorage";

const HANDOFF_KEY_PREFIX = "pubmaxx:night-mode-ending-ready:";
/** The finish whose ending this device already opened. One slot, because one night is active. */
const OPENED_KEY = "pubmaxx:night-mode-ending-opened";

function handoffKey(planId: string): string {
  return `${HANDOFF_KEY_PREFIX}${planId}`;
}

/** The check-in or skip that finished this route. A friend's later check-in there has the same meaning, so the first one names it. */
function finishedBy(plan: PlanState): string | null {
  const final = orderedStops(plan.stops).at(-1);
  const type = final && stopDisposition(plan.actions, final.position);
  const action = type && plan.actions?.find((row) => row.stopPosition === final.position && row.type === type);
  return action ? `${plan.plan.id}:${action.id}` : null;
}

function markEndingOpened(plan: PlanState): void {
  const finish = finishedBy(plan);
  try {
    if (finish) safeLocalStorage()?.setItem(OPENED_KEY, finish);
  } catch {
    // A full store can only make the ending open again.
  }
}

/** Persist first, then wake any mounted ending owner for this Plan. */
export function requestNightModeEndingHandoff(plan: PlanState): void {
  if (typeof window === "undefined") return;
  const planId = plan.plan.id;
  markEndingOpened(plan);
  try {
    window.sessionStorage.setItem(handoffKey(planId), "1");
  } catch {
    // The live event still hands off when storage is restricted.
  }
  try {
    announceNightModeEnding(planId);
  } catch {
    // A stored handoff remains for the next mount.
  }
}

/** One-shot read used when the global Night Mode owner mounts after a replay. */
export function consumeNightModeEndingHandoff(planId: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.sessionStorage.getItem(handoffKey(planId)) !== "1") return false;
    window.sessionStorage.removeItem(handoffKey(planId));
    return true;
  } catch {
    return false;
  }
}

export function subscribeNightModeEndingHandoff(
  planId: string,
  listener: () => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const onHandoff = (event: Event) => {
    const detail = (event as CustomEvent<{ planId?: string }>).detail;
    if (detail?.planId !== planId) return;
    consumeNightModeEndingHandoff(planId);
    listener();
  };
  window.addEventListener(NIGHT_MODE_ENDING_HANDOFF_EVENT, onHandoff);
  return () => window.removeEventListener(NIGHT_MODE_ENDING_HANDOFF_EVENT, onHandoff);
}

/** Preserve final-stop completion intent when the site-wide outbox confirms. */
export function requestNightModeEndingFromFlush(
  result: PlanMutationFlushResult,
): boolean {
  if (
    !result.plan ||
    nightCrawlHandoffTarget({
      stops: result.plan.stops,
      actions: result.plan.actions,
      stopPosition: result.stopPosition,
      outcome: result.outcome === "conflict" || result.outcome === "lost" ? "rejected" : result.outcome,
    }) !== "ending"
  ) {
    return false;
  }
  // The Night card opened the ending at the tap. If the person has hidden it, it stays hidden.
  if (result.undoable) markEndingOpened(result.plan);
  else requestNightModeEndingHandoff(result.plan);
  return true;
}

/** Recover a missed replay handoff from the canonical Plan action log. Every read calls this, so it opens an ending once. */
export function requestNightModeEndingFromPlan(plan: PlanState): boolean {
  if (
    plan.ending ||
    isPlanTerminal(plan.plan.status)
  ) {
    return false;
  }
  const finalStop = orderedStops(plan.stops).at(-1);
  if (
    !finalStop ||
    !stopDisposition(plan.actions, finalStop.position) ||
    nightCrawlHandoffTarget({
      stops: plan.stops,
      actions: plan.actions,
      stopPosition: finalStop.position,
      outcome: "confirmed",
    }) !== "ending"
  ) {
    return false;
  }
  const finish = finishedBy(plan);
  if (finish && safeStorageGet(safeLocalStorage(), OPENED_KEY) === finish) return false;
  requestNightModeEndingHandoff(plan);
  return true;
}

/** One state owner for the global Tonight pill and its ending sheet. */
export function useNightModeEndingOwner(planId: string): {
  expanded: boolean;
  open: () => void;
  collapse: () => void;
} {
  const [expanded, setExpanded] = useState(() =>
    consumeNightModeEndingHandoff(planId),
  );
  const open = useCallback(() => setExpanded(true), []);
  const collapse = useCallback(() => setExpanded(false), []);

  useEffect(
    () => subscribeNightModeEndingHandoff(planId, open),
    [open, planId],
  );

  return { expanded, open, collapse };
}
