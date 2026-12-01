"use client";

import { useEffect, useState } from "react";
import { useVenueOccupancy } from "@/components/map/useVenueOccupancy";
import { OCCUPANCY_FRESH_WINDOW_MS, OCCUPANCY_LEVEL_LABELS, occupancyAgeLabel } from "@/lib/occupancy";
import { isTonightPubActivity, PUB_ACTIVITY_WINDOW_HOURS, type TonightPubActivity } from "@/lib/tonightPubActivity";

const windowMinutes = OCCUPANCY_FRESH_WINDOW_MS / 60_000;
const checkTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short",
});

function PublicActivity({ venueId }: { venueId: string }) {
  const [activity, setActivity] = useState<TonightPubActivity | "failed" | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch(`/api/venues/${encodeURIComponent(venueId)}/occupancy?view=public-activity`, {
          signal: controller.signal, cache: "no-store",
        });
        const body: unknown = response.ok ? await response.json() : null;
        if (!controller.signal.aborted) setActivity(isTonightPubActivity(body) ? body : "failed");
      } catch {
        if (!controller.signal.aborted) setActivity("failed");
      }
    }
    void read();
    return () => controller.abort();
  }, [venueId]);

  if (!activity) return <p className="tonightAnswerMeta">Checking public activity…</p>;
  if (activity === "failed") return <p className="tonightAnswerMeta">Couldn’t check public activity.</p>;
  const { publicPintDrops: drops, openCrewMemberships: members } = activity;
  return <>
    <p className="tonightAnswerMeta">
      {drops === null ? "Public Pint Drop count unavailable." :
        `${drops} public Pint Drop${drops === 1 ? "" : "s"} in the previous ${PUB_ACTIVITY_WINDOW_HOURS} hours.`}
    </p>
    <p className="tonightAnswerMeta">
      {members === null ? "Open crew count unavailable." :
        `${members} membership${members === 1 ? "" : "s"} on open crews starting here in the next ${PUB_ACTIVITY_WINDOW_HOURS} hours.`}
    </p>
    <p className="tonightAnswerMeta">Activity checked <time dateTime={new Date(activity.checkedAt).toISOString()}>{checkTime.format(activity.checkedAt)}</time> London time.</p>
  </>;
}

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
      {open ? <div role="status">
        <p className="tonightAnswerMeta"><CrowdReading venueId={venueId} /></p>
        <PublicActivity venueId={venueId} />
      </div> : null}
    </details>
  );
}
