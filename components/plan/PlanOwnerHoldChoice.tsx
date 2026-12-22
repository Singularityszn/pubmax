"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { PLAN_DESCRIBE_PARAM, PLAN_MANUAL_ENTRY_PARAM, PLAN_OCCASION_PARAM, PLAN_QUERY_PARAM } from "@/lib/mapArrivalParams";
import { replacePlanCityInLocation } from "@/lib/planDestinationCity";
import { parsePlanDraftEnvelope, PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY } from "@/lib/planDraft";
import { parsePlanIntakeDraftWithMetadata, PLAN_INTAKE_STORAGE_KEY } from "@/lib/planIntake";
import { parsePlanningIntent } from "@/lib/planningIntent";
import { chooseOwnerPlan, keepOpenRequestInFront, type OwnerPlan, ownerPlansToChoose, readPlanOwnerHold, readServerPlanOwnerHold, subscribePlanOwnerHold } from "@/lib/planOwnerHold";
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

function openPlan({ records }: OwnerPlan) {
  const route = parsePlanRouteDraftEnvelope(records[PLAN_ROUTE_DRAFT_V2_KEY]!, records[PLAN_ROUTE_DRAFT_KEY]!);
  const draft = parsePlanDraftEnvelope(records[PLAN_DRAFT_V2_KEY]!, records[PLAN_DRAFT_KEY]!);
  const intake = parsePlanIntakeDraftWithMetadata(records[PLAN_INTAKE_STORAGE_KEY]!);
  const intent = parsePlanningIntent(records[PLANNING_INTENT_STORAGE_KEY] ?? "");
  return {
    opens: Boolean(route || draft || intake || intent),
    pub: route?.value.stops[0]?.venueName || draft?.draft.stops[0]?.venueName,
    savedAt: Math.max(0, ...[route?.savedAt, draft?.savedAt, intake?.savedAt, intent?.acceptedAt].map((at) => Date.parse(at ?? "") || 0)),
  };
}

/** What the two Plans are called here, or null when nothing in the waiting one can still be opened. */
function planChoice(plans: ReturnType<typeof ownerPlansToChoose>) {
  if (!plans) return null;
  const [front, waiting] = [openPlan(plans.front), openPlan(plans.waiting)];
  if (!waiting.opens) return null;
  // A form with nothing in it yet is the newest.
  const isNew = !front.opens;
  if (isNew || (front.savedAt && waiting.savedAt && front.savedAt !== waiting.savedAt)) {
    // Another tab of the owner can bring their older Plan to the front.
    const [below, other] = isNew || front.savedAt > waiting.savedAt ? ["newest", "older"] : ["older", "newest"];
    return {
      ...plans,
      line: `The plan below is your ${below === "newest" ? "newest" : "older one"}. Your ${other} plan ${waiting.pub ? `starts at ${waiting.pub}` : "is here too"}.`,
      keep: `Keep the ${below} plan`, open: `Open the ${other} plan`,
    };
  }
  // An old record has no time, so each Plan has only the name of its first pub.
  const named = front.pub !== waiting.pub;
  return {
    ...plans,
    line: `${front.pub ? `The plan below starts at ${front.pub}. ` : ""}Your other plan ${waiting.pub ? `starts at ${waiting.pub}` : "is here too"}.`,
    keep: named && front.pub ? `Keep the plan from ${front.pub}` : "Keep the plan below",
    open: named && waiting.pub ? `Open the plan from ${waiting.pub}` : "Open the other plan",
  };
}

/** The owner came back to a Plan that waited, with another one in front. The form below stays as it is until they answer. */
export default function PlanOwnerHoldChoice({ owner, openRequest, requestAsks }: {
  owner: string | null;
  /** The form below was opened for a request in the address. */
  openRequest: boolean;
  /** The same question about a new request came above the open form by itself. */
  requestAsks: boolean;
}) {
  const hold = useSyncExternalStore(subscribePlanOwnerHold, readPlanOwnerHold, readServerPlanOwnerHold);
  const [problem, setProblem] = useState("");
  useLayoutEffect(() => openRequest ? keepOpenRequestInFront() : undefined, [openRequest]);
  // The hold says when storage has to be read again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const plans = useMemo(() => owner ? planChoice(ownerPlansToChoose(safeLocalStorage(), safeSessionStorage(), owner)) : null, [hold, owner]);
  const asks = plans !== null;
  const announcement = useRef<HTMLParagraphElement>(null);
  const answered = useRef(false);
  useEffect(() => {
    if (announcement.current) announcement.current.textContent = asks || requestAsks ? QUESTION : "";
    if (asks || !answered.current) return;
    answered.current = false;
    focusPlanHeading();
  }, [asks, requestAsks]);
  function choose(plan: OwnerPlan, opensOther: boolean) {
    const outcome = chooseOwnerPlan(safeLocalStorage(), safeSessionStorage(), owner!, plan);
    answered.current = outcome === "opened";
    if (outcome === "opened" && opensOther) {
      dropPlanRequestFromAddress();
      replacePlanCityInLocation(null);
    }
    setProblem(outcome === "gone" ? "That plan isn't on this device any more. Nothing here has changed."
      : outcome === "failed" ? "We could not switch plans. Try again." : "");
  }
  return <>
    {plans ? <section className="planComposerRecovery" aria-label="Choose a plan">
      <h2>{QUESTION}</h2>
      <p>{plans.line}</p>
      <div className="planComposerRecovery__actions">
        <Button type="button" onClick={() => choose(plans.front, false)}>{plans.keep}</Button>
        <Button type="button" variant="secondary" onClick={() => choose(plans.waiting, true)}>{plans.open}</Button>
      </div>
      {problem ? <p role="alert">{problem}</p> : null}
    </section> : null}
    {/* Mounted before the question, because a live region speaks a change. */}
    <p ref={announcement} className="planComposer__srOnly" role="status" />
  </>;
}
