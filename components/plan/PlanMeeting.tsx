"use client";

import type { Route } from "next";
import Link from "next/link";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { useOwnedActivePlan } from "@/components/night/useOwnedActivePlan";
import { Button } from "@/components/ui/button";
import { isPlanActiveNow, type ActivePlanRef } from "@/lib/activePlan";
import { confirmedMeeting } from "@/lib/confirmedMeeting";
import { planSignInHref } from "@/lib/planAccountGate";
import { restorePlanCapability } from "@/lib/planSessionCapability";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { pubClosureLabel } from "@/lib/verifiedClosedPubs";

import { clearPlanMemberProjectionRead, readPlanMemberProjection, usePlanMemberRead } from "./usePlanMemberRead";
import "./planMeeting.css";

function subscribeVisibility(refresh: () => void) {
  document.addEventListener("visibilitychange", refresh);
  return () => document.removeEventListener("visibilitychange", refresh);
}

export default function PlanMeeting() {
  const { user, accountRevision } = useAuth();
  const viewer = useViewerSession();
  const active = useOwnedActivePlan();
  const visible = useSyncExternalStore(subscribeVisibility, () => !document.hidden, () => false);
  const [revision, refresh] = useState(0);
  const retry = () => {
    if (active) clearPlanMemberProjectionRead(active.id);
    refresh((previous) => previous + 1);
  };
  return (
    <section className="planMeeting" aria-labelledby="meeting-title">
      <h1 id="meeting-title">Where are we meeting?</h1>
      {!visible || viewer.unresolved ? <p role="status">Checking your Plan…</p> : viewer.signedOut ? (
        <>
          <p>Sign in to check your meeting place on this device.</p>
          <Button asChild>
            <Link<string> prefetch={false} href={planSignInHref("/plan?meeting=1")}>Sign in</Link>
          </Button>
        </>
      ) : !user || !active?.ownerId || user.id !== active.ownerId ? (
        <>
          <p>No active night on this device. Open the invite from your host first.</p>
          <Button asChild variant="secondary"><Link prefetch={false} href="/tonight">Your nights</Link></Button>
        </>
      ) : (
        <MemberMeeting
          key={`${user.id}:${accountRevision}:${active.id}:${active.startTime}:${revision}`}
          active={active}
          retry={retry}
        />
      )}
    </section>
  );
}

type Result = ReturnType<typeof confirmedMeeting> | "loading" | "unavailable";

function MemberMeeting({ active, retry }: { active: ActivePlanRef; retry: () => void }) {
  const [answer, show] = useState<Result>("loading");
  const read = useCallback((live: () => boolean) => {
    if (!isPlanActiveNow(active, Date.now())) {
      show(null);
      return;
    }
    show("loading");
    void restorePlanCapability(active.id)
      .then(() => live() ? readPlanMemberProjection(active.id) : null)
      .then((body) => {
        if (live()) show(body == null ? "unavailable" : confirmedMeeting(active, body, Date.now()));
      })
      .catch(() => { if (live()) show("unavailable"); });
  }, [active]);
  usePlanMemberRead(active.id, read);

  useEffect(() => {
    if (!answer || typeof answer === "string") return;
    const timer = window.setTimeout(() => show(null), Math.max(0, answer.endsAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [answer]);

  const closure = answer && typeof answer !== "string" && !answer.arrived ? pubClosureLabel(answer.pub.venueId) : null;
  if (answer === "loading") return <p role="status">Checking your Plan…</p>;
  return (
    <>
      {answer === "unavailable" ? (
        <p role="status">We couldn’t check the meeting place. Try again when you have a signal.</p>
      ) : !answer ? (
        <p role="status">No confirmed meeting place. Check the latest invite with your host.</p>
      ) : (
        <>
          <p role="status">{answer.arrived ? "Last recorded arrival" : "First pub"}</p>
          <h2>{answer.pub.venueName}</h2>
          {closure ? <p><strong>{closure}.</strong> Ask your crew where to meet instead.</p> : null}
          <Button asChild>
            {closure
              ? <Link<string> prefetch={false} href={`/plan/${encodeURIComponent(active.id)}` as Route}>Open the plan</Link>
              : <Link<string> prefetch={false} href={venueMapUrl(answer.pub.venueId)}>Open pub on map</Link>}
          </Button>
        </>
      )}
      <Button type="button" variant="secondary" onClick={retry}>Check again</Button>
    </>
  );
}
