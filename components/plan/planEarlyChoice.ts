import type { StoredPlanDraft } from "@/lib/planDraft";
import type { resolveRequestedPlanIntent } from "@/lib/planDraftArbitration";
import { createPlanIntakeDraft } from "@/lib/planIntake";
import { resolvePlanStopCountIntent } from "@/lib/planStopCount";

/**
 * On a throttled phone /plan paints seconds before its script lands. Until
 * then the entry's Suggest pubs opens this popover natively, plan.css shows
 * the painted describe-first form for it, and the field takes words. The
 * composer adopts the choice and the words in its hydration commit.
 */
export const PLAN_EARLY_SUGGEST_ID = "plan-early-suggest";

function popoverOpen(element: Element): boolean {
  try {
    return element.matches(":popover-open");
  } catch {
    return false;
  }
}

/** Reads the painted choice once and closes it. */
export function takePlanEarlyChoice(doc: Document): { query?: string } | null {
  const flag = doc.getElementById(PLAN_EARLY_SUGGEST_ID);
  if (!flag || !popoverOpen(flag)) return null;
  const field = doc.getElementById("plan-describe-first-query") as HTMLInputElement | null;
  const choice = field && field.value !== field.defaultValue ? { query: field.value.slice(0, 500) } : {};
  flag.hidePopover?.();
  return choice;
}

export function resolvePlanEarlyRequest(
  query: string,
  draft: StoredPlanDraft | null,
  intent: ReturnType<typeof resolveRequestedPlanIntent>,
) {
  const count = resolvePlanStopCountIntent(query,
    intent.stopCountSource === "text" ? undefined : intent.stopCount, intent.stopCountSource);
  return {
    earlyQuery: query,
    recoveredDraft: draft ? {
      title: draft.title, creatorName: draft.creatorName, startTime: draft.startTime,
      conciergeQuery: query, stops: [], routeReference: null,
      requestedStopCount: count.stopCount, requestedStopCountSource: count.stopCountSource,
    } : null,
    recoveredRouteDraft: null,
    recoveredIntake: createPlanIntakeDraft(),
    recoveredIntent: { ...count, conciergeQuery: query, descriptionUnavailable: false },
    recoveredPreviewToCopy: null,
    recoveredPreviewReference: null,
    hasDurableIntakeDraft: false,
    requestAmbiguous: false,
    preserveStoredDrafts: false,
    provisionalRequest: false,
    handoff: null,
    allowUrlPrefill: false,
  };
}
