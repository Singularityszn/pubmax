"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useWarmPlanPage } from "@/components/plan/useWarmPlanPage";
import { Button } from "@/components/ui/button";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { trackEvent } from "@/lib/analytics";
import { VENUE_ACCEPTANCE_STORAGE_ERROR } from "@/lib/venueAcceptance";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { warmVenueDetail } from "@/lib/warmVenueDetail";

type Props = {
  linkedId?: string;
  onPlan?: () => boolean;
  pin?: boolean;
  /** Set where the plan is built beside the map: whether this pub is in it. */
  inPlan?: boolean;
};

export default function MapPlanAction({ linkedId, onPlan, pin, inPlan }: Props) {
  const [confirmedId, setConfirmedId] = useState<string>();
  const [failed, setFailed] = useState(false);
  const seen = useRef(false);

  // A national pin is already checked by linkedPlanPubId. Only a city link has a second listing.
  const cityVenueId = linkedId && !isNationalBaseVenueId(linkedId) ? linkedId : null;
  const enabled = Boolean(onPlan);
  // The UK map and the city listing can disagree about public access and venue kind.
  useEffect(() => {
    if (!cityVenueId || !enabled) return;
    let active = true;
    void warmVenueDetail(cityVenueId).then((detail) => {
      if (active && detail.status === "found" && detail.venue.id === cityVenueId && isPublicRankablePub(detail.venue)) {
        setConfirmedId(cityVenueId);
      }
    });
    return () => { active = false; };
  }, [cityVenueId, enabled]);

  const ready = !cityVenueId || confirmedId === cityVenueId;
  useEffect(() => {
    if (!enabled || !pin || !ready || seen.current) return;
    seen.current = true;
    trackEvent("map_pin_plan_shown");
  }, [enabled, pin, ready]);
  // "Plan a night" is a full page load. "Add to plan" builds beside the map and loads nothing.
  useWarmPlanPage(enabled && ready && inPlan === undefined);

  if (!ready || !onPlan) return null;
  const start = () => {
    const accepted = onPlan();
    if (pin && accepted) trackEvent("map_pin_plan_selected");
    setFailed(!accepted);
  };
  return (
    <>
      <Button type="button" variant="secondary" shape={pin ? "pill" : undefined} aria-pressed={inPlan} onClick={start}>
        {inPlan ? <Check size={ICON_SIZE.inline} aria-hidden="true" /> : null}
        {inPlan === undefined ? "Plan a night" : inPlan ? "In plan" : "Add to plan"}
      </Button>
      {failed ? <span role="alert">{VENUE_ACCEPTANCE_STORAGE_ERROR}</span> : null}
    </>
  );
}
