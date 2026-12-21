"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { PLAN_DESCRIBE_PARAM, PLAN_MANUAL_ENTRY_PARAM, PLAN_OCCASION_PARAM, PLAN_QUERY_PARAM } from "@/lib/mapArrivalParams";
import { replacePlanCityInLocation } from "@/lib/planDestinationCity";
import { parsePlanDraftEnvelope, PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY } from "@/lib/planDraft";
import { parsePlanIntakeDraft, PLAN_INTAKE_STORAGE_KEY } from "@/lib/planIntake";
import { parsePlanningIntent } from "@/lib/planningIntent";
import { chooseOwnerPlan, keepOpenRequestInFront, readPlanOwnerHold, readServerPlanOwnerHold, subscribePlanOwnerHold, waitingOwnerPlan } from "@/lib/planOwnerHold";
import { parsePlanRouteDraftEnvelope, PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY } from "@/lib/planRouteDraft";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

import "./planComposerRecovery.css";

const QUESTION = "Which plan would you like to use?";

/** Takes the request out of the address, so the page cannot start it again. */
export function dropPlanRequestFromAddress(): void {
  const url = new URL(window.location.href);
  for (const parameter of [PLAN_QUERY_PARAM, PLAN_DESCRIBE_PARAM, PLAN_OCCASION_PARAM, PLAN_MANUAL_ENTRY_PARAM]) {
    url.searchParams.delete(parameter);
  }
  window.history.replaceState(window.history.state, "", url);
}

/** An answered question is gone, so the reader starts at the heading of the plan they chose. */
export function focusPlanHeading(): void {
  const heading = document.querySelector<HTMLElement>("main h1");
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus();
}

/** What the older Plan is called here, or null when nothing in it can still be opened. */
function olderPlanLine(records: Record<string, string | null> | null): string | null {
  if (!records) return null;
  const route = parsePlanRouteDraftEnvelope(records[PLAN_ROUTE_DRAFT_V2_KEY]!, records[PLAN_ROUTE_DRAFT_KEY]!);
  const draft = parsePlanDraftEnvelope(records[PLAN_DRAFT_V2_KEY]!, records[PLAN_DRAFT_KEY]!);
  const pub = route?.value.stops[0]?.venueName || draft?.draft.stops[0]?.venueName;
  if (pub) return `Your older plan starts at ${pub}.`;
  return route || draft || parsePlanIntakeDraft(records[PLAN_INTAKE_STORAGE_KEY]!) || parsePlanningIntent(records[PLANNING_INTENT_STORAGE_KEY] ?? "")
    ? "Your older plan is saved too." : null;
}

/** The owner came back to a Plan that waited, with a newer one in front. The form below stays as it is until they answer. */
export default function PlanOwnerHoldChoice({ owner, openRequest, requestAsks }: {
  owner: string | null;
  /** The form below was opened for a request in the address. */
  openRequest: boolean;
  /** The same question about a new request came above the open form by itself. */
  requestAsks: boolean;
}) {
  const hold = useSyncExternalStore(subscribePlanOwnerHold, readPlanOwnerHold, readServerPlanOwnerHold);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => openRequest ? keepOpenRequestInFront() : undefined, [openRequest]);
  // The hold says when storage has to be read again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const line = useMemo(() => owner ? olderPlanLine(waitingOwnerPlan(safeLocalStorage(), safeSessionStorage(), owner)) : null, [hold, owner]);
  const announcement = useRef<HTMLParagraphElement>(null);
  const answered = useRef(false);
  useEffect(() => {
    if (announcement.current) announcement.current.textContent = line || requestAsks ? QUESTION : "";
    if (line || !answered.current) return;
    answered.current = false;
    focusPlanHeading();
  }, [line, requestAsks]);
  function choose(choice: "newer" | "older") {
    if (choice === "older") {
      dropPlanRequestFromAddress();
      replacePlanCityInLocation(null);
    }
    answered.current = chooseOwnerPlan(safeLocalStorage(), safeSessionStorage(), owner!, choice);
    setFailed(!answered.current);
  }
  return <>
    {line ? <section className="planComposerRecovery" aria-label="Choose a plan">
      <h2>{QUESTION}</h2>
      <p>The plan below is your newest. {line}</p>
      <div className="planComposerRecovery__actions">
        <Button type="button" onClick={() => choose("newer")}>Keep the newest plan</Button>
        <Button type="button" variant="secondary" onClick={() => choose("older")}>Open the older plan</Button>
      </div>
      {failed ? <p role="alert">We could not switch plans. Try again.</p> : null}
    </section> : null}
    {/* Mounted before the question, because a live region speaks a change. */}
    <p ref={announcement} className="planComposer__srOnly" role="status" />
  </>;
}
