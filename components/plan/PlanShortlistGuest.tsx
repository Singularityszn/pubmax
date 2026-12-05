"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { authedActionFetch } from "@/lib/authedFetch";
import { captureInviteAccount } from "@/lib/inviteAccountGuard";
import { planAccountGate, planHandleClaimHref, planSignInHref } from "@/lib/planAccountGate";
import { trackEvent } from "@/lib/analytics";
import { errorMessageFrom, offlineOrMessage, readApiJson } from "@/lib/apiErrorMessage";
import { restorePlanCapability } from "@/lib/planSessionCapability";
import { DEFAULT_PLAN_SHORTLIST_TITLE, type ShortlistView } from "@/lib/planShortlist";
import ShortlistDrinkComparison from "./ShortlistDrinkComparison";
import { londonMatchTime } from "@/lib/sport/matchDay";
import { ConfirmedShortlist, ShortlistOptionDetails } from "./PlanShortlistCard";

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
  const recorded = useRef(false);
  const version = useRef(0);
  const requestPending = useRef(false);
  const viewerId = useRef<string | null>(user?.id ?? null);
  const pendingViewer = useRef<string | null>(null);
  const refreshRef = useRef<() => void>(() => {});
  const endpoint = `/api/invite/${token}/vote`;
  const viewKey = `${user?.id ?? ""}:${endpoint}:${account}`;
  const [seenViewKey, setSeenViewKey] = useState(viewKey);
  if (seenViewKey !== viewKey) {
    setSeenViewKey(viewKey);
    setView((current) => current ? { ...current, myVote: null } : current);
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
          setView(null);
          setMessage(errorMessageFrom(body, "This invite link is no longer valid."));
        } else if (response.ok && body?.shortlist) {
          setView(body.shortlist);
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
  }, [account, endpoint, planId, user?.id]);

  async function vote(venueId: string) {
    if (requestPending.current) return;
    if (account === "sign-in" || account === "claim") {
      const back = `/invite/${token}`;
      window.location.assign(account === "sign-in" ? planSignInHref(back) : planHandleClaimHref(back));
      return;
    }
    if (account !== "planner") {
      setMessage("Could not check your account. Try again.");
      return;
    }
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
        setMessage("Vote saved");
        return;
      }
      if (response.status === 409) {
        if (!action.same()) return;
        const latest = await authedActionFetch(endpoint, { headers }, { requiresIdentity: true });
        const update = await readApiJson(latest) as { shortlist?: ShortlistView } | null;
        if (!action.same() || version.current !== startedVersion) return;
        if (latest.ok && update?.shortlist) setView(update.shortlist);
        if (latest.status === 404 || latest.status === 410) setView(null);
      }
      if (response.status === 404 || response.status === 410) setView(null);
      setMessage(errorMessageFrom(result, "Could not save your vote. Try again."));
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
              return (
                <article className="planShortlist__option" key={option.venueId}>
                  <h2>{option.venueName}</h2>
                  <ShortlistOptionDetails option={option} />
                  <div className="planShortlist__actions">
                    <Button type="button" variant="secondary" disabled={pending || account === "pending"}
                      aria-pressed={view.myVote === option.venueId} onClick={() => void vote(option.venueId)}>
                      Vote for {option.venueName}
                    </Button>
                    <span>{count} {count === 1 ? "vote" : "votes"}</span>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
    </div>
  );
}
