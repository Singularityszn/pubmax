import { NIGHT_PATCHES, type NightPatchId } from "@/lib/nightPatches";
import { canSeedPlanIntakeArea, nightAreaForPlanIntakePatch, type PlanIntakeDraft } from "@/lib/planIntake";
import type { Route } from "next";
import { destinationIntentSearch, type DestinationIntent } from "@/lib/destinationIntent";

/** Share only the area slug. Near-me coordinates never enter a Plan URL. */
export function destinationPlanHref(destination: DestinationIntent | null): Route {
  return `/plan${destinationIntentSearch("", destination)}` as Route;
}

type PlanDestination = Pick<Extract<DestinationIntent, { kind: "area" }>, "kind" | "slug"> | { kind: "near-me" } | null;

export function destinationPlanPatch(destination: PlanDestination): NightPatchId | null {
  if (destination?.kind !== "area") return null;
  return NIGHT_PATCHES.find((patch) => patch.id === destination.slug
    || nightAreaForPlanIntakePatch(patch.id) === destination.slug)?.id ?? null;
}

/** A destination proposes an answer. The reader still confirms the area step. */
export function prefillPlanIntakeDestination(
  draft: PlanIntakeDraft,
  destination: PlanDestination,
): PlanIntakeDraft {
  const patch = destinationPlanPatch(destination);
  if (!patch || !canSeedPlanIntakeArea(draft)) return draft;
  return { ...draft, answers: { ...draft.answers, area: patch } };
}

