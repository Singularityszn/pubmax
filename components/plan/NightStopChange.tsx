"use client";

import { useEffect, useId, useMemo, useReducer, useRef, useState, type RefObject } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowDown } from "lucide-react";

import { useViewerSession } from "@/components/auth/useViewerSession";
import { PubPalMascot } from "@/components/pal/PubPalMascot";
import { useOwnPal } from "@/components/pal/useOwnPal";
import { routeStopsFromGenerated } from "@/components/plan/PlanComposer";
import { useSealedStops } from "@/components/plan/PlanNightPresentation";
import { canonicalStateFromBody, planSummaryGenerationBody, planSummaryRouteUpdateBody } from "@/components/plan/PlanSummary";
import { usePlanActionAccount } from "@/components/plan/usePlanActionAccount";
import { announcePlanRouteChanged, readPlanMemberResult } from "@/components/plan/usePlanMemberRead";
import { usePlanRoutePriceEstimates } from "@/components/plan/usePlanRoutePriceEstimates";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { readSupabaseSessionSignal } from "@/lib/authProviderRevision";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { currencyForVenueId, formatMoneyPence } from "@/lib/formatGbp";
import {
  holdsOffer,
  isShortDetour,
  nearestFirst,
  stopOffers,
  stopsWithOffer,
  stopWalk,
  transitionStopChange,
  type StopChangeTarget,
  type StopOffer,
} from "@/lib/nightStopChange";
import type { PlanState } from "@/lib/plan";
import { selectedPlanBeer } from "@/lib/planDrinkServing";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { hasPendingPlanMutation } from "@/lib/planMutationOutbox";
import { routeSaveOutcome } from "@/lib/planRouteEditor";
import { NO_PRICE_YET, planDrinkName, planStopDrinkPence, savedPlanDrink } from "@/lib/planStopDrinkPrice";
import { byPriceThen, isPriceLedAsk } from "@/lib/planStopSwap";
import type { SlidingDoorsPoints } from "@/lib/slidingDoors";
import { slidingDoorsJson, venuePoints } from "@/lib/slidingDoorsClient";
import "./nightStopChange.css";

const HELD_CHECK_IN = "A check-in is still waiting for signal. Change the stop once it's sent.";
const MOVED_ON = "The night changed while you were choosing. Nothing was saved. This is the latest route.";

type Props = {
  planId: string;
  plan: PlanState;
  target: StopChangeTarget;
  memberToken: string;
  /** A check-in is on its way, so the route must hold still. */
  busy: boolean;
  onPlan: (plan: PlanState) => void;
};

