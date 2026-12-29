"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { Check } from "lucide-react";
import { useEffect, useState } from "react";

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
  /** True when the Plan page is on its way. */
  onAcceptStop1?: () => boolean;
  onToggleStop: (id: string) => void;
}) {
  const [openingId, setOpeningId] = useState<string | null>(null);
  // Back can restore this page as it was left, with the bar still showing.
  useEffect(() => {
    const settle = () => setOpeningId(null);
    window.addEventListener("pageshow", settle);
    return () => window.removeEventListener("pageshow", settle);
  }, []);
  if (!door) return null;
  if (door.kind === "stop-1") {
    const opening = openingId === venueId;
    return (
      <Button
        size="large"
        shape="pill"
        type="button"
        className="mobileVenuePeekPlanDoor navPendingLink"
        data-plan-door="stop-1"
        aria-label={`${door.label}: ${venueName}`}
        aria-busy={opening || undefined}
        onClick={() => { if (onAcceptStop1?.()) setOpeningId(venueId); }}
      >
        {door.label}
        <span className="navPendingIndicator" data-pending={opening || undefined} aria-hidden="true" />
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
      {door.inCrawl ? <Check size={ICON_SIZE.inline} aria-hidden="true" /> : null}
      {door.label}
    </Button>
  );
}
