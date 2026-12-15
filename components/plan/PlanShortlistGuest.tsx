"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { authedActionFetch } from "@/lib/authedFetch";
import { captureInviteAccount } from "@/lib/inviteAccountGuard";
import { planAccountGate, planHandleClaimHref, planSignInHref } from "@/lib/planAccountGate";
import { trackEvent } from "@/lib/analytics";
import { errorMessageFrom, offlineOrMessage, readApiJson } from "@/lib/apiErrorMessage";
import { restorePlanCapability } from "@/lib/planSessionCapability";
import {
  bindPlanShortlistVoteDoor,
  clearPlanShortlistVoteDoor,
  markPlanShortlistVoteDoorTaken,
  pendingPlanShortlistVote,
  planShortlistVoteReturnPath,
  transitionPlanShortlistVoteReturn,
  withoutPlanShortlistVote,
  type PlanShortlistVoteChoice,
  type PlanShortlistVoteReturnEvent,
  type PlanShortlistVoteReturnState,
} from "@/lib/planShortlistVoteReturn";
import { safeLocalStorage } from "@/lib/safeStorage";
import { DEFAULT_PLAN_SHORTLIST_TITLE, type ShortlistView } from "@/lib/planShortlist";
import ShortlistDrinkComparison from "./ShortlistDrinkComparison";
import { londonMatchTime } from "@/lib/sport/matchDay";
import { ConfirmedShortlist, ShortlistOptionDetails } from "./PlanShortlistCard";

function choiceIsEligible(current: ShortlistView, venueId: string): boolean {
  return current.options.some((option) => option.venueId === venueId);
}

function confirmMessage(current: ShortlistView, venueId: string): string {
  const option = current.options.find((candidate) => candidate.venueId === venueId);
  return option
    ? `Your choice, ${option.venueName}, is still on the shortlist. Review the current options and confirm your vote.`
    : "The pub you chose is no longer available. Choose a pub from the current shortlist, then confirm your vote.";
}

function hasVoteReturn(): boolean {
  return typeof window !== "undefined" && new URLSearchParams(window.location.search).has("vote");
}

