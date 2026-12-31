"use client";

import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PLAN_STOP_COUNTS, normalizePlanStopCount, type PlanStopCount } from "@/lib/planStopCount";

export default function PlanStopCountPicker({
  value,
  onChange,
  ready = true,
}: {
  value: unknown;
  onChange: (value: PlanStopCount) => void;
  ready?: boolean;
}) {
  const selected = normalizePlanStopCount(value);
  const index = PLAN_STOP_COUNTS.indexOf(selected);
  const less = PLAN_STOP_COUNTS[index - 1];
  const more = PLAN_STOP_COUNTS[index + 1];
  return (
    <div className="planStopCount" role="group" aria-label="Number of stops">
      <span className="planStopCount__label">Stops</span>
      <Button type="button" variant="secondary" size="icon" shape="pill" aria-label="Remove a stop"
        disabled={!ready} aria-disabled={!less} onClick={() => less && onChange(less)}>
        <Minus size={18} aria-hidden="true" />
      </Button>
      <output aria-label="Pub stops">{selected}</output>
      <Button type="button" variant="secondary" size="icon" shape="pill" aria-label="Add a stop"
        disabled={!ready} aria-disabled={!more} onClick={() => more && onChange(more)}>
        <Plus size={18} aria-hidden="true" />
      </Button>
    </div>
  );
}
