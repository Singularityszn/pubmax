"use client";

import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { isPlanOrInvite, nightPanel } from "@/lib/planPrompt";

import { Button } from "@/components/ui/button";
import { FOCUS_TRAP_EXEMPT_ATTRIBUTE } from "@/lib/useFocusTrap";
import { dismissLeftLive, liveSharesLeftLive, subscribeLiveShare } from "@/lib/planLiveLocationShare";
import "@/components/native/nativePushPrompt.css";

const NONE: ReturnType<typeof liveSharesLeftLive> = [];
const CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });

// Keep this safety notice in the scrollable content of the current plan.
// Only watch for a night panel opening or closing while a warning is owed.
function NoticePosition({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [slot] = useState(() => {
    const node = document.createElement("div");
    node.className = "liveLocationSlot";
    return node;
  });
  useLayoutEffect(() => {
    const place = () => {
      const panel = nightPanel() ?? (isPlanOrInvite(pathname) ? document.querySelector("main") : null);
      const parent = panel ?? document.body;
      if (slot.parentElement === parent) return;
      parent.prepend(slot);
      if (panel) slot.scrollIntoView({ block: "nearest" });
    };
    place();
    const observer = new MutationObserver(place);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      slot.remove();
    };
  }, [pathname, slot]);
  return createPortal(children, slot);
}

/** Shown after an account leaves the device before its live location Stop went through. */
export default function LiveLocationLeftNotice() {
  const left = useSyncExternalStore(subscribeLiveShare, liveSharesLeftLive, () => NONE);
  const share = left[0];
  if (!share) return null;
  const until = share.endsAt ? `until ${CLOCK.format(new Date(share.endsAt))}` : "until the night ends";
  return (
    <NoticePosition>
      <div className="nativePushPrompt nativePushPrompt--permission" {...{ [FOCUS_TRAP_EXEMPT_ATTRIBUTE]: "" }}>
        <div className="nativePushPrompt__card" role="alertdialog" aria-modal="false" aria-labelledby="live-location-left-title" aria-describedby="live-location-left-body">
          <p id="live-location-left-title" className="nativePushPrompt__title">Your location may still be on</p>
          <p id="live-location-left-body" className="nativePushPrompt__body">
            You left that account before your location was off. Your group may still see your last spot {until}. Sign back in to that account and tap Stop sharing.
          </p>
          <div className="nativePushPrompt__actions">
            <Button variant="secondary" onClick={() => dismissLeftLive(share.planId)}>OK</Button>
          </div>
        </div>
      </div>
    </NoticePosition>
  );
}
