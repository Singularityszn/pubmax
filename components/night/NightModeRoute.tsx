import { ChevronRight, Footprints, PlusCircle, TrainFront } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { useAuth } from "@/components/auth/authContext";
import PlanNightPresentation from "@/components/plan/PlanNightPresentation";
import { useNightStops } from "@/components/plan/useNightStops";
import { Button } from "@/components/ui/button";
import EmptyState from "@/components/ui/empty-state";
import type { ActivePlanRef } from "@/lib/activePlan";
import { nightCrawlActionNote, NIGHT_MODE_HASH, NIGHT_SKIPPED_ALL } from "@/lib/nightCrawl";
import { NIGHT_CRAWL_ENGAGE_EVENT } from "@/lib/nightCrawlEngage";
import { nextStopWalkDescription } from "@/lib/nightPresentation";
import { londonClockLabel } from "@/lib/londonHour";
import type { PlanState, PlanStopDTO } from "@/lib/plan";
import type { PlanGetInStopDTO } from "@/lib/planGetIn";
import { planVisitedRevealPositions } from "@/lib/planPresentation";
import { planStopsAhead } from "@/lib/planStopsAhead";
import { decisionAt, describeLeaveCountdown, minutesUntilLeaveBy, namedLastTrain, type LastPintDecision } from "@/lib/tfl";
import { leaveByTarget } from "@/lib/tonightGetHome";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

import type { NightModeSheetRouteModel } from "./nightModeSheetModel";
import { DirectionsButton } from "./NightDirections";
import "./nightNextStop.css";
import { useNightArrival, type useHeldArrivals } from "./useNightArrival";

