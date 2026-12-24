import type { NightContext } from "@/lib/nightPlanning";
import { planIntakeNightContextPatch, type PlanIntakeDraft } from "@/lib/planIntake";
import { reconcileGeneratedNightContext } from "@/lib/planComposerChipFill";
import { ROUTE_NEEDS_REFRESH_STATUS } from "@/lib/planComposerHandoff";
import { normalizePlanStopCount, planStopCountPhrase } from "@/lib/planStopCount";

/** What the drinker changed about the night after the route request was sent. */
export type NightEdits = Readonly<Partial<NightContext>>;

export const NO_NIGHT_EDITS: NightEdits = Object.freeze({});

/**
 * `routeFits`: the route on screen was built for the night on screen. A failed request does not change that,
 * unless it asked with other words than the `words` the route was built for.
 */
export type RouteNightLink = { edits: NightEdits; routeFits: boolean; words: string };

/** Every edit is a new object, so an edit that names no field still differs from none. */
export function noteNightEdit(link: { current: RouteNightLink }, edit: NightEdits = {}): void {
  link.current = { ...link.current, edits: { ...link.current.edits, ...edit }, routeFits: false };
}

/** What a night holds once the answer behind a field is taken away. */
const NO_ANSWER: NightEdits = { nightArea: null, groupSize: null, budget: "standard", budgetLimitPence: null, accessibility: [] };

/** The answers one guide step changed, as the night reads them. */
export function changedAnswers(before: PlanIntakeDraft, after: PlanIntakeDraft): NightEdits {
  const was = planIntakeNightContextPatch(before);
  const now = planIntakeNightContextPatch(after);
  const changed = (Object.keys({ ...was, ...now }) as (keyof NightContext)[])
    .filter((field) => JSON.stringify(now[field]) !== JSON.stringify(was[field]))
    .map((field) => [field, now[field] ?? NO_ANSWER[field]] as const);
  return Object.fromEntries(changed.filter(([, value]) => value !== undefined));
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
