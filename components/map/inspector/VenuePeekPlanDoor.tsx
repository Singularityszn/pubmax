"use client";

import { Button } from "@/components/ui/button";
import type { VenuePlanDoor } from "@/lib/venuePlanDoor";

export default function VenuePeekPlanDoor({
  door,
  venueId,
  venueName,
  onAcceptStop1,
  onToggleStop,
}: {
  door: VenuePlanDoor | null;
  venueId: string;
  venueName: string;
  onAcceptStop1?: () => void;
  onToggleStop: (id: string) => void;
}) {
  if (!door) return null;
  if (door.kind === "stop-1") {
    return (
      <Button
        size="large"
        shape="pill"
        type="button"
        className="mobileVenuePeekPlanDoor"
        data-plan-door="stop-1"
        aria-label={`${door.label}: ${venueName}`}
        onClick={onAcceptStop1}
      >
        {door.label}
      </Button>
    );
  }
  return (
    <Button
      size="large"
      shape="pill"
      type="button"
      className="mobileVenuePeekPlanDoor"
      data-plan-door="crawl"
      aria-pressed={door.inCrawl}
      onClick={() => onToggleStop(venueId)}
    >
      {door.label}
    </Button>
  );
}
