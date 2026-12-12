"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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
  clearPlanShortlistVoteDoor,
  markPlanShortlistVoteDoorTaken,
  pendingPlanShortlistVote,
  planShortlistVoteReturnPath,
  withoutPlanShortlistVote,
} from "@/lib/planShortlistVoteReturn";
import { safeLocalStorage } from "@/lib/safeStorage";
import { DEFAULT_PLAN_SHORTLIST_TITLE, type ShortlistView } from "@/lib/planShortlist";
import ShortlistDrinkComparison from "./ShortlistDrinkComparison";
import { londonMatchTime } from "@/lib/sport/matchDay";
import { ConfirmedShortlist, ShortlistOptionDetails } from "./PlanShortlistCard";

type VoteConfirmation = { venueId: string | null; accountId: string };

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
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [confirmation, setConfirmation] = useState<VoteConfirmation | null>(null);
  const recorded = useRef(false);
  const version = useRef(0);
  const requestPending = useRef(false);
  const viewerId = useRef<string | null>(user?.id ?? null);
  const pendingViewer = useRef<string | null>(null);
  const refreshRef = useRef<() => void>(() => {});
  const confirmationRef = useRef<VoteConfirmation | null>(null);
  const handledReturn = useRef<string | null>(null);
  const claimRedirect = useRef<string | null>(null);
  const endpoint = `/api/invite/${token}/vote`;
  const viewKey = `${user?.id ?? ""}:${endpoint}:${account}`;
  const [seenViewKey, setSeenViewKey] = useState(viewKey);
  if (seenViewKey !== viewKey) {
    setSeenViewKey(viewKey);
    setView((current) => current ? { ...current, myVote: null } : current);
    setConfirmation(null);
  }

  useEffect(() => {
    confirmationRef.current = null;
    handledReturn.current = null;
  }, [viewKey]);

  function updateConfirmation(next: VoteConfirmation | null) {
    confirmationRef.current = next;
    setConfirmation(next);
  }

  function hasVoteReturn(): boolean {
    return typeof window !== "undefined" && new URLSearchParams(window.location.search).has("vote");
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

  function choiceIsEligible(current: ShortlistView, venueId: string): boolean {
    return current.options.some((option) => option.venueId === venueId);
  }

  function confirmMessage(current: ShortlistView, venueId: string): string {
    const option = current.options.find((candidate) => candidate.venueId === venueId);
    return option
      ? `Your choice, ${option.venueName}, is still on the shortlist. Review the current options and confirm your vote.`
      : "The pub you chose is no longer available. Choose a pub from the current shortlist, then confirm your vote.";
  }

  useEffect(() => {
    viewerId.current = user?.id ?? null;
    const controller = new AbortController();
    const refresh = async () => {
      if (account !== "planner") return;
      if (requestPending.current && viewerId.current === pendingViewer.current) return;
      const action = captureInviteAccount(() => viewerId.current);
      const current = ++version.current;
      try {
        const response = await authedActionFetch(endpoint, { signal: controller.signal }, { requiresIdentity: true });
        const body = await readApiJson(response) as { shortlist?: ShortlistView } | null;
        if (controller.signal.aborted || version.current !== current || !action.same()) return;
        if (response.status === 404 || response.status === 410) {
          clearVoteReturn();
          updateConfirmation(null);
          setView(null);
          setMessage(errorMessageFrom(body, "This invite link is no longer valid."));
        } else if (response.ok && body?.shortlist) {
          const fresh = body.shortlist;
          setView(fresh);
          if (hasVoteReturn()) {
            if (fresh.confirmed) {
              clearVoteReturn();
              updateConfirmation(null);
              handledReturn.current = null;
              setMessage("This shortlist has already been confirmed.");
              return;
            }
            const accountId = viewerId.current;
            const returned = pendingPlanShortlistVote(window.location.search, token, planId, accountId, safeLocalStorage());
            if (!returned || !accountId) {
              clearVoteReturn();
              updateConfirmation(null);
              handledReturn.current = null;
              return;
            }
            const returnKey = `${token}:${planId}:${accountId}:${returned}`;
            if (handledReturn.current !== returnKey) {
              handledReturn.current = returnKey;
              updateConfirmation({ venueId: returned, accountId });
              if (!choiceIsEligible(fresh, returned)) {
                clearVoteReturn();
                updateConfirmation({ venueId: null, accountId });
              }
              setMessage(confirmMessage(fresh, returned));
            } else {
              const activeConfirmation = confirmationRef.current;
              if (
                activeConfirmation?.accountId === accountId && activeConfirmation.venueId &&
                !choiceIsEligible(fresh, activeConfirmation.venueId)
              ) {
                const missing = fresh.options.find((option) => option.venueId === activeConfirmation.venueId)?.venueName ?? "The pub you chose";
                clearVoteReturn();
                updateConfirmation({ venueId: null, accountId });
                setMessage(`${missing} is no longer available. Choose a pub from the current shortlist, then confirm your vote.`);
              }
            }
          }
        }
      } catch {
        // The page still holds the server-rendered shortlist.
      }
    };
    refreshRef.current = () => { void refresh(); };
    void refresh();
    window.addEventListener("focus", refresh);
    void restorePlanCapability(planId).then((capability) => {
      if (controller.signal.aborted || recorded.current || capability?.role === "host") return;
      recorded.current = true;
      trackEvent("plan_shortlist_invite_opened");
    }).catch(() => undefined);
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [account, clearVoteReturn, endpoint, planId, token, user?.id]);

  useEffect(() => {
    if (account !== "claim" || !user?.id) return;
    const returned = pendingPlanShortlistVote(window.location.search, token, planId, user.id, safeLocalStorage());
    if (!returned) {
      if (hasVoteReturn()) clearVoteReturn();
      return;
    }
    const returnPath = planShortlistVoteReturnPath(token, returned);
    const redirectKey = `${user.id}:${returnPath ?? ""}`;
    if (!returnPath || claimRedirect.current === redirectKey) return;
    claimRedirect.current = redirectKey;
    window.location.assign(planHandleClaimHref(returnPath));
  }, [account, clearVoteReturn, planId, token, user?.id]);

  async function submitVote(venueId: string, activeConfirmation: VoteConfirmation | null) {
    const action = captureInviteAccount(() => viewerId.current);
    pendingViewer.current = viewerId.current;
    const startedVersion = ++version.current;
    requestPending.current = true;
    setPending(true);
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
        updateConfirmation(null);
        handledReturn.current = null;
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
            updateConfirmation(null);
            handledReturn.current = null;
            recoveryMessage = "This shortlist has already been confirmed.";
          } else if (activeConfirmation) {
            const eligible = choiceIsEligible(update.shortlist, venueId);
            if (!eligible) {
              clearVoteReturn();
              updateConfirmation({ venueId: null, accountId: activeConfirmation.accountId });
              recoveryMessage = "The pub you chose is no longer available. Choose a pub from the current shortlist, then confirm your vote.";
            }
          }
        }
        if (latest.status === 404 || latest.status === 410) {
          clearVoteReturn();
          updateConfirmation(null);
          setView(null);
          recoveryMessage = errorMessageFrom(update, "This invite link is no longer valid.");
        }
      }
      if (response.status === 404 || response.status === 410) {
        clearVoteReturn();
        updateConfirmation(null);
        setView(null);
        recoveryMessage = errorMessageFrom(result, "This invite link is no longer valid.");
      }
      setMessage(recoveryMessage ?? errorMessageFrom(result, "Could not save your vote. Try again."));
    } catch {
      if (!action.same() || version.current !== startedVersion) return;
      setMessage(offlineOrMessage("Could not save your vote. Try again."));
    } finally {
      const switched = !action.same();
      requestPending.current = false;
      setPending(false);
      if (switched) refreshRef.current();
    }
  }

  async function vote(venueId: string, confirmRestored = false) {
    if (requestPending.current) return;
    const activeConfirmation = confirmationRef.current;
    if (activeConfirmation && activeConfirmation.accountId !== user?.id) {
      clearVoteReturn();
      updateConfirmation(null);
      return;
    }
    if (activeConfirmation && !confirmRestored) {
      if (!choiceIsEligible(view ?? initial, venueId)) return;
      updateConfirmation({ venueId, accountId: activeConfirmation.accountId });
      setMessage(confirmMessage(view ?? initial, venueId));
      return;
    }
    if (hasVoteReturn() && !activeConfirmation) {
      setMessage("Checking your choice against the current shortlist…");
      refreshRef.current();
      return;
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
    if (activeConfirmation && (activeConfirmation.venueId !== venueId || activeConfirmation.accountId !== user?.id)) {
      return;
    }
    if (!choiceIsEligible(view ?? initial, venueId)) {
      setMessage("That pub is no longer on the shortlist. Choose from the current options.");
      refreshRef.current();
      return;
    }
    await submitVote(venueId, activeConfirmation);
  }

  const activeConfirmation = confirmation?.accountId === user?.id ? confirmation : null;
  const selectedOption = activeConfirmation?.venueId
    ? view?.options.find((option) => option.venueId === activeConfirmation.venueId) ?? null
    : null;
  const heading = view
    ? title === DEFAULT_PLAN_SHORTLIST_TITLE && view.confirmed ? "Group night confirmed" : title
    : "Group night invite unavailable";
  return (
    <div className="planShortlist planShortlist__guest">
      <h1 className="invite__title">{heading}</h1>
      {view?.confirmed ? <ConfirmedShortlist view={view} priceReporting /> : null}
      {view ? <ShortlistDrinkComparison options={view.options} /> : null}
      {view && !view.confirmed ? (
        <>
          {view.fixture ? <p>Kick-off {londonMatchTime.format(new Date(view.fixture.kickoff))} London time</p> : null}
          <p>{view.options.length ? "Pick one pub. You can change your vote until the organiser confirms." : "No shortlisted pubs still confirm this fixture."}</p>
          <div className="planShortlist__options">
            {view.options.map((option) => {
              const count = view.counts[option.venueId];
              const selected = activeConfirmation?.venueId === option.venueId;
              return (
                <article className="planShortlist__option" key={option.venueId}>
                  <h2>{option.venueName}</h2>
                  <ShortlistOptionDetails option={option} />
                  <div className="planShortlist__actions">
                    <Button type="button" variant="secondary" disabled={pending || account === "pending"}
                      aria-pressed={activeConfirmation ? selected : view.myVote === option.venueId}
                      onClick={() => void vote(option.venueId)}>
                      {activeConfirmation ? selected ? `Selected ${option.venueName}` : `Choose ${option.venueName}` : `Vote for ${option.venueName}`}
                    </Button>
                    <span>{count} {count === 1 ? "vote" : "votes"}</span>
                  </div>
                </article>
              );
            })}
          </div>
          {activeConfirmation ? (
            <div className="planShortlist__actions" aria-label="Confirm your vote">
              <Button type="button" variant="secondary" disabled={pending || !selectedOption}
                onClick={() => selectedOption && void vote(selectedOption.venueId, true)}>
                {selectedOption ? `Confirm vote for ${selectedOption.venueName}` : "Choose a pub to continue"}
              </Button>
              <Button type="button" variant="secondary" disabled={pending}
                onClick={() => {
                  clearVoteReturn();
                  updateConfirmation(null);
                  handledReturn.current = null;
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
