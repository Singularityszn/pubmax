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

export function EventRsvpButton({ occurrence, onSignIn }: { occurrence: ListingOccurrence; onSignIn: () => void }) {
  const { state, setStatus, signedIn } = useEventRsvp(occurrence);
  const viewer = useViewerSession();
  const summary = "summary" in state ? state.summary : undefined;
  const selected = state.phase === "saving" ? state.pendingStatus : summary?.status;
  const scopeId = useId();
  const replyLine = listingReplyLine(state);
  const disabled = viewer.unresolved || (viewer.signedIn && (!signedIn || state.phase === "loading" || state.phase === "saving"));
  const choose = (status: "going" | "maybe" | "not_going") => {
    if (viewer.signedOut) onSignIn();
    else if (viewer.signedIn && signedIn) void setStatus(status);
  };
  return (
    <div className="eventRsvp">
      <div className="eventRsvpChoices" role="group" aria-label="Your listing answer" aria-describedby={scopeId} aria-busy={disabled}>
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
      {replyLine ? <p aria-live="polite">{replyLine}</p> : null}
      <p id={scopeId}>Your event reply doesn’t reserve a place or change your Plan reply.</p>
      {state.phase === "failed" ? <p role="alert">{state.message}</p> : null}
      {viewer.signedIn && signedIn ? <ListingNight occurrence={occurrence} /> : null}
    </div>
  );
}
