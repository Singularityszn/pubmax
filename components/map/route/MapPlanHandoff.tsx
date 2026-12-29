"use client";

import { useEffect, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import type { CityId } from "@/lib/cities";
import { planPubCity } from "@/lib/venuePlanDoor";
import type { MapPlanDrinkPresentation } from "@/lib/mapPlanDrinkPresentation";
import { PLAN_MANUAL_ENTRY_HREF } from "@/lib/mapArrivalParams";
import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";
import { carryMapPlan, type PlanDraftStop } from "@/lib/startPlanDraft";

const PLAN_REFUSED: Record<"withheld" | "unsaved", string> = {
  withheld: "Another plan is waiting on this device. Sign in to finish it first.",
  unsaved: "Your browser could not keep this plan. Copy the link instead.",
};

export default function MapPlanHandoff({
  route, builtIds, cityId, drink, children,
}: {
  route: readonly (PlanDraftStop & { latitude: number; longitude: number })[];
  builtIds: readonly string[];
  cityId: CityId;
  drink: MapPlanDrinkPresentation | null;
  children?: ReactNode;
}) {
  const [asked, setAsked] = useState<{ others: PlanDraftStop[]; canAdd: boolean; stops: string } | null>(null);
  const [refused, setRefused] = useState("");
  const [opening, setOpening] = useState(false);
  const complete = route.length === builtIds.length;
  const stopsKey = builtIds.join();
  const question = asked?.stops === stopsKey ? asked : null;
  const tooMany = builtIds.length > MAX_PLAN_STOP_COUNT;

  // Back can restore this page as it was left, with the bar still showing.
  useEffect(() => {
    const settle = () => setOpening(false);
    window.addEventListener("pageshow", settle);
    return () => window.removeEventListener("pageshow", settle);
  }, []);

  if (drink && !drink.beerId && (drink.refined || drink.category === "other")) return children ?? null;

  function openPlan(answer?: "add" | "replace") {
    const first = route[0];
    if (!complete || !first || tooMany || opening) return;
    const carry = carryMapPlan(route.map(({ id, name }) => ({ id, name })), {
      cityId: planPubCity(first.id, first.latitude, first.longitude) ?? cityId, answer,
      drinkCategory: drink?.category ?? "beer", beerId: drink?.beerId,
    });
    setAsked(carry.status === "asks" ? { others: carry.others, canAdd: carry.canAdd, stops: stopsKey } : null);
    setRefused(carry.status === "withheld" || carry.status === "unsaved" ? PLAN_REFUSED[carry.status] : "");
    if (carry.status !== "started") return;
    setOpening(true);
    trackEvent("planning_handoff_opened", { from: "map-search", to: "plan" });
    // The composer reads its draft once on mount, so this needs a document navigation.
    window.location.assign(PLAN_MANUAL_ENTRY_HREF);
  }

  return (
    <div className="mapPlanHandoff">
      {question ? (
        <div className="mapPlanQuestion" role="group" aria-labelledby="map-plan-question">
          <p id="map-plan-question" role="status">
            Your unfinished plan also has {question.others[0]!.name}
            {question.others.length > 1 ? ` and ${question.others.length - 1} more` : ""}.
          </p>
          {question.canAdd ? <Button type="button" onClick={() => openPlan("add")}>Keep {question.others.length > 1 ? "them" : "it"} and add {builtIds.length > 1 ? "these" : "this"}</Button> : null}
          <Button type="button" variant="secondary" onClick={() => openPlan("replace")}>{builtIds.length > 1 ? "Use only these pubs" : "Use only this pub"}</Button>
        </div>
      ) : (
        <Button type="button" size="large" className="navPendingLink" disabled={!complete || tooMany || opening} aria-busy={opening || undefined} onClick={() => openPlan()}>
          Pick a time and share
          <span className="navPendingIndicator" data-pending={opening || undefined} aria-hidden="true" />
        </Button>
      )}
      {tooMany ? <p role="status">A plan holds up to {MAX_PLAN_STOP_COUNT} pubs. Remove {builtIds.length - MAX_PLAN_STOP_COUNT} to go on.</p> : null}
      {refused ? <p role="alert">{refused}</p> : null}
      {children}
    </div>
  );
}
