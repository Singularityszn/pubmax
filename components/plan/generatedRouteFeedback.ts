import type { NightContext } from "@/lib/nightPlanning";
import { reconcileGeneratedNightContext } from "@/lib/planComposerChipFill";
import { ROUTE_NEEDS_REFRESH_STATUS } from "@/lib/planComposerHandoff";
import { normalizePlanStopCount, planStopCountPhrase } from "@/lib/planStopCount";

/** What the drinker changed about the night after the route request was sent. */
export type NightEdits = Readonly<Partial<NightContext>>;

export const NO_NIGHT_EDITS: NightEdits = Object.freeze({});

/** Every edit is a new object, so an edit that names no field still differs from none. */
export function noteNightEdit(edits: { current: NightEdits }, edit: NightEdits = {}): void {
  edits.current = { ...edits.current, ...edit };
}

export function editsTheArea(edits: NightEdits): boolean {
  return "nightArea" in edits || "areaFocus" in edits;
}

export function generatedRouteFeedback(input: {
  inferredContext: NightContext | undefined;
  submittedContext: Partial<NightContext>;
  generatedAnchor: { outcome: string } | null;
  suggested: { venueName: string }[];
  refreshed: boolean;
  edits: NightEdits;
}): { reconciled: NightContext | null; superseded: boolean; conciergeNote: string; routeStatus: string } {
  const { inferredContext, submittedContext, generatedAnchor, suggested, refreshed } = input;
  const superseded = input.edits !== NO_NIGHT_EDITS;
  const anchorOnly = generatedAnchor?.outcome === "anchor-only";
  const reconciled = inferredContext
    ? reconcileGeneratedNightContext(
        inferredContext,
        submittedContext,
        anchorOnly ? normalizePlanStopCount(inferredContext.stopCount) : suggested.length,
      )
    : null;
  const routeStatus = anchorOnly
    ? `We kept ${suggested[0]!.venueName}. We could not build the ${normalizePlanStopCount(reconciled?.stopCount)}-stop route you asked for. Change the details or add pubs.`
    : superseded ? ROUTE_NEEDS_REFRESH_STATUS
    : refreshed ? "Route refreshed." : "Route ready.";
  const conciergeNote = anchorOnly
    ? routeStatus
    : `${planStopCountPhrase(suggested.length)} planned.`;
  return { reconciled, superseded, conciergeNote, routeStatus };
}
