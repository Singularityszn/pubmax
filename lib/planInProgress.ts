import { readPlanDraftEnvelope } from "@/lib/planDraft";
import { readPlanIntakeDraft } from "@/lib/planIntake";
import { readPlanRouteDraftEnvelope } from "@/lib/planRouteDraft";
import { readPlanningIntent } from "@/lib/planningIntent";
import { planRouteAndIntakeStorage } from "@/lib/planDraftStorage";
import { safeSessionStorage } from "@/lib/safeStorage";

/** True when /plan would open on work this device already holds. */
export function planInProgress(): boolean {
  const session = safeSessionStorage();
  const local = planRouteAndIntakeStorage();
  return Boolean(
    readPlanDraftEnvelope(session)
    || (session && readPlanningIntent({ storage: session }))
    || (local && readPlanIntakeDraft(local))
    || readPlanRouteDraftEnvelope(local),
  );
}
