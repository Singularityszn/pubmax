"use client";

import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { useEventRsvp } from "@/components/vibes/useEventRsvp";
import { listingGoingLine, type ListingOccurrence } from "@/lib/listingRsvp";
import "./event-rsvp.css";

export function EventRsvpButton({ occurrence, onSignIn }: { occurrence: ListingOccurrence; onSignIn: () => void }) {
  const { state, setStatus, signedIn } = useEventRsvp(occurrence);
  const viewer = useViewerSession();
  const summary = "summary" in state ? state.summary : undefined;
  const selected = state.phase === "saving" ? state.pendingStatus : summary?.status;
  const goingLine = summary ? listingGoingLine(summary) : null;
  const disabled = viewer.unresolved || (viewer.signedIn && (!signedIn || state.phase === "loading" || state.phase === "saving"));
  const choose = (status: "going" | "maybe" | "not_going") => {
    if (viewer.signedOut) onSignIn();
    else if (viewer.signedIn && signedIn) void setStatus(status);
  };
  return (
    <div className="eventRsvp">
      <div className="eventRsvpChoices" role="group" aria-label="Your listing answer" aria-busy={disabled}>
        <Button type="button" variant={selected === "going" ? "secondary" : selected || state.phase === "failed" ? "ghost" : "primary"}
          aria-pressed={selected === "going"} disabled={disabled} onClick={() => choose("going")}>
          {selected === "going" ? <Check aria-hidden="true" size={16} /> : null} Going
        </Button>
        <Button type="button" variant={selected === "maybe" ? "secondary" : "ghost"} aria-pressed={selected === "maybe"}
          disabled={disabled} onClick={() => choose("maybe")}>
          {selected === "maybe" ? <Check aria-hidden="true" size={16} /> : null} Maybe
        </Button>
        <Button type="button" variant={selected === "not_going" ? "secondary" : "ghost"} aria-pressed={selected === "not_going"}
          disabled={disabled} onClick={() => choose("not_going")}>
          {selected === "not_going" ? <Check aria-hidden="true" size={16} /> : null} Can&apos;t go
        </Button>
      </div>
      {goingLine ? <p aria-live="polite">{goingLine}</p> : null}
      {state.phase === "failed" ? <p role="alert">{state.message}</p> : null}
    </div>
  );
}