export default function PlanShortlistGuest({
  initial, title, token, planId,
}: {
  initial: ShortlistView;
  title: string;
  token: string;
  planId: string;
}) {
  const { user, handle, identityResolved, identityUnavailable } = useAuth();
  const session = useViewerSession();
  const account = planAccountGate({ signedIn: session.signedIn, signedOut: session.signedOut, identityResolved, identityUnavailable, handle, userId: user?.id ?? null, deviceOwner: null, deviceHandle: "" });
  const [view, setView] = useState<ShortlistView | null>(initial ? { ...initial, myVote: null } : null);
  const [message, setMessage] = useState("");
  const [voteReturn, dispatchVoteReturn] = useReducer(
    transitionPlanShortlistVoteReturn,
    { phase: "idle" } satisfies PlanShortlistVoteReturnState,
  );
  const pending = voteReturn.phase === "submitting";
  const recorded = useRef(false);
  const version = useRef(0);
  const viewerId = useRef<string | null>(user?.id ?? null);
  const refreshRequestRef = useRef<(signal?: AbortSignal) => void>(() => {});
  const claimRedirect = useRef<string | null>(null);
  const endpoint = `/api/invite/${token}/vote`;
  const viewKey = `${user?.id ?? ""}:${endpoint}:${account}`;
  const [seenViewKey, setSeenViewKey] = useState(viewKey);
  if (seenViewKey !== viewKey) {
    setSeenViewKey(viewKey);
    setMessage("");
    setView((current) => current ? { ...current, myVote: null } : current);
  }

  function moveVoteReturn(event: PlanShortlistVoteReturnEvent): boolean {
    const next = transitionPlanShortlistVoteReturn(voteReturn, event);
    if (next === voteReturn) return false;
    dispatchVoteReturn(event);
    return true;
  }

  const clearVoteReturn = useCallback((): void => {
    clearPlanShortlistVoteDoor(safeLocalStorage(), token);
    if (typeof window === "undefined") return;
    const search = withoutPlanShortlistVote(window.location.search);
    const next = `${window.location.pathname}${search}${window.location.hash}`;
    if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== next) {
      window.history.replaceState(window.history.state, "", next);
    }
  }, [token]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    viewerId.current = user?.id ?? null;
    if (account !== "planner") return;
    if (
      (voteReturn.phase === "loading" || voteReturn.phase === "submitting") &&
      voteReturn.accountId === viewerId.current
    ) return;
    const action = captureInviteAccount(() => viewerId.current);
    const current = ++version.current;
    const accountId = viewerId.current;
    let returnChoice: PlanShortlistVoteChoice | null = null;
    if (hasVoteReturn() && accountId) {
      const venueId = pendingPlanShortlistVote(window.location.search, token, planId, accountId, safeLocalStorage());
      if (venueId) returnChoice = bindPlanShortlistVoteDoor(safeLocalStorage(), token, planId, venueId, accountId);
      if (returnChoice) dispatchVoteReturn({ type: "restore_started", choice: returnChoice, accountId, requestId: current });
    }
    try {
      const response = await authedActionFetch(endpoint, { signal }, { requiresIdentity: true });
      const body = await readApiJson(response) as { shortlist?: ShortlistView } | null;
      if (signal?.aborted || version.current !== current || !action.same()) return;
      if (response.status === 404 || response.status === 410) {
        clearVoteReturn();
        if (accountId) dispatchVoteReturn({ type: "invite_closed", accountId });
        setView(null);
        setMessage(errorMessageFrom(body, "This invite link is no longer valid."));
      } else if (response.ok && body?.shortlist) {
        const fresh = body.shortlist;
        setView(fresh);
        if (hasVoteReturn()) {
          if (fresh.confirmed) {
            clearVoteReturn();
            if (accountId) dispatchVoteReturn({ type: "invite_closed", accountId });
            setMessage("This shortlist has already been confirmed.");
            return;
          }
          if (returnChoice && accountId) {
            dispatchVoteReturn({
              type: "fresh_options", accountId, requestId: current,
              eligibleVenueIds: fresh.options.map((option) => option.venueId), confirmed: false,
            });
            clearVoteReturn();
            setMessage(confirmMessage(fresh, returnChoice.venueId));
          } else {
            clearVoteReturn();
            setMessage("");
          }
        } else if (accountId) {
          const previousChoice = voteReturn.phase === "confirmation" ? voteReturn.selectedVenueId : null;
          dispatchVoteReturn({
            type: "options_refreshed", accountId,
            eligibleVenueIds: fresh.options.map((option) => option.venueId), confirmed: !!fresh.confirmed,
          });
          if (voteReturn.phase === "confirmation" && voteReturn.accountId === accountId && previousChoice && !choiceIsEligible(fresh, previousChoice)) {
            setMessage("The pub you chose is no longer available. Choose a pub from the current shortlist, then confirm your vote.");
          }
        }
      } else {
        restoreFailed();
      }
    } catch {
      restoreFailed();
    }

    function restoreFailed() {
      if (!returnChoice || !accountId) return;
      dispatchVoteReturn({ type: "restore_failed", accountId, requestId: current });
      if (!signal?.aborted && version.current === current && action.same()) {
        setMessage("Could not check your choice. Tap a pub to try again.");
      }
    }
  }, [account, clearVoteReturn, endpoint, planId, token, user?.id, voteReturn]);

  useEffect(() => {
    refreshRequestRef.current = (signal) => { void refresh(signal); };
  }, [refresh]);

  useEffect(() => {
    const controller = new AbortController();
    const runRefresh = () => refreshRequestRef.current(controller.signal);
    void restorePlanCapability(planId).then((capability) => {
      if (controller.signal.aborted || recorded.current || capability?.role === "host") return;
      recorded.current = true;
      trackEvent("plan_shortlist_invite_opened");
    }).catch(() => undefined);
    runRefresh();
    window.addEventListener("focus", runRefresh);
    return () => {
      controller.abort();
      window.removeEventListener("focus", runRefresh);
    };
  }, [account, planId, token, endpoint, user?.id]);

  useEffect(() => {
    if (
      voteReturn.phase !== "idle" && voteReturn.phase !== "cancelled" &&
      voteReturn.accountId !== (user?.id ?? null)
    ) {
      clearVoteReturn();
      dispatchVoteReturn({ type: "identity_changed", accountId: user?.id ?? null });
    }
  }, [clearVoteReturn, user?.id, voteReturn]);

  useEffect(() => {
    if (account !== "claim" || !user?.id) return;
    const returned = pendingPlanShortlistVote(window.location.search, token, planId, user.id, safeLocalStorage());
    if (!returned) {
      if (hasVoteReturn()) clearVoteReturn();
      return;
    }
    const bound = bindPlanShortlistVoteDoor(safeLocalStorage(), token, planId, returned, user.id);
    if (!bound) {
      clearVoteReturn();
      return;
    }
    const returnPath = planShortlistVoteReturnPath(token, bound.venueId);
    const redirectKey = `${user.id}:${returnPath ?? ""}`;
    if (!returnPath || claimRedirect.current === redirectKey) return;
    claimRedirect.current = redirectKey;
    window.location.assign(planHandleClaimHref(returnPath));
  }, [account, clearVoteReturn, planId, token, user?.id]);

  const activeConfirmation = voteReturn.phase === "confirmation" && voteReturn.accountId === user?.id ? voteReturn : null;

  async function submitVote(venueId: string, restored: boolean) {
    const action = captureInviteAccount(() => viewerId.current);
    const startedVersion = ++version.current;
    const eligibleVenueIds = (view ?? initial).options.map((option) => option.venueId);
    const startEvent: PlanShortlistVoteReturnEvent = activeConfirmation
      ? { type: "submit_started", accountId: user?.id ?? "", venueId, requestId: startedVersion, eligibleVenueIds }
      : { type: "direct_submit", accountId: user?.id ?? "", venueId, requestId: startedVersion, eligibleVenueIds };
    if (!restored && activeConfirmation) return;
    if (!moveVoteReturn(startEvent)) return;
    setMessage("");
    try {
      if (!action.same()) return;
      const headers = { "content-type": "application/json" };
      const response = await authedActionFetch(endpoint, { method: "POST", headers, body: JSON.stringify({ venueId }) }, { requiresIdentity: true });
      const result = await readApiJson(response) as { shortlist?: ShortlistView; changed?: boolean } | null;
      if (!action.same() || version.current !== startedVersion) return;
      if (response.ok && result?.shortlist) {
        setView(result.shortlist);
        if (result.changed) trackEvent("plan_shortlist_vote_submitted");
        clearVoteReturn();
        dispatchVoteReturn({ type: "submit_succeeded", accountId: user?.id ?? "", requestId: startedVersion });
        setMessage("Vote saved");
        return;
      }
      let recoveryMessage: string | null = null;
      if (response.status === 400 || response.status === 409) {
        if (!action.same()) return;
        const latest = await authedActionFetch(endpoint, { headers }, { requiresIdentity: true });
        const update = await readApiJson(latest) as { shortlist?: ShortlistView } | null;
        if (!action.same() || version.current !== startedVersion) return;
        if (latest.ok && update?.shortlist) {
          setView(update.shortlist);
          if (update.shortlist.confirmed) {
            clearVoteReturn();
            dispatchVoteReturn({ type: "submission_options", accountId: user?.id ?? "", requestId: startedVersion, eligibleVenueIds: [], confirmed: true });
            recoveryMessage = "This shortlist has already been confirmed.";
          } else if (activeConfirmation) {
            dispatchVoteReturn({
              type: "submission_options", accountId: activeConfirmation.accountId, requestId: startedVersion,
              eligibleVenueIds: update.shortlist.options.map((option) => option.venueId), confirmed: false,
            });
            if (!choiceIsEligible(update.shortlist, venueId)) {
              clearVoteReturn();
              recoveryMessage = "The pub you chose is no longer available. Choose a pub from the current shortlist, then confirm your vote.";
            }
          }
        }
        if (latest.status === 404 || latest.status === 410) {
          clearVoteReturn();
          dispatchVoteReturn({ type: "invite_closed", accountId: user?.id ?? "" });
          setView(null);
          recoveryMessage = errorMessageFrom(update, "This invite link is no longer valid.");
        }
      }
      if (response.status === 404 || response.status === 410) {
        clearVoteReturn();
        dispatchVoteReturn({ type: "invite_closed", accountId: user?.id ?? "" });
        setView(null);
        recoveryMessage = errorMessageFrom(result, "This invite link is no longer valid.");
      }
      if (!recoveryMessage) dispatchVoteReturn({ type: "submit_failed", accountId: user?.id ?? "", requestId: startedVersion });
      setMessage(recoveryMessage ?? errorMessageFrom(result, "Could not save your vote. Try again."));
    } catch {
      if (!action.same() || version.current !== startedVersion) return;
      dispatchVoteReturn({ type: "submit_failed", accountId: user?.id ?? "", requestId: startedVersion });
      setMessage(offlineOrMessage("Could not save your vote. Try again."));
    } finally {
      const switched = !action.same();
      if (switched) refreshRequestRef.current();
    }
  }

  async function vote(venueId: string, confirmRestored = false) {
    if (voteReturn.phase === "submitting") return;
    if (activeConfirmation && activeConfirmation.accountId !== user?.id) {
      clearVoteReturn();
      dispatchVoteReturn({ type: "identity_changed", accountId: user?.id ?? null });
      return;
    }
    if (activeConfirmation && !confirmRestored) {
      if (!choiceIsEligible(view ?? initial, venueId)) return;
      moveVoteReturn({
        type: "choose", accountId: activeConfirmation.accountId, venueId,
        eligibleVenueIds: (view ?? initial).options.map((option) => option.venueId),
      });
      setMessage(confirmMessage(view ?? initial, venueId));
      return;
    }
    if (hasVoteReturn() && !activeConfirmation) {
      if (account === "planner") {
        setMessage("Checking your choice against the current shortlist…");
        refreshRequestRef.current();
        return;
      }
      clearVoteReturn();
    }
    if ((account === "sign-in" || account === "claim") && !confirmRestored) {
      const back = planShortlistVoteReturnPath(token, venueId);
      const saved = markPlanShortlistVoteDoorTaken(
        safeLocalStorage(), token, planId, venueId, user?.id ?? null, Date.now(),
      );
      if (!back || !saved) {
        setMessage("Your choice could not be saved on this device. Sign in, then choose a pub again.");
        return;
      }
      window.location.assign(account === "sign-in" ? planSignInHref(back) : planHandleClaimHref(back));
      return;
    }
    if (account !== "planner" || (activeConfirmation && !confirmRestored)) {
      setMessage("Could not check your account. Try again.");
      return;
    }
    if (activeConfirmation && (activeConfirmation.selectedVenueId !== venueId || activeConfirmation.accountId !== user?.id)) {
      return;
    }
    if (!choiceIsEligible(view ?? initial, venueId)) {
      setMessage("That pub is no longer on the shortlist. Choose from the current options.");
      refreshRequestRef.current();
      return;
    }
    await submitVote(venueId, !!activeConfirmation);
  }

  const selectedOption = activeConfirmation?.selectedVenueId
    ? view?.options.find((option) => option.venueId === activeConfirmation.selectedVenueId) ?? null
    : null;
  const heading = view
    ? title === DEFAULT_PLAN_SHORTLIST_TITLE && view.confirmed ? "Group night confirmed" : title
    : "Group night invite unavailable";
  return (
    <div className="planShortlist planShortlist__guest">
      <h1 className="invite__title">{heading}</h1>
      {view?.confirmed ? <ConfirmedShortlist view={view} priceReporting /> : null}
      {view?.confirmed ? <ShortlistDrinkComparison options={view.options} /> : null}
      {view && !view.confirmed ? (
        <>
          {view.fixture ? <p>Kick-off {londonMatchTime.format(new Date(view.fixture.kickoff))} London time</p> : null}
          <p>{view.options.length ? "Pick a pub. You can switch until the host confirms." : "No shortlisted pubs still confirm this fixture."}</p>
          <ShortlistDrinkComparison options={view.options}>{(priceFor, labelFor) => (
            <div className="planShortlist__options">
              {view.options.map((option, index) => {
                const count = view.counts[option.venueId];
                const selected = activeConfirmation?.selectedVenueId === option.venueId;
                return (
                  <article className="planShortlist__option" key={option.venueId}>
                    <h2><span className="shortlistLetter" aria-hidden="true">{String.fromCharCode(65 + index)}</span>{labelFor(option)}</h2>
                    <ShortlistOptionDetails option={option} price={priceFor(option.venueId)} />
                    <div className="planShortlist__actions">
                      <Button type="button" variant="secondary" disabled={pending || account === "pending"}
                        aria-pressed={activeConfirmation ? selected : view.myVote === option.venueId}
                        onClick={() => void vote(option.venueId)}>
                        {activeConfirmation ? selected ? `Selected ${labelFor(option)}` : `Choose ${labelFor(option)}` : <>Vote<span className="sr-only">{` for ${labelFor(option)}`}</span>{view.myVote === option.venueId ? <span aria-hidden="true"> ✓</span> : null}</>}
                      </Button>
                      <span>{count} {count === 1 ? "vote" : "votes"}</span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}</ShortlistDrinkComparison>
          {activeConfirmation ? (
            <div className="planShortlist__actions" aria-label="Confirm your vote">
              <Button type="button" variant="secondary" disabled={pending || !selectedOption}
                onClick={() => selectedOption && void vote(selectedOption.venueId, true)}>
                {selectedOption ? `Confirm vote for ${selectedOption.venueName}` : "Choose a pub to continue"}
              </Button>
              <Button type="button" variant="secondary" disabled={pending}
                onClick={() => {
                  clearVoteReturn();
                  moveVoteReturn({ type: "cancel", accountId: activeConfirmation.accountId });
                  setMessage("Choice cancelled. Choose a pub if you want to vote.");
                }}>
                Cancel
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
    </div>
  );
}
