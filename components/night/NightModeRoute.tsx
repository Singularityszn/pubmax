import { ChevronRight, Footprints, PlusCircle, TrainFront } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

import { useAuth } from "@/components/auth/authContext";
import PlanNightPresentation from "@/components/plan/PlanNightPresentation";
import { useNightStops } from "@/components/plan/useNightStops";
import EmptyState from "@/components/ui/empty-state";
import { setActivePlanStopIndex, type ActivePlanRef } from "@/lib/activePlan";
import { legKeyFor } from "@/lib/legRouteOnMap";
import { NIGHT_MODE_HASH, NIGHT_SKIPPED_ALL } from "@/lib/nightCrawl";
import { NIGHT_CRAWL_ENGAGE_EVENT } from "@/lib/nightCrawlEngage";
import { nextStopWalkDescription } from "@/lib/nightPresentation";
import type { PlanState } from "@/lib/plan";
import type { PlanGetInStopDTO } from "@/lib/planGetIn";
import { planVisitedRevealPositions } from "@/lib/planPresentation";
import { planStopsAhead } from "@/lib/planStopsAhead";
import { decisionAt, namedLastTrain, type LastPintDecision } from "@/lib/tfl";
import { leaveByTarget } from "@/lib/tonightGetHome";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

import type { NightModeSheetRouteModel } from "./nightModeSheetModel";
import NightWaysThere from "./NightWaysThere";

type Props = {
  entry: ActivePlanRef;
  plan: PlanState | null;
  route: NightModeSheetRouteModel;
  settled: boolean;
  memberToken: string;
  onCollapse: () => void;
  children: ReactNode;
};

export default function NightModeRoute(props: Props) {
  const { user, accountRevision } = useAuth();
  const { plan, entry, memberToken, route, settled } = props;
  if (plan && route.skippedAll) return <div className="nightCard__routeEmpty" role="status">
    <EmptyState title={NIGHT_SKIPPED_ALL.title} action={
      <Link prefetch={false} href={`/plan/${encodeURIComponent(entry.id)}`}>View full plan</Link>
    }>{NIGHT_SKIPPED_ALL.help}</EmptyState>
  </div>;
  if (!plan || !route.currentStop) {
    if (!settled) return <p className="nightCard__loading">Loading tonight&rsquo;s route…</p>;
    return <div className="nightCard__routeEmpty" role="status">
      <EmptyState title="Couldn’t load tonight’s route." action={
        <Link prefetch={false} href={`/plan/${encodeURIComponent(entry.id)}`}>View full plan</Link>
      }>Open the full plan to carry on.</EmptyState>
    </div>;
  }
  const stops = <RouteStops {...props} plan={plan} />;
  if (plan.ending || route.stops.length < 2) return stops;
  return <PlanNightPresentation planId={entry.id} memberToken={memberToken}
    ownerKey={`${user?.id ?? "guest"}:${accountRevision}`} revision={Number(plan.plan.routeRevision ?? 1)}>
    {stops}
  </PlanNightPresentation>;
}

function NightLink({ id, onCollapse, children }: { id: string; onCollapse: () => void; children: ReactNode }) {
  return <Link<string> prefetch={false} href={`/plan/${encodeURIComponent(id)}${NIGHT_MODE_HASH}` as Route}
    className="nightCard__next" onClick={() => {
      onCollapse();
      window.dispatchEvent(new CustomEvent(NIGHT_CRAWL_ENGAGE_EVENT, { detail: { planId: id } }));
    }}>
    {children}
  </Link>;
}

