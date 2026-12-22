"use client";

import { lazy, Suspense, type ComponentProps } from "react";

import { PlanOpening, PlanPaintedHold } from "@/components/plan/PlanPubReturn";
import { useClientReady } from "@/lib/useClientReady";

// The document paints the form long before the composer's code arrives, and
// `React.lazy` leaves a chunk's styles out of the document. These are the
// styles of the empty form, in the composer's own import order.
import "./planAreaSelect.css";
import "@/components/ui/chip.css";
import "./planAreaStep.css";
import "./planPubPicker.css";
import "./planAddMorePubs.css";
import "./planCreateSheet.css";
import "./planCoverSlot.css";
import "./planWhen.css";

/** Settles once the page has loaded, or at the reader's first touch, key or focus. */
function composerWanted(): Promise<void> {
  if (document.readyState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const listening = new AbortController();
    const want = () => { listening.abort(); resolve(); };
    // Not in the capture phase, where every image and stylesheet reports its own load.
    window.addEventListener("load", want, { signal: listening.signal });
    for (const type of ["pointerdown", "keydown", "focusin"]) {
      window.addEventListener(type, want, { capture: true, signal: listening.signal });
    }
  });
}

const Composer = lazy(async () => {
  if (typeof window !== "undefined") await composerWanted();
  return import("./PlanComposer");
});

/** The document paints this just before the form it carries, so a clean visit sees no opening line there. */
function ComposerWait() {
  return useClientReady() ? <PlanOpening /> : <PlanPaintedHold />;
}

export default function PlanComposerEntry(props: ComponentProps<typeof Composer>) {
  return (
    <Suspense fallback={<ComposerWait />}>
      <Composer {...props} />
    </Suspense>
  );
}
