"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { useCompletedMemberPlan } from "@/components/plan/useMemberPlanForShare";
import { Button } from "@/components/ui/button";
import type { PlanStopDTO } from "@/lib/plan";
import { PLAN_SHORTLIST_MAX } from "@/lib/planShortlist";

import { trackEvent } from "@/lib/analytics";
import {
  nextNightCommittedProps,
  readLastCrew,
  subscribeLastCrew,
} from "@/lib/lastCrew";

function GuestVote({ stops }: { stops: PlanStopDTO[] }) {
  const [selected, setSelected] = useState<string[]>([]);
  const pubs = new Map<string, string>();
  for (const { venueId, venueName } of stops) {
    if (/^venue-[a-z0-9-]{1,120}$/.test(venueId) && !pubs.has(venueId)) pubs.set(venueId, venueName);
  }
  if (pubs.size < 2) return null;
  const pair = pubs.size === 2;
  const ids = [...pubs.keys()].filter((id) => pair || selected.includes(id));

  return (
    <section className="lastCrewInvite planShortlist" aria-labelledby="guest-next-vote">
      <h2 id="guest-next-vote">Your turn?</h2>
      <p>{pair ? `Start a new vote between ${pubs.get(ids[0]!)} and ${pubs.get(ids[1]!)}.` : "Pick two or three pubs for a new vote."} The guest list, time and notes stay here.</p>
      {!pair ? <div className="planShortlist__options">
        {[...pubs].map(([id, name]) => (
          <label className="planShortlist__option" key={id}>
            <input type="checkbox" checked={ids.includes(id)} disabled={ids.length >= PLAN_SHORTLIST_MAX && !ids.includes(id)}
              onChange={() => setSelected(ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id])} />
            {name}
          </label>
        ))}
      </div> : null}
      {ids.length < 2 ? <Button disabled>Preview my vote</Button> : (
        <Button asChild>
          <Link<string> prefetch={false} href={`/plan?shortlist=1&comparison=${encodeURIComponent(ids.join(","))}`}>Preview my vote</Link>
        </Button>
      )}
    </section>
  );
}

export default function CompletedPlanUsualLot() {
  const member = useCompletedMemberPlan();
  const crew = useSyncExternalStore(subscribeLastCrew, readLastCrew, () => null);
  if (!member) return null;
  if (member.role === "guest") return <GuestVote key={member.state.plan.id} stops={member.state.stops} />;
  if (!crew || crew.sourcePlanId !== member.state.plan.id || crew.names.length < 2) return null;

  return (
    <section className="lastCrewInvite" aria-label="Plan another night with your lot">
      <p className="lastCrewInvite__lede">
        Same lot again: <strong>{crew.names.join(", ")}</strong>
      </p>
      <Link
        href="/plan"
        className="lastCrewInvite__cta pressable"
        onClick={() => {
          trackEvent("next_night_committed", nextNightCommittedProps("completed_plan", crew));
        }}
      >
        Plan another night with them
      </Link>
    </section>
  );
}
