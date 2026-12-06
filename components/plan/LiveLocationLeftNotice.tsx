"use client";

import { useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { FOCUS_TRAP_EXEMPT_ATTRIBUTE } from "@/lib/useFocusTrap";
import { dismissLeftLive, liveSharesLeftLive, subscribeLiveShare } from "@/lib/planLiveLocationShare";
import "@/components/native/nativePushPrompt.css";

const NONE: ReturnType<typeof liveSharesLeftLive> = [];
const CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });

/** Shown after an account leaves the device before its live location Stop went through. */
export default function LiveLocationLeftNotice() {
  const left = useSyncExternalStore(subscribeLiveShare, liveSharesLeftLive, () => NONE);
  const share = left[0];
  if (!share) return null;
  const until = share.endsAt ? `until ${CLOCK.format(new Date(share.endsAt))}` : "until the night ends";
  return (
    <div className="nativePushPrompt nativePushPrompt--permission" {...{ [FOCUS_TRAP_EXEMPT_ATTRIBUTE]: "" }}>
      <div className="nativePushPrompt__card" role="alertdialog" aria-modal="false" aria-labelledby="live-location-left-title" aria-describedby="live-location-left-body">
        <p id="live-location-left-title" className="nativePushPrompt__title">Your location may still be on</p>
        <p id="live-location-left-body" className="nativePushPrompt__body">
          We couldn&apos;t switch off your live location before you left that account. Your crew may still see your last spot {until}. Sign back in to that account and tap Stop sharing to clear it now.
        </p>
        <div className="nativePushPrompt__actions">
          <Button variant="secondary" onClick={() => dismissLeftLive(share.planId)}>Got it</Button>
        </div>
      </div>
    </div>
  );
}
