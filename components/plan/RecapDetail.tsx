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
import type { KeptNight } from "@/lib/planKeptNight.server";
import type { PendingPlanRecap } from "@/lib/planRecap";
import type { RecapNight } from "@/lib/recapNight";
import type { RecapView } from "@/lib/recapView";
import { fetchPlanSeat } from "@/lib/planSessionCapability";
import { discardBody } from "@/lib/responseBody";

type MemberRecap =
  | { visibility: "member"; completed: false; stopCount: number }
  | { visibility: "member"; completed: true; stopCount: number; view: RecapView; night: RecapNight; blank: PendingPlanRecap; kept: KeptNight | null; pintUnread?: true };

type RecapResponse = { visibility: "preview" } | MemberRecap;

type LoadState = { kind: "loading" } | { kind: "preview" } | { kind: "missing" } | { kind: "unavailable" } | { kind: "member"; recap: MemberRecap };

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
      <h1 className="type-section-title">{retry ? "We could not load this recap" : "This recap was not found"}</h1>
      {retry && <Button type="button" variant="secondary" onClick={retry}>Try again</Button>}
      <Link className="recapEmpty__back" href={`/plan/${planId}`}>Back to the plan</Link>
    </section>
  );
}

function ViewerRecap({ planId }: { planId: string }) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchPlanSeat(`/api/plans/${planId}/recap`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          discardBody(response);
          return { kind: response.status === 404 ? "missing" : "unavailable" } as const;
        }
        const body = await response.json() as RecapResponse;
        if (body.visibility === "member") return { kind: "member", recap: body } as const;
        if (body.visibility === "preview") return { kind: "preview" } as const;
        return { kind: "unavailable" } as const;
      })
      .then((body) => {
        if (!controller.signal.aborted) setState(body);
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ kind: "unavailable" });
      });
    return () => controller.abort();
  }, [planId, attempt]);

  if (state.kind === "loading") return <LoadingRecap />;

  if (state.kind === "preview") {
    return (
      <section className="recapSection recapSection--locked" aria-label="Private recap">
        <h1 className="type-section-title">Private recap</h1>
        <p className="recapEmpty__body">
          This recap is private to the crew. Join the plan to see the route you walked, the pints logged, and how the
          night ended.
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
        <h1 className="type-section-title">This night isn&rsquo;t finished yet</h1>
        <p className="recapEmpty__body">
          The recap writes itself the morning after. Finish the night and the route, the pints, and the last-train
          verdict land here.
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
      <RecapNightScreen title={view.title} night={night} blank={recap.blank} kept={recap.kept} onRetry={retry} />

      {visited.length > 1 ? (
        <section className="recapSection" style={step()} aria-label="Your Pal's postcard">
          <PalPostcard stops={visited} title={view.title} completedAt={view.completedAt} />
        </section>
      ) : null}

      {recap.pintUnread ? (
        <section className="recapSection" style={step()}>
          <ReadUnavailable subject="the pint logged that night" onRetry={retry} />
        </section>
      ) : null}

      {view.pints.length > 0 ? (
        <section className="recapSection" style={step()} aria-labelledby="recap-pints-title">
          <h2 id="recap-pints-title" className="type-card-title recapSection__title">
            {view.pints.length === 1 ? "The last pint logged" : "Pints logged"}
          </h2>
          <ul className="recapPints">
            {view.pints.map((pint, index) => (
              <li key={`${pint.venueId}-${index}`} className="recapPint">
                <div className="recapPint__body">
                  <span className="recapPint__drink">{pint.drink ?? "A pint"}</span>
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
              <span className="type-meta recapGuardian__label">The guardian</span>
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
