"use client";

import dynamic from "next/dynamic";
import { useId } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { useEventRsvp } from "@/components/vibes/useEventRsvp";
import { listingReplyLine, type ListingOccurrence } from "@/lib/listingRsvp";
import "./event-rsvp.css";

const ListingNight = dynamic(() => import("@/components/vibes/ListingNight"));

type Reply = "going" | "maybe" | "not_going";

export function EventRsvpButton({ occurrence, onSignIn, canPlan }: { occurrence: ListingOccurrence; onSignIn: () => void; canPlan: boolean }) {
  const { state, setStatus, signedIn } = useEventRsvp(occurrence);
  const viewer = useViewerSession();
  const summary = "summary" in state ? state.summary : undefined;
  const selected = state.phase === "saving" ? state.pendingStatus : summary?.status;
  const scopeId = useId();
  const replyLine = listingReplyLine(state);
  const disabled = viewer.unresolved || (viewer.signedIn && (!signedIn || state.phase === "loading" || state.phase === "saving"));
  function variant(status: Reply) {
    if (selected) return status === selected ? "secondary" : "ghost";
    if (canPlan) return "secondary";
    return status === "going" && state.phase !== "failed" ? "primary" : "ghost";
  }
  const choose = (status: Reply) => {
    if (viewer.signedOut) onSignIn();
    else if (viewer.signedIn && signedIn) void setStatus(status);
  };
  return (
    <div className="eventRsvp">
      <div className="eventRsvpChoices" role="group" aria-label="Your reply" aria-describedby={scopeId} aria-busy={disabled}>
        <Button type="button" variant={variant("going")}
          aria-pressed={selected === "going"} disabled={disabled} onClick={() => choose("going")}>
          {selected === "going" ? <Check aria-hidden="true" size={16} /> : null} Going
        </Button>
        <Button type="button" variant={variant("maybe")} aria-pressed={selected === "maybe"}
          disabled={disabled} onClick={() => choose("maybe")}>
          {selected === "maybe" ? <Check aria-hidden="true" size={16} /> : null} Maybe
        </Button>
        <Button type="button" variant={variant("not_going")} aria-pressed={selected === "not_going"}
          disabled={disabled} onClick={() => choose("not_going")}>
          {selected === "not_going" ? <Check aria-hidden="true" size={16} /> : null} Can&apos;t go
        </Button>
      </div>
      {replyLine ? <p aria-live="polite">{replyLine}</p> : null}
      <p id={scopeId}>{canPlan ? "Replies and plans are separate. They don’t book a place." : "This doesn’t book a place or change your plan reply."}</p>
      {state.phase === "failed" ? <p role="alert">{state.message}</p> : null}
      {viewer.signedIn && signedIn ? <ListingNight occurrence={occurrence} /> : null}
    </div>
  );
}
