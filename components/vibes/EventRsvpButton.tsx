"use client";

import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useEventRsvp } from "@/components/vibes/useEventRsvp";
import type { ListingOccurrence } from "@/lib/listingRsvp";

export function EventRsvpButton({ occurrence, onSignIn }: { occurrence: ListingOccurrence; onSignIn: () => void }) {
  const { state, setStatus, signedIn } = useEventRsvp(occurrence);
  const summary = "summary" in state ? state.summary : undefined;
  const disabled = signedIn && (state.phase === "loading" || state.phase === "saving");
  const choose = (status: "going" | "maybe" | "not_going") => signedIn ? void setStatus(status) : onSignIn();
  return (
    <div>
      <div role="group" aria-label="Your listing answer">
        <Button type="button" variant={summary?.status === "going" ? "secondary" : "primary"}
          aria-pressed={summary?.status === "going"} disabled={disabled} onClick={() => choose("going")}>
          {summary?.status === "going" ? <Check aria-hidden="true" size={16} /> : null} Going
        </Button>
        <Button type="button" variant="ghost" aria-pressed={summary?.status === "maybe"}
          disabled={disabled} onClick={() => choose("maybe")}>Maybe</Button>
        <Button type="button" variant="ghost" aria-pressed={summary?.status === "not_going"}
          disabled={disabled} onClick={() => choose("not_going")}>Can&apos;t go</Button>
      </div>
      {summary ? <p aria-live="polite">{summary.goingCount} going{summary.matesGoing.length ? ` · ${summary.matesGoing.join(", ")}` : ""}</p> : null}
      {state.phase === "failed" ? <p role="alert">{state.message}</p> : null}
    </div>
  );
}