type Props = {
  entry: ActivePlanRef;
  plan: PlanState | null;
  route: NightModeSheetRouteModel;
  settled: boolean;
  memberToken: string;
  canCheckIn: boolean;
  arrivals: ReturnType<typeof useHeldArrivals>;
  /** The host is finishing the night from this stop, so its check-in stays. */
  finishing: boolean;
  onUndo: () => void;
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
  if (!plan || !(route.currentStop ?? route.nextStop)) {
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

function RouteStops({ plan, route, entry, canCheckIn, arrivals, finishing, onUndo, onCollapse, children }: Props & { plan: PlanState }) {
  const { stops, currentStop, currentCoord, currentSignal, currentTrain, cursor, nextStop, nextCoord,
    nextStopWalkMinutes, sharedProgress, checkedIn } = route;
  const { held, unsent, refused, setRefused } = arrivals;
  const status = useNightStops(planVisitedRevealPositions(plan));
  const { arrive, undo, undoable, undoes } = useNightArrival({
    plan, entry, cursor, shared: sharedProgress, canCheckIn, held, setRefused, finishing,
  });
  const now = useRef<HTMLElement>(null);
  const here = useRef<HTMLButtonElement>(null);
  const focusNext = useRef<{ target: "now" | "here"; leaves: string | undefined } | null>(null);
  const focused = useRef(undoable);
  // A tap moves the row it was on. Focus goes to what it says now, never to the page.
  useLayoutEffect(() => {
    const undoLeft = focused.current && !undoable && document.activeElement === document.body;
    focused.current = undoable;
    const moved = focusNext.current && focusNext.current.leaves !== currentStop?.venueId ? focusNext.current.target : null;
    const target = moved ?? (undoLeft ? "now" : null);
    if (!target) return;
    focusNext.current = null;
    (target === "here" ? here.current ?? now.current : now.current ?? here.current)?.focus({ preventScroll: true });
  });
  if (currentStop && status(currentStop) !== "open") return <NightLink id={entry.id} onCollapse={onCollapse}>
    <span className="nightCard__nextAction">Open stop {cursor + 1} in Night mode</span>
  </NightLink>;

  const closures = new Map(planStopsAhead(plan, stops).map(stop => [stop.position, stop.closure]));
  const currentClosure = currentStop && closures.get(currentStop.position);
  const nextClosure = nextStop && closures.get(nextStop.position);
  const hidden = nextStop && status(nextStop) !== "open";
  const walk = nextStopWalkMinutes !== null ? nextStopWalkDescription(nextStopWalkMinutes) : null;
  const moveOn = async (next: PlanStopDTO) => {
    focusNext.current = { target: "now", leaves: currentStop?.venueId };
    if (!await arrive(next, stops.indexOf(next))) focusNext.current = null;
  };
  const takeBack = () => {
    if (!undo()) return;
    focusNext.current = { target: "here", leaves: currentStop?.venueId };
    onUndo();
  };

  // A friend can be further on, or the host can have replaced the pub, so Undo names the pub of its own tap.
  const undoName = undoes?.venueName ?? currentStop?.venueName;
  const undoButton = undoable ? <button type="button" className="nightCard__undo" aria-label={`Undo, not at ${undoName}`}
    onClick={takeBack}>{undoes && undoes.venueId !== currentStop?.venueId ? `Undo ${undoName}` : "Undo"}</button> : null;

  return <>
    {currentStop ? <div className="nightCard__stop">
      <span className="nightCard__marker">{cursor + 1}</span>
      <div className="nightCard__stopBody">
        <strong ref={now} tabIndex={-1} className="nightCard__now">
          {checkedIn || (undoable && !undoes) ? `Now at ${currentStop.venueName}` : currentStop.venueName}
        </strong>
        {currentClosure ? <span className="nightCard__busy">{currentClosure}</span> : <NightStopSignal signal={currentSignal} />}
      </div>
      {isVerifiedClosedVenue(currentStop.venueId) ? null : <Link<string> href={venueMapUrl(currentStop.venueId)}
        className="nightCard__logBtn" prefetch={false}>
        <PlusCircle size={16} aria-hidden="true" />Log a price
      </Link>}
      {undoButton}
    </div> : undoButton}
    {refused ? <p className="nightCard__endingError" role="alert">{refused}</p>
      : unsent && !undoable ? <p className="nightCard__endingStatus" role="status">
        {nightCrawlActionNote("arrived", "", "offline", { queued: true })}
      </p> : null}

    {currentTrain && (currentTrain.decision?.leaveByIso ? (
      <LastTrainLine decision={currentTrain.decision} stationName={currentTrain.station?.name ?? null} />
    ) : <TrainFallback />)}

    {!nextStop ? children : hidden || nextClosure ? (
      <NightLink id={entry.id} onCollapse={onCollapse}>
        <span className="nightCard__nextLabel">Next</span>
        <strong className="nightCard__nextName">{hidden ? `Stop ${stops.indexOf(nextStop) + 1}` : nextStop.venueName}</strong>
        {nextClosure && !hidden ? <span className="nightCard__nextWalk">{nextClosure}</span> : null}
        <span className="nightCard__nextAction">Night mode <ChevronRight size={16} aria-hidden="true" /></span>
      </NightLink>
    ) : (
      <div className="nightCard__nextStop" role="group" aria-label={`Next, ${nextStop.venueName}`}>
        <span className="nightCard__nextLabel">Next</span>
        <strong className="nightCard__nextName">{nextStop.venueName}</strong>
        {walk ? <span className="nightCard__nextWalk"><Footprints size={16} aria-hidden="true" />{walk}</span> : null}
        {currentStop ? null : <NightStopSignal signal={currentSignal} />}
        <div className="nightCard__nextActions">
          <DirectionsButton key={nextStop.venueId} from={currentStop} fromPoint={currentCoord} to={nextStop} toPoint={nextCoord}
            departAt={entry.startTime} />
          {sharedProgress && !canCheckIn ? (
            <Button asChild variant="ghost" size="large" shape="pill">
              <Link<string> prefetch={false} href={`/plan/${encodeURIComponent(entry.id)}${NIGHT_MODE_HASH}` as Route} onClick={onCollapse}>Night mode</Link>
            </Button>
          ) : canCheckIn && undoable ? null : (
            <Button ref={here} type="button" variant="ghost" size="large" shape="pill"
              aria-label={`I’m here, ${nextStop.venueName}`} onClick={() => void moveOn(nextStop)}>I&rsquo;m here</Button>
          )}
        </div>
      </div>
    )}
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
  const minsLeft = minutesUntilLeaveBy(current.leaveByIso, new Date(now)) ?? 0;
  const countdown = describeLeaveCountdown(minsLeft);
  const lastTrainGone = Boolean(current.finalLeaveByIso) && now >= leaveBy + current.walkMinutesEstimate * 60_000;
  const clock = londonClockLabel(leaveBy);

  const urgent = minsLeft <= 20;
  return (
    <div className="nightCard__train" data-urgent={urgent ? "" : undefined}>
      <TrainFront size={16} aria-hidden="true" />
      <span>
        {leaveBy >= now ? (
          <>
            Leave by <strong>{clock}</strong>{named ? ` for ${leaveByTarget(named)}` : ""}{countdown ? ` · ${countdown}` : ""}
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
