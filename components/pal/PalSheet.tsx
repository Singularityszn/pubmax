"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { pourInto } from "@/lib/motionPath";
import { useClientReady } from "@/lib/useClientReady";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { PubPalMascot } from "./PubPalMascot";
import { PalNightChoices, PalNightField, PalSendButton, sendPalAsk } from "./PalNightAsk";
import PalSignInGate from "./PalSignInGate";
import { useOwnPal } from "./useOwnPal";
import { usePalUsual } from "./usePalUsual";
import "./palSheet.css";

/**
 * Pal over the current screen. A link to /pal inside the app opens this sheet
 * (app/@modal/(.)pal). A fresh load of /pal still opens the full Pal page.
 * The slot keeps its last page through later navigations, so the sheet shows
 * only while the address is /pal.
 */
export default function PalSheet() {
  return usePathname() === "/pal" ? <PalSheetDialog /> : null;
}

function PalSheetDialog() {
  const router = useRouter();
  const { user, providerAuthState, retryIdentity } = useAuth();
  const viewer = useViewerSession();
  const clientReady = useClientReady();
  const signedOut = clientReady && viewer.signedOut && !user;
  const unavailable = providerAuthState === "unavailable";
  const sheetRef = useRef<HTMLElement>(null);
  const titleId = useId();
  const closing = useRef(false);
  // The panel pours back into the Pal button it came from, then the page steps back.
  const close = () => {
    if (closing.current) return;
    closing.current = true;
    const sheet = sheetRef.current;
    const from = window.location.pathname;
    sheet?.parentElement?.setAttribute("data-closing", "");
    void pourInto(sheet, ".palDoor").finally(() => {
      if (sheet?.isConnected && window.location.pathname === from) router.back();
    });
  };

  useFocusTrap(true, sheetRef);
  // Capture, so the map's own Escape under the sheet does not also step back.
  useDismissOnEscape(true, close, sheetRef, true);
  useEffect(() => {
    // Focus lands on the sheet, not on Close, so no ring paints on open.
    const frame = requestAnimationFrame(() => {
      const sheet = sheetRef.current;
      if (sheet && !sheet.contains(document.activeElement)) sheet.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    // The trap makes the sheet's siblings inert, so the layer itself takes the
    // tap outside the sheet. Escape and Close are the keyboard ways out.
    <div className="palSheetLayer" onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section ref={sheetRef} className="palSheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} data-pal-sheet="">
        <header className="palSheetHeader">
          <h2 id={titleId}>Pub Pal</h2>
          <IconButton variant="ghost" aria-label="Close Pub Pal" onClick={close}>
            <X size={20} aria-hidden="true" />
          </IconButton>
        </header>
        {signedOut ? (
          <div className="palSheetBody">
            <PalSignInGate onDismiss={close} />
          </div>
        ) : !user ? (
          <div className="palSheetBody" aria-busy={!unavailable}>
            <p className="palSheetBubble" role="status">
              {unavailable ? "We couldn't check your account." : "Checking your account…"}
            </p>
            {unavailable && <Button onClick={retryIdentity}>Try again</Button>}
          </div>
        ) : (
          <PalSheetAsk key={user.id} />
        )}
      </section>
    </div>
  );
}

function PalSheetAsk() {
  const pal = useOwnPal();
  const { usual, retry } = usePalUsual();
  const [ask, setAsk] = useState("");
  return (
    <>
      <div className="palSheetBody">
        <div className="palSheetHero">
          <PubPalMascot species={pal?.appearance.species} size={84} circular priority className="palSheetMascot" />
          <p className="palSheetBubble">
            {pal ? `${pal.name} here. What's the plan?` : "What's the plan?"}
          </p>
        </div>
        <PalNightChoices ask={ask} onAsk={setAsk} usual={usual} onRetry={retry} />
        {/* A full document load, so the link reaches the Pal page, not this sheet. */}
        <a className="palSheetMore" href="/pal">Your Pal&apos;s look and memory</a>
      </div>
      <div className="palSheetComposer">
        <PalNightField ask={ask} onAsk={setAsk} onSend={() => sendPalAsk(ask)} action={<PalSendButton ask={ask} />} />
      </div>
    </>
  );
}
