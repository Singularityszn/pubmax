"use client";

import { useEffect, useState } from "react";
import { authAvatarInitials } from "@/lib/authAvatarInitials";
import { isPlanInviteRsvpSummary, RSVP_STATUSES, type PlanInviteRsvpSummary } from "@/lib/planInvite";
import { PLAN_HTTP_ONLY_SESSION } from "@/lib/planSessionCapability";

const LABELS = { going: "Going", maybe: "Maybe" };

export default function PlanHostRsvpTally({ planId, memberToken }: { planId: string; memberToken: string }) {
  const [summary, setSummary] = useState<PlanInviteRsvpSummary | null>(null);

  useEffect(() => {
    let pending: AbortController | undefined;
    const refresh = async () => {
      pending?.abort();
      const request = new AbortController();
      pending = request;
      try {
        const response = await fetch(`/api/plans/${planId}/invite-rsvp`, {
          headers: memberToken === PLAN_HTTP_ONLY_SESSION ? undefined : { authorization: `Bearer ${memberToken}` },
          signal: request.signal,
        });
        const data: unknown = await response.json();
        if (!request.signal.aborted) setSummary(response.ok && isPlanInviteRsvpSummary(data) ? data : null);
      } catch {
        if (!request.signal.aborted) setSummary(null);
      }
    };

    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      pending?.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [memberToken, planId]);

  if (!summary) return null;
  return (
    <div className="planHostRsvpTally" role="group" aria-label="RSVPs">
      {RSVP_STATUSES.map((status) => {
        const guests = summary.guests.filter((guest) => guest.status === status).slice(0, 3);
        return (
          <div className="planHostRsvpTally__group" key={status}>
            <span><strong>{summary.counts[status]}</strong> {LABELS[status]}</span>
            {guests.length ? (
              <ul className="planHostRsvpTally__faces" aria-label={`${LABELS[status]} guests`}>
                {guests.map((guest) => (
                  <li key={guest.id} aria-label={guest.displayName} title={guest.displayName}>
                    <span aria-hidden="true">{authAvatarInitials(guest.displayName)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
