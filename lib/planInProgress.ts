import { readPlanDraftEnvelope } from "@/lib/planDraft";
import { readPlanIntakeDraft } from "@/lib/planIntake";
import { readPlanOwnerHold } from "@/lib/planOwnerHold";
import { readPlanRouteDraftEnvelope } from "@/lib/planRouteDraft";
import { readPlanningIntent } from "@/lib/planningIntent";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

/** True when /plan would open on work this device already holds. */
export function planInProgress(): boolean {
  if (readPlanOwnerHold().withheld) return false;
  const session = safeSessionStorage();
  const local = safeLocalStorage();
  return Boolean(
    readPlanDraftEnvelope(session)
    || (session && readPlanningIntent({ storage: session }))
    || (local && readPlanIntakeDraft(local))
    || readPlanRouteDraftEnvelope(local),
  );
}
