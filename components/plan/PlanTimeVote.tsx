"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { usePlanCapability } from "@/components/plan/usePlanInviteRsvpState";
import { Button } from "@/components/ui/button";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { pollOptionLabel, type MessagePollView } from "@/lib/messagePoll";
import { askToEditPlan } from "@/lib/planEditAsk";
import { planHandleClaimHref, planSignInHref } from "@/lib/planAccountGate";
import { londonDateTimeInputFromIso } from "@/lib/planIntake";
import { fetchPlanSeat } from "@/lib/planSessionCapability";
import { nightWhen } from "@/lib/repeatNight";

type Answer = { poll: MessagePollView | null; confirmed: boolean; startTime: string; /** Someone is Going or Maybe, so the host can no longer start a vote. */ replied?: true };
type Action = { starts: string[] } | { vote: number; choice: string } | { withdraw: number; choice: string } | { confirm: number; choice: string };
const FAILED = "Couldn’t load the vote. Try again.";

export function useTimeVote(planId: string, invite?: string, enabled = true) {
  const { user, handle, accountRevision, identityResolved, identityUnavailable } = useAuth();
  const { memberToken, isHost } = usePlanCapability(planId);
  const { signedOut } = useViewerSession();
  const host = enabled && !invite && isHost;
  const signedIn = !!(user && handle && identityResolved && !identityUnavailable);
  const scope = JSON.stringify([planId, invite, user?.id, accountRevision, signedIn, host, memberToken]);
  const [reply, setReply] = useState<{ scope: string; data: Answer } | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const refreshing = useRef(false);
  const changes = useRef<BroadcastChannel | null>(null);
  const run = useCallback(async (action?: Action) => {
    if (!invite && !host) return;
    if (active.current && !refreshing.current) return;
    active.current?.abort();
    refreshing.current = !action;
    const controller = new AbortController();
    active.current = controller;
    const account = readProviderAccountSignal();
    const current = () => !controller.signal.aborted && !account.aborted;
    if (action) setBusy(true);
    setProblem("");
    try {
      const url = `/api/plans/${planId}/shortlist?times=1`;
      const init: RequestInit = {
        method: action ? "POST" : "GET", cache: "no-store",
        signal: AbortSignal.any([controller.signal, account, AbortSignal.timeout(12_000)]),
        headers: { "content-type": "application/json", ...(invite ? { "x-plan-invite": invite } : {}) },
        body: action ? JSON.stringify(action) : undefined,
      };
      const response = host
        ? await fetchPlanSeat(url, init, { seat: memberToken })
        : signedIn ? await authedActionFetch(url, init, { requiresIdentity: true }) : await fetch(url, init);
      const data = await response.json();
      if (!current()) return;
      if (!response.ok || typeof data?.startTime !== "string") {
        setProblem(errorMessageFrom(data, FAILED));
        if (data?.code === "PLAN_HAS_REPLIES") {
          setReply(held => held?.scope === scope ? { scope, data: { ...held.data, replied: true } } : held);
        }
        return;
      }
      setReply({ scope, data });
      if (action) changes.current?.postMessage("refresh");
      if (action && "confirm" in action) window.location.reload();
    } catch {
      if (current()) setProblem(offlineOrMessage(FAILED));
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }, [host, invite, memberToken, planId, scope, signedIn]);

  useEffect(() => {
    if (!host && !invite) return;
    const refresh = () => { void run(); };
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    try {
      changes.current = new BroadcastChannel(`pubmax:time-vote:${planId}`);
      changes.current.onmessage = refresh;
    } catch { /* Focus also refreshes webviews without BroadcastChannel. */ }
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      changes.current?.close();
      changes.current = null;
      active.current?.abort();
      active.current = null;
    };
  }, [host, invite, planId, run]);

  const data = reply?.scope === scope ? reply.data : null;
  const poll = data?.poll;
  const mine = poll && poll.viewerOptionIndex !== null ? poll.options[poll.viewerOptionIndex] : null;
  const path = `/invite/${invite}`;
  const options = poll ? (
    <section className="planShortlist" aria-label="Meeting time">
      <strong>{host ? "Choose the meeting time" : poll.question}</strong>
      <p>{host ? "This closes the vote. Everyone still needs to reply." : "You can change your vote. Reply once the host confirms."}</p>
      <div className="planShortlist__options">
        {poll.options.map(({ index, label, votes }) => {
          const when = nightWhen(label);
          const selected = poll.viewerOptionIndex === index;
          return (
            <div className="planShortlist__option" key={label}>
              <span>{when} · {votes} {votes === 1 ? "vote" : "votes"}</span>
              {host || signedIn ? <Button variant="secondary" disabled={busy}
                aria-label={host ? `Confirm ${when}` : pollOptionLabel({ index, votes, label: when }, poll.totalVotes)}
                aria-pressed={host ? undefined : selected}
                onClick={() => void run(host ? { confirm: index, choice: label } : { vote: index, choice: label })}>
                {host ? "Confirm" : selected ? "Your vote" : "Vote"}
              </Button> : null}
            </div>
          );
        })}
      </div>
      {!host && (signedOut || (user && identityResolved && !identityUnavailable && !handle)) ? <Link<string> prefetch={false} href={user ? planHandleClaimHref(path) : planSignInHref(path)}>
        {user ? "Choose a handle to vote" : "Sign in to vote"}
      </Link> : null}
      {mine && !host && signedIn ? <Button variant="secondary" disabled={busy}
        onClick={() => void run({ withdraw: mine.index, choice: mine.label })}>Remove my vote</Button> : null}
      <Button variant="secondary" disabled={busy} onClick={() => void run()}>Refresh votes</Button>
      {problem ? <p role="alert">{problem}</p> : null}
    </section>
  ) : null;
  return { data, busy, problem, run, options };
}

export default function PlanTimeVote({ ballot, planId, startTime }: { planId: string; ballot: ReturnType<typeof useTimeVote>; startTime: string }) {
  const { data, busy, problem, run, options } = ballot;
  if (options) return options;
  if (data?.confirmed) return <p role="status">Confirmed for {nightWhen(data.startTime)}. Everyone still needs to reply.</p>;
  if (data?.replied) return (
    <div className="planShortlist">
      <p role="status">Someone has already replied, so you can’t start a vote.</p>
      <Button variant="secondary" onClick={() => askToEditPlan(planId)}>Change the time</Button>
    </div>
  );
  return (
    <details className="planShortlist">
      <summary>Vote on a time</summary>
      <form className="planShortlist__fields" onSubmit={event => {
        event.preventDefault();
        const starts = new FormData(event.currentTarget).getAll("start").map(String).filter(Boolean);
        void run({ starts });
      }}>
        <p>Pick two or three London times. The vote lasts up to seven days.</p>
        {[1, 2, 3].map(i => <label key={i}>Time {i}{i === 3 ? " (optional)" : ""}
          <input type="datetime-local" name="start" required={i < 3} defaultValue={i === 1 ? londonDateTimeInputFromIso(startTime) ?? "" : ""} />
        </label>)}
        <Button variant="secondary" type="submit" disabled={busy}>Start vote</Button>
        {problem ? <p role="alert">{problem}</p> : null}
      </form>
    </details>
  );
}
