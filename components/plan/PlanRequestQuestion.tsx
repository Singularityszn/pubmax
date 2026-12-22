import { useEffect, useRef, useState } from "react";

import { focusPlanHeading } from "@/components/plan/PlanOwnerHoldChoice";
import { Button } from "@/components/ui/button";
import type { OnboardingAlternative } from "@/lib/planOnboardingRecovery";
import { canSetPlanAside } from "@/lib/planOnboardingRecoveryStorage";
import { safeSessionStorage } from "@/lib/safeStorage";

const useCanSetPlanAside = () => useState(() => canSetPlanAside(safeSessionStorage()))[0];

const focusOnMount = (button: HTMLButtonElement | null) => button?.focus();

/** A new request never replaces a saved plan until the reader answers this. */
export default function PlanRequestQuestion({ existing, request, error, focusFirst, besideForm, onKeep, onStart }: {
  existing: string;
  request: string | null;
  error: string;
  /** The reader opened the question, so it takes the focus of the button they pressed. */
  focusFirst: boolean;
  /** The form below has the heading of the page. */
  besideForm: boolean;
  onKeep: () => void;
  onStart: () => void;
}) {
  const kept = useRef(false);
  const canStart = useCanSetPlanAside();
  useEffect(() => () => { if (kept.current) focusPlanHeading(); }, []);
  const Heading = besideForm ? "h2" : "h1";
  return (
    <section className="planComposerRecovery" aria-label="Choose a planning request">
      <Heading>Which plan would you like to use?</Heading>
      <p>You have a plan and a new request. {canStart
        ? "If you start the new request, we'll keep your plan until you close this tab."
        : "This browser can't hold both."}</p>
      <p>Existing plan: {existing}</p>
      <p>New request: {request}</p>
      <div className="planComposerRecovery__actions">
        <Button ref={focusFirst ? focusOnMount : undefined} type="button" onClick={() => { kept.current = true; onKeep(); }}>Keep your existing plan</Button>
        {canStart ? <Button type="button" variant="secondary" onClick={onStart}>Start the new request</Button> : null}
      </div>
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}

/** The way back to the plan a switch set aside, or on to the request that waits. */
export function PlanSwitchOffer({ alternative, requestId, freshRequest, error, onSwitch, onReview }: {
  alternative: OnboardingAlternative | null;
  requestId: string | null;
  freshRequest: boolean;
  error: string;
  /** Without an index, the plan or request that this section names. */
  onSwitch: (archiveIndex?: number) => void;
  onReview: () => void;
}) {
  const canStart = useCanSetPlanAside();
  const onlyPlansHere = alternative && !freshRequest && (!requestId || alternative.currentRequestId === requestId);
  const startsRequest = !alternative || freshRequest || (requestId && alternative.otherRequestId === requestId);
  if (!alternative && !canStart) return (
    <section className="planComposerRecovery" aria-label="Switch planning request">
      <p>{"This browser can't hold your new request beside this plan. To use it, start over in Plan, then open the request again."}</p>
    </section>
  );
  return (
    <section className="planComposerRecovery" aria-label="Switch planning request">
      <p>{alternative?.phase === "deferred" ? "This plan is read-only while both plans wait for review."
        : onlyPlansHere ? "Your previous plan is kept until you close this tab." : "Your new request is separate from this plan."}</p>
      {alternative?.phase === "deferred" && freshRequest ? <p>Your new request is waiting: {requestId}</p> : null}
      <div className="planComposerRecovery__actions">
        {alternative?.phase === "deferred"
          ? <Button type="button" variant="secondary" onClick={onReview}>Review both plans</Button>
          : <Button type="button" variant="secondary" onClick={() => onSwitch()}>{startsRequest ? "Start the new request" : "Restore previous plan"}</Button>}
        {alternative?.phase === "ready" ? alternative.archived.map((_, index) => (
          <Button key={index} type="button" variant="secondary" onClick={() => onSwitch(index)}>Restore earlier plan {index + 1}</Button>
        )) : null}
      </div>
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}

/** Both requests survive a switch that stopped halfway. */
export function PlanInterruptedSwitch({ waiting, error, onRestore, onContinue, onOpenCurrent }: {
  /** A newer request that has not been opened yet. */
  waiting: string | null;
  error: string;
  onRestore: () => void;
  onContinue: () => void;
  onOpenCurrent: () => void;
}) {
  return (
    <section className="planComposerRecovery" aria-label="Recover planning requests">
      <h1>Your plan switch was interrupted.</h1>
      <p>Both plans are still here. Choose which one to open.</p>
      {waiting ? <p>Your new request is waiting: {waiting}</p> : null}
      <div className="planComposerRecovery__actions">
        <Button type="button" onClick={onRestore}>Restore the plan before the switch</Button>
        <Button type="button" variant="secondary" onClick={onContinue}>Continue switching plans</Button>
        <Button type="button" variant="secondary" onClick={onOpenCurrent}>Open current plan</Button>
      </div>
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
