"use client";

// §4.10: the recap page server-renders only a privacy-safe shell. This client
// component fetches the capability-gated GET /api/plans/[id]/recap and reveals
// the full recap — route venue names, pints, the user title — ONLY when the
// server returns a member projection. A non-member (or the flag off) gets the
// preview envelope and sees the private-recap notice, never the route.

import { useEffect, useState } from "react";
import Link from "next/link";

import PriceBadge from "@/components/PriceBadge";
import { useAuth } from "@/components/auth/authContext";
import PalPostcard from "@/components/pal/PalPostcard";
import RecapNightScreen from "@/components/plan/RecapNightScreen";
import { Button } from "@/components/ui/button";
import ReadUnavailable from "@/components/ui/read-unavailable";
import { providerHasAnswered } from "@/lib/authProviderRevision";
import { readPlanRecap, type RecapRead } from "@/components/plan/readPlanRecap";
import { markMorningCardShown, readPendingCompletedNight } from "@/lib/morningReentry";
import type { RecapView } from "@/lib/recapView";

function endingLine(view: RecapView): string | null {
  if (!view.ending) return null;
  switch (view.ending.kind) {
    case "food":
      return `Ended on ${view.ending.label}`;
    case "keep_going":
      return `Kept going. ${view.ending.label}`;
    default:
      return view.ending.label;
  }
}

/** The night was read, but not what this account keeps of it. */
function unread(read: RecapRead): boolean {
  return read.kind === "member" && read.recap.completed && !read.recap.kept;
}

export default function RecapDetail({ planId }: { planId: string }) {
  const { user, accountRevision, supabaseAuthState, loading, retryIdentity } = useAuth();
  if (supabaseAuthState === "unavailable") return <RecapError planId={planId} retry={retryIdentity} />;
  if (loading || !providerHasAnswered(supabaseAuthState)) return <LoadingRecap />;
  return <ViewerRecap key={JSON.stringify([planId, user?.id, accountRevision])} planId={planId} />;
}

function LoadingRecap() {
  return <section className="recapSection" aria-busy="true" aria-label="Loading recap" />;
}

function RecapError({ planId, retry }: { planId: string; retry?: () => void }) {
  return (
    <section className="recapEmpty">
      <h1 className="type-section-title">{retry ? "Couldn't load this recap" : "No recap here"}</h1>
      {retry && <Button type="button" variant="secondary" onClick={retry}>Try again</Button>}
      <Link className="recapEmpty__back" href={`/plan/${planId}`}>Back to the plan</Link>
    </section>
  );
}

function ViewerRecap({ planId }: { planId: string }) {
  const [state, setState] = useState<RecapRead | { kind: "loading" }>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void readPlanRecap(planId, signal).then(result => {
      if (signal.aborted) return;
      // A lost signal on return keeps the night and any half-written note. Lost access does not.
      setState(held => held.kind === "member" && (result.kind === "unavailable" || unread(result)) ? held : result);
      if (result.kind === "member" && result.recap.completed && result.recap.kept
        && readPendingCompletedNight()?.planId === planId) markMorningCardShown(planId);
    });
    const resume = () => {
      if (document.visibilityState === "visible") setAttempt(value => value + 1);
    };
    document.addEventListener("visibilitychange", resume);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", resume);
    };
  }, [planId, attempt]);

  if (state.kind === "loading") return <LoadingRecap />;

  if (state.kind === "preview") {
    return (
      <section className="recapSection recapSection--locked" aria-label="Private recap">
        <h1 className="type-section-title">Private recap</h1>
        <p className="recapEmpty__body">
          Only people on the plan can see it.
        </p>
        <Link className="recapEmpty__back" href={`/plan/${planId}`}>
          Back to the plan
        </Link>
      </section>
    );
  }

  const retry = () => {
    setState({ kind: "loading" });
    setAttempt((value) => value + 1);
  };

  if (state.kind === "missing") return <RecapError planId={planId} />;
  if (state.kind === "unavailable") return <RecapError planId={planId} retry={retry} />;

  const { recap } = state;
  if (!recap.completed) {
    return (
      <section className="recapEmpty" aria-label="Recap not finished">
        <h1 className="type-section-title">No recap yet</h1>
        <p className="recapEmpty__body">
          Finish the night to see your route, prices and last train.
        </p>
        <Link className="recapEmpty__back" href={`/plan/${planId}`}>
          Back to the plan
        </Link>
      </section>
    );
  }

  const { view, night } = recap;
  const visited = night.stops.filter((stop) => stop.visited).map((stop) => stop.venueName);
  const ending = endingLine(view);
  let section = 0;
  const step = () => ({ ["--recap-step" as string]: String(section++) });

  return (
    <>
      <RecapNightScreen key={recap.blank.completionId}
        title={view.title} night={night} blank={recap.blank} kept={recap.kept} onRetry={retry} />

      {visited.length > 1 ? (
        <section className="recapSection" style={step()} aria-label="Postcard">
          <PalPostcard stops={visited} title={view.title} completedAt={view.completedAt} />
        </section>
      ) : null}

      {recap.pintUnread ? (
        <section className="recapSection" style={step()}>
          <ReadUnavailable subject="the drinks logged that night" onRetry={retry} />
        </section>
      ) : null}

      {view.pints.length > 0 ? (
        <section className="recapSection" style={step()} aria-labelledby="recap-pints-title">
          <h2 id="recap-pints-title" className="type-card-title recapSection__title">
            {view.pints.length === 1 ? "Last drink logged" : "Drinks logged"}
          </h2>
          <ul className="recapPints">
            {view.pints.map((pint, index) => (
              <li key={`${pint.venueId}-${index}`} className="recapPint">
                <div className="recapPint__body">
                  <span className="recapPint__drink">{pint.drink ?? "Drink"}</span>
                  {pint.venueName ? <span className="recapPint__venue type-meta">{pint.venueName}</span> : null}
                  {pint.note ? <p className="recapPint__note">{pint.note}</p> : null}
                </div>
                {pint.priceLabel ? (
                  <PriceBadge variant="current" className="recapPint__price">
                    {pint.priceLabel}
                  </PriceBadge>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {ending || view.guardian ? (
        <section className="recapSection recapSection--ending" style={step()} aria-label="How the night ended">
          {ending ? (
            <div className="recapEnding">
              <span className="type-meta recapEnding__label">How it ended</span>
              <p className="recapEnding__line">{ending}</p>
            </div>
          ) : null}
          {view.guardian ? (
            <div className={`recapGuardian recapGuardian--${view.guardian.tone}`}>
              <span className="type-meta recapGuardian__label">Last train</span>
              <p className="recapGuardian__line">{view.guardian.label}</p>
            </div>
          ) : null}
        </section>
      ) : null}

      <footer className="recapFooter" style={step()}>
        <p className="recapClosing">{view.closingLine}</p>
      </footer>
    </>
  );
}
