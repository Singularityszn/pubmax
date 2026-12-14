"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ArrowUp, X } from "lucide-react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { Chip } from "@/components/ui/chip";
import { IconButton } from "@/components/ui/icon-button";
import { samePathWithQuery } from "@/lib/appLink";
import { useClientReady } from "@/lib/useClientReady";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { PubPalMascot } from "./PubPalMascot";
import PalSignInGate from "./PalSignInGate";
import { useOwnPal } from "./useOwnPal";
import "./palSheet.css";

const PAL_SHEET_ASKS = [
  "Cheapest pint in Soho",
  "Guinness in Camden for 4",
  "3 stops in Borough under £6",
  "Today's Golden Pint",
] as const;

const ASK_LIMIT = 500;

function palAskHref(text: string): string {
  return samePathWithQuery("/pal/chat", new URLSearchParams({ ask: text }).toString());
}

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
  const { user, providerAuthState } = useAuth();
  const viewer = useViewerSession();
  const clientReady = useClientReady();
  const signedOut = clientReady && viewer.signedOut && !user;
  // Same rule as the chat page: until the session answers, no composer and
  // no sign-in claim. The sheet used to flash its ask box, then the gate.
  const checking = !user && !signedOut && (!clientReady || viewer.unresolved);
  const pal = useOwnPal();
  const sheetRef = useRef<HTMLElement>(null);
  const titleId = useId();
  const [text, setText] = useState("");
  const close = () => router.back();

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

  function ask(question: string): void {
    const trimmed = question.trim();
    if (!trimmed || trimmed.length > ASK_LIMIT) return;
    // A full load, so a chat already open under the sheet mounts again and
    // sends the ask. A soft push would keep its state and drop the ask.
    window.location.assign(palAskHref(trimmed));
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    ask(text);
  }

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
        ) : checking ? (
          <div className="palSheetBody" aria-busy={providerAuthState !== "unavailable"}>
            <p className="palSheetBubble" role="status">
              {providerAuthState === "unavailable"
                ? "We couldn't check your account. Close this and try again."
                : "Checking your account…"}
            </p>
          </div>
        ) : (
          <>
            <div className="palSheetBody">
              <div className="palSheetHero">
                <PubPalMascot species={pal?.appearance.species} size={84} circular priority className="palSheetMascot" />
                <p className="palSheetBubble">Where are we drinking tonight?</p>
              </div>
              <div className="palSheetAsks" role="group" aria-label="Ask Pal one of these">
                {PAL_SHEET_ASKS.map((question) => (
                  <Chip key={question} onClick={() => ask(question)}>{question}</Chip>
                ))}
              </div>
              {/* A full document load, so the link reaches the Pal page, not this sheet. */}
              <a className="palSheetMore" href="/pal">Your Pal&apos;s look and memory</a>
            </div>
            <form className="palSheetComposer" onSubmit={submit}>
              <input
                aria-label="Ask Pal"
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder="Four of us, Soho, 8pm"
                autoComplete="off"
                enterKeyHint="send"
                maxLength={ASK_LIMIT}
              />
              <IconButton variant="primary" type="submit" aria-label="Send" disabled={!text.trim()}>
                <ArrowUp size={20} aria-hidden="true" />
              </IconButton>
            </form>
          </>
        )}
      </section>
    </div>
  );
}
