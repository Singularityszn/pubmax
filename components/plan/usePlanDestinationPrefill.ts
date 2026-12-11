"use client";

import type { Dispatch, SetStateAction } from "react";

import { useDestinationIntent } from "@/components/map/useDestinationIntent";
import { focusForArea, nightAreaHasFocus } from "@/lib/nightAreaFocus";
import type { NightContext } from "@/lib/nightPlanning";
import { prefillPlanIntakeDestination } from "@/lib/planDestinationIntake";
import { nightAreaForPlanIntakePatch, type PlanIntakeDraft } from "@/lib/planIntake";

/**
 * Seeds a fresh intake with the map destination before any Plan surface reads it.
 * The builder and describe-first submit this intake without mounting the wizard.
 */
export function usePlanDestinationPrefill({ canPersist, planIntake, setPlanIntake, setExplicitNightContext }: {
  canPersist: boolean;
  planIntake: PlanIntakeDraft;
  setPlanIntake: Dispatch<SetStateAction<PlanIntakeDraft>>;
  setExplicitNightContext: Dispatch<SetStateAction<Partial<NightContext> | undefined>>;
}) {
  const destinationIntent = useDestinationIntent({ fallbackToStored: false });
  const next = canPersist ? prefillPlanIntakeDestination(planIntake, destinationIntent) : planIntake;
  if (next !== planIntake && next.answers.area) {
    const patch = next.answers.area;
    const nightArea = nightAreaForPlanIntakePatch(patch);
    setExplicitNightContext((current) => nightAreaHasFocus(nightArea)
      ? { ...current, nightArea, areaFocus: focusForArea(nightArea, patch) }
      : { ...current, nightArea });
    setPlanIntake(next);
  }
  return destinationIntent;
}
