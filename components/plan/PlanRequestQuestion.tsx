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
    <section className="planComposerRecovery" aria-label="Choose a plan">
      <Heading>Which plan do you want?</Heading>
      <p>{canStart
        ? "If you start the new plan, the old one stays until you close this tab."
        : "This browser can't keep both."}</p>
      <p>Your plan: {existing}</p>
      <p>New plan: {request}</p>
      <div className="planComposerRecovery__actions">
        <Button ref={focusFirst ? focusOnMount : undefined} type="button" onClick={() => { kept.current = true; onKeep(); }}>Keep your plan</Button>
        {canStart ? <Button type="button" variant="secondary" onClick={onStart}>Start new plan</Button> : null}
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
    <section className="planComposerRecovery" aria-label="Switch plan">
      <p>{"This browser can't keep both plans. To use the new one, start over, then open its link again."}</p>
    </section>
  );
  return (
    <section className="planComposerRecovery" aria-label="Switch plan">
      <p>{alternative?.phase === "deferred" ? "Choose a plan before you edit."
        : onlyPlansHere ? "Your last plan stays until you close this tab." : "You also opened a new plan."}</p>
      {alternative?.phase === "deferred" && freshRequest ? <p>New plan: {requestId}</p> : null}
      <div className="planComposerRecovery__actions">
        {alternative?.phase === "deferred"
          ? <Button type="button" variant="secondary" onClick={onReview}>Choose plan</Button>
          : <Button type="button" variant="secondary" onClick={() => onSwitch()}>{startsRequest ? "Start new plan" : "Open last plan"}</Button>}
        {alternative?.phase === "ready" ? alternative.archived.map((_, index) => (
          <Button key={index} type="button" variant="secondary" onClick={() => onSwitch(index)}>Open earlier plan {index + 1}</Button>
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
    <section className="planComposerRecovery" aria-label="Choose a plan">
      <h1>Which plan do you want?</h1>
      <p>We saved both plans.</p>
      {waiting ? <p>New plan: {waiting}</p> : null}
      <div className="planComposerRecovery__actions">
        <Button type="button" onClick={onRestore}>Open first plan</Button>
        <Button type="button" variant="secondary" onClick={onContinue}>Open new plan</Button>
        <Button type="button" variant="secondary" onClick={onOpenCurrent}>Keep this plan</Button>
      </div>
      {error ? <p role="alert">{error}</p> : null}
    </section>
  );
}