/** The host's own way to change the next stop without leaving Night mode. */
export default function NightStopChange(props: Props) {
  const { planId, plan, target, memberToken, onPlan } = props;
  const revision = Number(plan.plan.routeRevision ?? 1);
  const [result, setResult] = useState<string | null>(null);
  const resultLine = useRef<HTMLParagraphElement>(null);

  // A saved change rebuilds the panel, so the pressed button goes away.
  useEffect(() => {
    if (result && (!document.activeElement || document.activeElement === document.body)) {
      resultLine.current?.focus({ preventScroll: true });
    }
  }, [result]);

  /** Null when the change has ended, or the line to show beside the offer that is still open. */
  async function save(offer: StopOffer): Promise<string | null> {
    if (hasPendingPlanMutation(planId)) return HELD_CHECK_IN;
    const viewer = readSupabaseSessionSignal();
    let answer: Awaited<ReturnType<typeof slidingDoorsJson>> | null = null;
    try {
      // Leaving the screen does not cancel a save the host confirmed.
      answer = await slidingDoorsJson(`/api/plans/${encodeURIComponent(planId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", authorization: `Bearer ${memberToken}` },
        body: JSON.stringify(planSummaryRouteUpdateBody({
          stops: stopsWithOffer(plan, target, offer), expectedRouteRevision: revision, authority: null,
        })),
      }, new AbortController().signal);
    } catch { /* The save may still have landed, so the plan is read below. */ }
    if (viewer.aborted) return null;
    let latest = answer?.ok ? canonicalStateFromBody(answer.body) : null;
    if (!latest) {
      const read = await readPlanMemberResult(planId, "refresh");
      if (viewer.aborted) return null;
      latest = read.state === "received" ? canonicalStateFromBody(read.body) : null;
    }
    const conflict = answer !== null && routeSaveOutcome(answer.status, answer.ok) === "conflict";
    if (!latest) {
      return conflict ? "The night changed while you were choosing. Nothing was saved. Open the full plan to see the latest route."
        : "We can't tell if that saved. Check your signal, then try again.";
    }
    onPlan(latest);
    if (holdsOffer(latest, target.index, offer)) {
      trackEvent("planned_night_action", { type: "swapped" });
      announcePlanRouteChanged(planId);
      setResult(`${offer.venueName} is now stop ${target.index + 1}.${latest.crew.length > 1 ? " Let your crew know." : ""}`);
      return null;
    }
    if (conflict || Number(latest.plan.routeRevision ?? 1) !== revision) {
      announcePlanRouteChanged(planId);
      setResult(MOVED_ON);
      return null;
    }
    return answer ? errorMessageFrom(answer.body, "That didn't save. Your route is the same. Try again.")
      : offlineOrMessage("That didn't save. Your route is the same. Try again.");
  }

  return <div className="nightStopChange">
    {result ? <p ref={resultLine} tabIndex={-1} className="nightStopChange__result" role="status">{result}</p> : null}
    <StopChangePanel key={`${revision}:${target.stop.venueId}`} {...props} onAsk={() => setResult(null)} save={save} />
  </div>;
}

function StopChangePanel({ planId, plan, target, busy, onAsk, save }: Props & {
  onAsk: () => void;
  save: (offer: StopOffer) => Promise<string | null>;
}) {
  const [state, dispatch] = useReducer(transitionStopChange, { phase: "idle" });
  const [blocked, setBlocked] = useState<string | null>(null);
  const requireAccount = usePlanActionAccount(setBlocked);
  const { unresolved: checking } = useViewerSession();
  const pal = useOwnPal();
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<AbortController | null>(null);
  const requests = useRef(0);
  const saving = useRef(false);
  const stopName = `stop ${target.index + 1}`;
  const pints = planUsesPintPrices(savedPlanDrink(plan));
  const offer = state.phase === "offered" || state.phase === "saving" ? state.offers[state.index] ?? null : null;

  useEffect(() => () => search.current?.abort(), []);

  // Each step replaces the button that was pressed, so focus moves to the new step.
  const phase = state.phase;
  const lastPhase = useRef(phase);
  useEffect(() => {
    if (lastPhase.current === phase) return;
    lastPhase.current = phase;
    if (document.activeElement && document.activeElement !== document.body) return;
    root.current?.querySelector<HTMLElement>("[data-step-focus]")?.focus({ preventScroll: phase === "idle" });
  }, [phase]);

  async function ask() {
    onAsk();
    setBlocked(null);
    if (!requireAccount()) return;
    if (hasPendingPlanMutation(planId)) return setBlocked(HELD_CHECK_IN);
    const requestId = ++requests.current;
    dispatch({ type: "ask", requestId });
    const refuse = (message: string) => dispatch({ type: "refused", requestId, message });
    const controller = new AbortController();
    search.current?.abort();
    search.current = controller;
    try {
      const response = await slidingDoorsJson("/api/plans/generate", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(planSummaryGenerationBody(plan)),
      }, controller.signal);
      if (!response.ok) return refuse(errorMessageFrom(response.body, "No pubs came back that time. Your route is the same. Try again."));
      const body = response.body as { stops?: unknown; alternatives?: unknown; inferredContext?: { beerId?: string } } | null;
      const beer = selectedPlanBeer(savedPlanDrink(plan));
      if (beer && body?.inferredContext?.beerId !== beer.id) {
        return refuse(`We couldn’t check ${beer.label} at another pub. Your route is the same.`);
      }
      const found = stopOffers(plan, target, routeStopsFromGenerated(body?.stops, body?.alternatives));
      if (found.length === 0) return refuse("No other pub came up near this route. You can pick one yourself in the full plan.");
      const { points } = await venuePoints([target.from, target, target.to].flatMap((side) => side ? [side.stop.venueId] : [])
        .concat(found.map((pub) => pub.venueId)), controller.signal);
      if (controller.signal.aborted) return;
      const near = nearestFirst(found, target, points);
      dispatch({ type: "answered", requestId, points, offers: pints && isPriceLedAsk(plan.context ?? null)
        ? [
          ...byPriceThen(near.filter((pub) => isShortDetour(pub, target, points))
            .map((pub) => pub.priceKind === "listed" ? pub : { ...pub, estimatedPintPricePence: undefined, priceKind: undefined })),
          ...near.filter((pub) => !isShortDetour(pub, target, points)),
        ]
        : near });
    } catch {
      if (!controller.signal.aborted) refuse(offlineOrMessage("No pubs came back that time. Your route is the same. Try again."));
    }
  }

  async function confirm() {
    if (!offer || saving.current) return;
    saving.current = true;
    const requestId = ++requests.current;
    dispatch({ type: "confirm", requestId });
    try {
      dispatch({ type: "save_ended", requestId, message: await save(offer) });
    } finally {
      saving.current = false;
    }
  }

  function keep() {
    search.current?.abort();
    dispatch({ type: "keep" });
  }

  if (state.phase === "asking") {
    return <div ref={root} className="nightStopChange__panel">
      <p role="status">Looking for another pub near your route…</p>
      <Button type="button" variant="secondary" data-step-focus onClick={keep}>Keep current route</Button>
    </div>;
  }

  if (!offer || (state.phase !== "offered" && state.phase !== "saving")) {
    const line = blocked ?? (state.phase === "refused" ? state.message : null);
    return <div ref={root}>
      {line ? <p className="nightStopChange__line" role="status">{line}</p> : null}
      <button type="button" className="nightStopChange__ask" data-step-focus disabled={busy || checking} onClick={() => void ask()}>
        <PubPalMascot species={pal?.appearance.species} size={36} decorative />
        <span>Ask {pal?.name ?? "Pub Pal"} for another pub<small>{checking ? "Checking your sign-in…" : `Changes ${stopName} only, and you check it first`}</small></span>
      </button>
    </div>;
  }

  return <StopOfferView rootRef={root} plan={plan} target={target} offer={offer} points={state.points}
    canTryAnother={state.offers.length > 1} working={state.phase === "saving"} busy={busy} error={state.phase === "offered" ? state.error : null}
    onConfirm={() => void confirm()} onAnother={() => dispatch({ type: "another" })} onKeep={keep} />;
}

function StopOfferView({ rootRef, plan, target, offer, points, canTryAnother, working, busy, error, onConfirm, onAnother, onKeep }: {
  rootRef: RefObject<HTMLDivElement | null>;
  plan: PlanState;
  target: StopChangeTarget;
  offer: StopOffer;
  points: SlidingDoorsPoints;
  canTryAnother: boolean;
  working: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onAnother: () => void;
  onKeep: () => void;
}) {
  const isSealed = useSealedStops();
  const titleId = useId();
  const drink = useMemo(() => savedPlanDrink(plan), [plan]);
  const pints = planUsesPintPrices(drink);
  const beerId = selectedPlanBeer(drink)?.id;
  const priced = useMemo(() => [
    {
      venueId: target.stop.venueId,
      hasSelectedDrinkPriceEvidence: Boolean(target.stop.selectedDrinkPriceEvidence),
      selectedDrinkPriceEvidence: target.stop.selectedDrinkPriceEvidence,
      listedPint: target.stop.listedPint ?? null,
    },
    {
      venueId: offer.venueId,
      hasSelectedDrinkPriceEvidence: Boolean(offer.selectedDrinkPriceEvidence),
      selectedDrinkPriceEvidence: offer.selectedDrinkPriceEvidence,
      listedPint: offer.priceKind === "listed" && typeof offer.estimatedPintPricePence === "number" ? { pence: offer.estimatedPintPricePence, beerId } : null,
    },
  ], [offer, target.stop, beerId]);
  const { estimates, loadingVenueIds } = usePlanRoutePriceEstimates(priced, cityIdFromVenueId(target.stop.venueId) ?? "london", pints && !beerId);
  const [was, now] = priced.map((stop) => ({
    currency: currencyForVenueId(stop.venueId),
    pence: planStopDrinkPence(stop, drink) ?? estimates.get(stop.venueId) ?? null,
    loading: loadingVenueIds.has(stop.venueId),
    walk: stopWalk(target, stop.venueId, points),
  }));
  const unit = pints && !beerId ? "a pint" : `· ${planDrinkName(drink)}`;
  const side = target.from ? `from stop ${target.from.index + 1}` : target.to ? `to stop ${target.to.index + 1}` : "";
  const facts = (row: typeof was) => <small>
    {row?.loading ? "Checking the price…" : typeof row?.pence === "number" ? `${formatMoneyPence(row.pence, row.currency)} ${unit}` : NO_PRICE_YET}
    {row?.walk ? <><br />About {row.walk.leg} min {side}</> : null}
  </small>;
  const differences: string[] = [];
  if (typeof was?.pence === "number" && typeof now?.pence === "number" && now.currency === was.currency) {
    const more = now.pence - was.pence;
    differences.push(more === 0 ? "Same price" : `${formatMoneyPence(Math.abs(more), now.currency)} ${more > 0 ? "more" : "less"} a drink`);
  }
  if (was?.walk && now?.walk) {
    const more = now.walk.total - was.walk.total;
    differences.push(more === 0 ? "about the same walk" : `about ${Math.abs(more)} min ${more > 0 ? "more" : "less"} walking overall`);
  }
  const difference = differences.join(", ");

  return <section ref={rootRef} className="nightStopChange__panel" aria-labelledby={titleId} aria-busy={working}>
    <h3 id={titleId} tabIndex={-1} data-step-focus>Change stop {target.index + 1}?</h3>
    <div className="nightStopChange__trade">
      <p><span>Now</span><strong>{isSealed({ venueId: target.stop.venueId, position: target.stop.position }) ? `Stop ${target.index + 1}, still sealed` : target.stop.venueName}</strong>{facts(was)}</p>
      <ArrowDown size={ICON_SIZE.inline} aria-hidden="true" />
      <p aria-live="polite"><span>Instead</span><strong>{offer.venueName}</strong>{facts(now)}</p>
    </div>
    {difference ? <p className="nightStopChange__difference">{difference.charAt(0).toUpperCase() + difference.slice(1)}.</p> : null}
    <p>{was?.walk || now?.walk ? "Walks are straight-line estimates. " : ""}We haven&rsquo;t checked tonight&rsquo;s opening hours.</p>
    <p>{plan.crew.length > 1 ? "This changes the route for everyone. " : ""}Your other stops and check-ins stay the same.</p>
    {error ? <p className="nightStopChange__line" role="alert">{error}</p> : null}
    <div className="nightStopChange__actions">
      <Button type="button" disabled={busy || working} onClick={onConfirm}>{working ? "Changing…" : "Change stop"}</Button>
      {canTryAnother ? <Button type="button" variant="secondary" disabled={working} onClick={onAnother}>Try another pub</Button> : null}
      <Button type="button" variant="secondary" disabled={working} onClick={onKeep}>Keep current route</Button>
    </div>
  </section>;
}
