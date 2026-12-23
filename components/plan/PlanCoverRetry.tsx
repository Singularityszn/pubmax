"use client";

import { useRef, useState } from "react";

import { savePendingPlanCover, type UnsavedPlanCover } from "@/components/plan/planCoverPreset";
import { Button } from "@/components/ui/button";

const focusOnMount = (heading: HTMLHeadingElement | null) => heading?.focus();

/** The plan is saved and only its cover is not, so only the cover can be sent again. */
export default function PlanCoverRetry({ unsaved, onOpenPlan }: { unsaved: UnsavedPlanCover; onOpenPlan: () => void }) {
  const [message, setMessage] = useState(unsaved.message);
  const [sending, setSending] = useState(false);
  const left = useRef(false);

  function openPlan() {
    left.current = true;
    onOpenPlan();
  }

  async function sendCover() {
    if (sending) return;
    setSending(true);
    setMessage("");
    const still = await savePendingPlanCover(unsaved.planId, unsaved.cover);
    if (!still) {
      if (!left.current) openPlan();
      return;
    }
    setMessage(still.message);
    setSending(false);
  }

  return (
    <section className="planComposerRecovery" aria-label="Plan cover not saved">
      <h1 ref={focusOnMount} tabIndex={-1}>Your plan is saved, but its cover isn&apos;t.</h1>
      {message ? <p role="alert">{message}</p> : null}
      <p>To pick another cover or change the night, open the plan and tap Edit plan.</p>
      <div className="planComposerRecovery__actions">
        {/* A disabled button drops focus, so it holds still another way. */}
        <Button type="button" aria-disabled={sending || undefined} onClick={() => void sendCover()}>{sending ? "Saving the cover…" : "Try the cover again"}</Button>
        <Button type="button" variant="secondary" onClick={openPlan}>Open the plan</Button>
      </div>
    </section>
  );
}
