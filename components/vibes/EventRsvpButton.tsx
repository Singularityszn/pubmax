"use client";

import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { useEventRsvp } from "@/components/vibes/useEventRsvp";
import type { ListingOccurrence } from "@/lib/listingRsvp";
import "./event-rsvp.css";

export function EventRsvpButton({ occurrence, onSignIn }: { occurrence: ListingOccurrence; onSignIn: () => void }) {
  const { state, setStatus, signedIn } = useEventRsvp(occurrence);
  const viewer = useViewerSession();
  const summary = "summary" in state ? state.summary : undefined;
  const disabled = viewer.unresolved || (viewer.signedIn && (!signedIn || state.phase === "loading" || state.phase === "saving"));
  const choose = (status: "going" | "maybe" | "not_going") => {
    if (viewer.signedOut) onSignIn();
    else if (viewer.signedIn && signedIn) void setStatus(status);
  };
  return (
    <div className="eventRsvp">
      <div className="eventRsvpChoices" role="group" aria-label="Your listing answer" aria-busy={disabled}>
        <Button type="button" variant={summary?.status === "going" ? "secondary" : summary?.status ? "ghost" : "primary"}
          aria-pressed={summary?.status === "going"} disabled={disabled} onClick={() => choose("going")}>
          {summary?.status === "going" ? <Check aria-hidden="true" size={16} /> : null} Going
        </Button>
        <Button type="button" variant={summary?.status === "maybe" ? "secondary" : "ghost"} aria-pressed={summary?.status === "maybe"}
          disabled={disabled} onClick={() => choose("maybe")}>
          {summary?.status === "maybe" ? <Check aria-hidden="true" size={16} /> : null} Maybe
        </Button>
        <Button type="button" variant={summary?.status === "not_going" ? "secondary" : "ghost"} aria-pressed={summary?.status === "not_going"}
          disabled={disabled} onClick={() => choose("not_going")}>
          {summary?.status === "not_going" ? <Check aria-hidden="true" size={16} /> : null} Can&apos;t go
        </Button>
      </div>
      {summary && summary.goingCount > 0 ? <p aria-live="polite">{summary.goingCount} going{summary.matesGoing.length ? ` · ${summary.matesGoing.join(", ")} going` : ""}</p> : null}
      {state.phase === "failed" ? <p role="alert">{state.message}</p> : null}
    </div>
  );
}
