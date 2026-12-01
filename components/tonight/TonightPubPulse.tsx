"use client";

import { useState } from "react";
import { useVenueOccupancy } from "@/components/map/useVenueOccupancy";
import { OCCUPANCY_FRESH_WINDOW_MS, OCCUPANCY_LEVEL_LABELS, occupancyAgeLabel } from "@/lib/occupancy";

const windowMinutes = OCCUPANCY_FRESH_WINDOW_MS / 60_000;

function CrowdReading({ venueId }: { venueId: string }) {
  const { reading } = useVenueOccupancy(venueId);
  if (!reading) return "Checking crowd reports…";
  if (reading.degraded || reading.state === "degraded") return "Couldn’t check crowd reports just now.";
  if (reading.state === "stale" || reading.state === "none") {
    return `No crowd reports in the ${windowMinutes} minutes before this check.`;
  }
  if (!reading.now || reading.ageMinutes === null) return "Couldn’t check crowd reports just now.";
  return <>
    <strong>{OCCUPANCY_LEVEL_LABELS[reading.now]}</strong>, reported {occupancyAgeLabel(reading.ageMinutes)}.
    {reading.reportersLast90 > 1 ? ` ${reading.reportersLast90} people reported in the ${windowMinutes} minutes before this check.` : null}
  </>;
}

export default function TonightPubPulse({ venueId }: { venueId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="tonightRegularSummary">How busy is this pub?</summary>
      {open ? <p className="tonightAnswerMeta" role="status"><CrowdReading venueId={venueId} /></p> : null}
    </details>
  );
}
