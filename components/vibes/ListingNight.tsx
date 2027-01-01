"use client";

import type { Route } from "next";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth/authContext";
import { Button } from "@/components/ui/button";
import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionJson, compositeActionSignal } from "@/lib/authedFetch";
import { trackCrewArrivedReceipts, trackHostLoopStep } from "@/lib/hostLoopAnalytics";
import type { ListingCrew, ListingNight as Night } from "@/lib/listingNight";
import type { ListingOccurrence } from "@/lib/listingRsvp";
import { crewIdempotencyKey, crewInvitePath, crewPath, parseCrewMutation } from "@/lib/socialCrewsUi";
import { useRefreshAt } from "@/lib/useRefreshAt";
import { vibesTime } from "@/lib/vibes";

const crewLine = {
  available: "Not joined",
  pending: "Request sent, not confirmed",
  declined: "Request declined",
  full: "Group full",
  invited: "Invited, not confirmed",
  member: "You’re in",
  hosting: "You’re hosting",
};
const arrivalLine = { here: "You’re here", open: "Not checked in", closed: "Check-in closed" };

function CrewRow({ crew, refresh }: { crew: ListingCrew; refresh: (error?: string) => void }) {
  const [busy, setBusy] = useState(false);
  const arrival = "arrival" in crew ? crew.arrival : undefined;
  const invited = crew.status === "invited";
  const href = invited ? crewInvitePath(crew.crewId, crew.invitationId) : crewPath(crew.crewId);
  const action = crew.status === "available" ? "Ask to join" : crew.status === "pending" ? "Cancel request"
    : arrival === "open" ? "I’m here" : null;

  async function change() {
    if (!action || busy) return;
    setBusy(true);
    const here = arrival === "open";
    const path = here ? "arrival" : "join-requests";
    const failed = "Couldn’t confirm that change. Check your group.";
    try {
      const url = `/api/social/crews/${encodeURIComponent(crew.crewId)}/${path}`;
      const { response, body } = await authedActionJson<{ here?: boolean; crewArrived?: unknown }>(url, {
        method: crew.status === "pending" ? "DELETE" : "POST",
        headers: { "content-type": "application/json", "idempotency-key": crewIdempotencyKey("listing-crew") },
        body: JSON.stringify(here ? { here: true } : {}), signal: AbortSignal.timeout(10_000),
      }, { requiresIdentity: true });
      if (!response.ok) return refresh(errorMessageFrom(body, failed));
      if (here && body.here) trackCrewArrivedReceipts(body.crewArrived);
      if (crew.status === "available") trackHostLoopStep("request", parseCrewMutation(body), { kind: "public" });
      refresh();
    } catch { refresh(failed); }
  }

  return <div className="eventNightRow">
    <div>
      <strong><Link<string> href={href} prefetch={false}>{crew.title}</Link> · {vibesTime(crew.startsAt)}</strong>
      <p>{crewLine[crew.status]}</p>
      {arrival && <p>{arrivalLine[arrival]}</p>}
    </div>
    {action ? <Button type="button" variant="secondary" onClick={change} disabled={busy}>{busy ? "Saving…" : action}</Button>
      : <Button asChild variant="secondary"><Link<string> href={href} prefetch={false}>{invited ? "View invitation" : "Open group"}</Link></Button>}
  </div>;
}

function NightRead({ query }: { query: string }) {
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ attempt: number; night: Night } | null>(null);
  const [error, setError] = useState("");
  const refresh = useCallback(() => setAttempt(value => value + 1), []);
  function afterChange(message = "") {
    setError(message);
    refresh();
  }
  useRefreshAt(null, true, refresh);
  useEffect(() => {
    const controller = new AbortController();
    const signal = compositeActionSignal([controller.signal, AbortSignal.timeout(10_000)]);
    void (async () => {
      try {
        const { response, body: night } = await authedActionJson<Night>(
          `/api/listing-rsvps?night=${query}`, { cache: "no-store", signal }, { requiresIdentity: true },
        );
        if (!response.ok || (night.plans !== null && !Array.isArray(night.plans)) ||
          (night.crews !== null && !Array.isArray(night.crews))) throw new Error("Night unavailable");
        if (!controller.signal.aborted) setRead({ attempt, night });
      } catch {
        if (!controller.signal.aborted) setRead({ attempt, night: { plans: null, crews: null } });
      }
    })();
    return () => controller.abort();
  }, [attempt, query]);

  if (read?.attempt !== attempt) return <p role="status">Loading your plans and groups…</p>;
  const { plans, crews } = read.night;
  if (!error && plans?.length === 0 && crews?.length === 0) return null;
  const invites = crews?.filter(crew => crew.status === "invited");
  const meetings = crews?.filter(crew => crew.status !== "invited");
  return <div className="eventNight" aria-live="polite">
    {plans?.length ? <>
      <h2>Your plans that night</h2>
      {plans.map(plan => <div className="eventNightRow" key={plan.id}>
        <div>
          <strong>{plan.title} · {vibesTime(plan.startsAt)}</strong>
          <p>{plan.status === "maybe" ? "Maybe" : "Going"}</p>
        </div>
        <Button asChild variant="secondary"><Link<string> href={`/plan/${plan.id}` as Route} prefetch={false}>Open plan</Link></Button>
      </div>)}
      <p>To change your reply, open your invite.</p>
    </> : null}
    {invites?.length ? <>
      <h2>Group invitations that night</h2>
      {invites.map(crew => <CrewRow key={crew.crewId} crew={crew} refresh={afterChange} />)}
    </> : null}
    {meetings?.length ? <>
      <h2>Groups meeting here that night</h2>
      {meetings.map(crew => <CrewRow key={crew.crewId} crew={crew} refresh={afterChange} />)}
    </> : null}
    {!plans && <p>Couldn’t load your plans.</p>}
    {!crews && <p>Couldn’t load your groups.</p>}
    {error && <p role="alert">{error}</p>}
    <Button type="button" variant="ghost" onClick={() => afterChange()}>Refresh</Button>
  </div>;
}

export default function ListingNight({ occurrence }: { occurrence: ListingOccurrence }) {
  const { user, accountRevision, identityResolved } = useAuth();
  if (!user || !identityResolved) return null;
  const query = encodeURIComponent(JSON.stringify(occurrence));
  return <NightRead key={`${accountRevision}:${user.id}:${query}`} query={query} />;
}
