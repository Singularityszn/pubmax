import { NIGHT_PATCHES, type NightPatchId } from "@/lib/nightPatches";
import { canSeedPlanIntakeArea, type PlanIntakeDraft } from "@/lib/planIntake";
import type { Route } from "next";
import { destinationIntentSearch, type DestinationIntent } from "@/lib/destinationIntent";

/** Share only the area slug. Near-me coordinates never enter a Plan URL. */
export function destinationPlanHref(destination: DestinationIntent | null): Route {
  return `/plan${destinationIntentSearch("", destination)}` as Route;
}

/** A destination proposes an answer. The reader still confirms the area step. */
export function prefillPlanIntakeDestination(
  draft: PlanIntakeDraft,
  destination: { kind: "area"; slug: string } | { kind: "near-me" } | null,
): PlanIntakeDraft {
  if (!destination || destination.kind !== "area" || !NIGHT_PATCHES.some((patch) => patch.id === destination.slug)
    || !canSeedPlanIntakeArea(draft)) return draft;
  return { ...draft, answers: { ...draft.answers, area: destination.slug as NightPatchId } };
}