function RouteStops({ plan, route, entry, onCollapse, children }: Props & { plan: PlanState }) {
  const { stops, currentStop, currentCoord, currentSignal, currentTrain, cursor, nextStop, nextCoord,
    nextStopWalkMinutes, sharedProgress } = route;
  const status = useNightStops(planVisitedRevealPositions(plan));
  if (!currentStop) return null;
  if (status(currentStop) !== "open") return <NightLink id={entry.id} onCollapse={onCollapse}>
    <span className="nightCard__nextAction">Open stop {cursor + 1} in Night mode</span>
  </NightLink>;

  const closures = new Map(planStopsAhead(plan, stops).map(stop => [stop.position, stop.closure]));
  const currentClosure = closures.get(currentStop.position);
  const nextClosure = nextStop && closures.get(nextStop.position);
  const hidden = nextStop && status(nextStop) !== "open";
  const walk = nextClosure ?? (nextStopWalkMinutes !== null ? nextStopWalkDescription(nextStopWalkMinutes) : null);
  const openNight = sharedProgress || hidden;
  const nextRow = nextStop ? <>
    <span className="nightCard__nextLabel">Next</span>
    <strong className="nightCard__nextName">{hidden ? `Stop ${stops.indexOf(nextStop) + 1}` : nextStop.venueName}</strong>
    {walk && !hidden ? <span className="nightCard__nextWalk">
      {!nextClosure ? <Footprints size={16} aria-hidden="true" /> : null}{walk}
    </span> : null}
    <span className="nightCard__nextAction">
      {openNight ? "Night mode" : "Here now"} <ChevronRight size={16} aria-hidden="true" />
    </span>
  </> : null;

  return <>
    <div className="nightCard__stop">
      <span className="nightCard__marker">{cursor + 1}</span>
      <div className="nightCard__stopBody">
        <strong className="nightCard__now">{currentStop.venueName}</strong>
        {currentClosure ? <span className="nightCard__busy">{currentClosure}</span> : <NightStopSignal signal={currentSignal} />}
      </div>
      {isVerifiedClosedVenue(currentStop.venueId) ? null : <Link<string> href={venueMapUrl(currentStop.venueId)}
        className="nightCard__logBtn" prefetch={false}>
        <PlusCircle size={16} aria-hidden="true" />Log a price
      </Link>}
    </div>

    {currentTrain && (currentTrain.decision?.leaveByIso ? (
      <LastTrainLine decision={currentTrain.decision} stationName={currentTrain.station?.name ?? null} />
    ) : <TrainFallback />)}

    {!nextStop ? children : openNight ? (
      <NightLink id={entry.id} onCollapse={onCollapse}>{nextRow}</NightLink>
    ) : (
      <button type="button" className="nightCard__next" aria-label={`Next, ${nextStop.venueName}. ${walk ?? ""} Mark here now.`}
        onClick={() => setActivePlanStopIndex(cursor + 1)}>
        {nextRow}
      </button>
    )}

    {nextStop && !hidden && currentCoord && nextCoord && !nextClosure ? (
      <NightWaysThere legKey={legKeyFor(currentStop.venueId, nextStop.venueId)} from={currentCoord}
        to={nextCoord} departAt={entry.startTime} />
    ) : null}
  </>;
}

function NightStopSignal({ signal }: { signal: PlanGetInStopDTO | null }) {
  if (!signal?.busyness) return null;
  const closed = signal.busyness.isOpen === false;
  return (
    <span className="nightCard__busy">
      <span
        className="nightCard__dot"
        data-level={signal.busyness.level}
        aria-hidden="true"
      />
      {closed ? "Likely closed now" : signal.busyness.label}
    </span>
  );
}

function TrainFallback() {
  return <div className="nightCard__train">Check TfL before you go.</div>;
}

function LastTrainLine({
  decision,
  stationName,
}: {
  decision: LastPintDecision;
  stationName: string | null;
}) {
  // Tick a live "minutes left" off the leave-by instant the last-ride feed
  // computed. Honest: we only ever show the leave-by clock the feed gave us.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const current = decisionAt(decision, new Date(now));
  const named = namedLastTrain(current);
  const leaveBy = Date.parse(current.leaveByIso ?? "");
  if (Number.isNaN(leaveBy)) return <TrainFallback />;
  const minsLeft = Math.trunc((leaveBy - now) / 60_000);
  const lastTrainGone = Boolean(current.finalLeaveByIso) && now >= leaveBy + current.walkMinutesEstimate * 60_000;
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(leaveBy));

  const urgent = minsLeft <= 20;
  return (
    <div className="nightCard__train" data-urgent={urgent ? "" : undefined}>
      <TrainFront size={16} aria-hidden="true" />
      <span>
        {leaveBy >= now ? (
          <>
            Leave by <strong>{clock}</strong>{named ? ` for ${leaveByTarget(named)}` : ""} · {minsLeft}m left
          </>
        ) : (
          <>{lastTrainGone ? "The last train time" : "Leave-by time"} has passed. Check TfL</>
        )}
        {stationName ? (
          <span className="nightCard__station"> · {stationName}</span>
        ) : null}
      </span>
    </div>
  );
}
