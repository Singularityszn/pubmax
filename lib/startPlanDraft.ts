import { writePlanDraftEnvelope } from "@/lib/planDraft";
import { clearPersistedPlanDrafts, clearPlanIntakeDraft } from "@/lib/planDraftStorage";
import { planInProgress } from "@/lib/planInProgress";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

export type PlanDraftStop = { id: string; name: string };

/** Puts these London pubs in the planner, in order. A plan already started is replaced only when the reader agrees. */
export function startPlanDraft(stops: readonly PlanDraftStop[], confirmReplace: () => boolean): "started" | "kept" | "unsaved" {
  const session = safeSessionStorage();
  if (planInProgress()) {
    if (!confirmReplace()) return "kept";
    const local = safeLocalStorage();
    clearPersistedPlanDrafts({ planDraft: session, routeDraft: local });
    clearPlanIntakeDraft(local);
    session?.removeItem(PLANNING_INTENT_STORAGE_KEY);
  }
  return writePlanDraftEnvelope({
    title: "", creatorName: "", startTime: "", conciergeQuery: "", entryMode: "manual",
    stops: stops.map((stop, index) => ({ key: index + 1, venueId: stop.id, venueName: stop.name })),
  }, "manual", session).v2 ? "started" : "unsaved";
}
