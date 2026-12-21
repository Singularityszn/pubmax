import { useEffect, useRef } from "react";

import { focusPlanHeading } from "@/components/plan/PlanOwnerHoldChoice";
import { Button } from "@/components/ui/button";

const focusOnMount = (button: HTMLButtonElement | null) => button?.focus();

/** A new request never replaces a saved plan until the reader answers this. */
export default function PlanRequestQuestion({ existing, savedPub, request, error, focusFirst, besideForm, onKeep, onStart }: {
  existing: string;
  /** False for a plan that holds only words. */
  savedPub: boolean;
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
  useEffect(() => () => { if (kept.current) focusPlanHeading(); }, []);
  const Heading = besideForm ? "h2" : "h1";
  return (
    <section className="planComposerRecovery" aria-label="Choose a planning request">
      <Heading>Which plan would you like to use?</Heading>
      <p>You have a saved plan and a new request. {savedPub ? "Your saved pub and requirements stay" : "Your requirements stay"} with your saved plan.</p>
      <p>Existing plan: {existing}</p>
      <p>New request: {request}</p>
      <div className="planComposerRecovery__actions">
        <Button ref={focusFirst ? focusOnMount : undefined} type="button" onClick={() => { kept.current = true; onKeep(); }}>Keep your existing plan</Button>
        <Button type="button" variant="secondary" onClick={onStart}>Start the new request</Button>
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
      <p>Both requests are saved. Choose which one to open.</p>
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
