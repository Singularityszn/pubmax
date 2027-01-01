"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { PlanState } from "@/lib/plan";
import { isPlanTerminal } from "@/lib/planTerminal";
import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { slidingDoorsOptions, type SlidingDoorsKind, type SlidingDoorsOption } from "@/lib/slidingDoors";
import { slidingDoorsGenerationBody, slidingDoorsJson, venuePoints } from "@/lib/slidingDoorsClient";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { currencyForVenueId, formatMoneyPence } from "@/lib/formatGbp";
import { selectedPlanBeer } from "@/lib/planDrinkServing";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { selectedDrinkPriceDescription } from "@/lib/planSelectedDrinkPriceEvidence";
import { NO_PRICE_YET, planDrinkName, planStopDrinkPence, savedPlanDrink } from "@/lib/planStopDrinkPrice";
import { usePlanRoutePriceEstimates } from "@/components/plan/usePlanRoutePriceEstimates";
import { buildCrawlMapHref } from "@/lib/crawlUrl";
import { Button } from "@/components/ui/button";
import PlanRouteMiniMap from "@/components/plan/PlanRouteMiniMap";
import "./slidingDoors.css";

type Props = {
  planState: PlanState;
  memberToken: string;
  onProposalCreated(): void;
  ownerKey?: string;
};

const TITLES: Record<SlidingDoorsKind, string> = {
  original: "Your saved route",
  "shorter-walk": "A shorter walk",
  "plot-twist": "Plot twist",
};

/** The price line of each stop, the same as on the saved route. */
function useComparedPrices(planState: PlanState, options: readonly SlidingDoorsOption[] | undefined) {
  const drink = savedPlanDrink(planState);
  const pints = planUsesPintPrices(drink);
  const stops = useMemo(() => (options ?? []).flatMap((option) => option.stops.map((stop) => ({
    venueId: stop.venueId,
    hasSelectedDrinkPriceEvidence: Boolean(stop.selectedDrinkPriceEvidence),
    listedPint: option.listedPints.get(stop.venueId) ?? null,
  }))), [options]);
  const cityId = cityIdFromVenueId(planState.stops[0]?.venueId ?? "") ?? "london";
  const { estimates, loadingVenueIds } = usePlanRoutePriceEstimates(stops, cityId, pints && !selectedPlanBeer(drink));
  return (option: SlidingDoorsOption, stop: PlanState["stops"][number]): string => {
    if (!pints) return selectedDrinkPriceDescription(stop.selectedDrinkPriceEvidence, stop.venueId) ?? NO_PRICE_YET;
    const pence = planStopDrinkPence({ listedPint: option.listedPints.get(stop.venueId), estimatedPintPricePence: estimates.get(stop.venueId) }, drink);
    if (pence !== null) return `${planDrinkName(drink)} · ${formatMoneyPence(pence, currencyForVenueId(stop.venueId))}`;
    return loadingVenueIds.has(stop.venueId) ? "Checking price…" : NO_PRICE_YET;
  };
}

export default function SlidingDoors(props: Props) {
  return <SlidingDoorsContent key={`${props.planState.plan.id}:${props.memberToken}:${props.ownerKey ?? "device"}`} {...props} />;
}

function SlidingDoorsContent({ planState, memberToken, onProposalCreated }: Props) {
  const headingId = useId();
  const radioName = useId();
  const inFlight = useRef(false);
  const request = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const proposalKeys = useRef(new Map<string, string>());
  const [comparison, setComparison] = useState<{ revision: string; options: SlidingDoorsOption[] } | null>(null);
  const [selected, setSelected] = useState<SlidingDoorsKind>("original");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const revision = String(planState.plan.routeRevision ?? 1);
  const options = comparison?.revision === revision ? comparison.options : [];
  const choice = options.find((option) => option.kind === selected);
  const priceLine = useComparedPrices(planState, comparison?.options);
  const ended = isPlanTerminal(planState.plan.status);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; request.current?.abort(); };
  }, []);

  async function compare() {
    if (inFlight.current || !planState.context || ended) return;
    inFlight.current = true;
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setBusy(true); setMessage(""); setError(""); setComparison(null); setSelected("original");
    try {
      const generated: Array<{ kind: "shorter-walk" | "plot-twist"; body: unknown }> = [];
      for (const kind of ["shorter-walk", "plot-twist"] as const) {
        const response = await slidingDoorsJson("/api/plans/generate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(slidingDoorsGenerationBody(planState, kind)),
        }, controller.signal);
        const body = response.body;
        if (response.ok) generated.push({ kind, body });
        else if (generated.length === 0 && kind === "plot-twist") throw new Error(errorMessageFrom(body, "Couldn't check other routes. Try again."));
      }
      const ids = new Set(planState.stops.map((stop) => stop.venueId));
      for (const candidate of generated) {
        const body = candidate.body as { stops?: Array<{ venueId?: unknown }> };
        for (const stop of body.stops ?? []) if (typeof stop.venueId === "string") ids.add(stop.venueId);
      }
      const { points, incomplete } = await venuePoints([...ids], controller.signal);
      if (controller.signal.aborted || !alive.current) return;
      const next = slidingDoorsOptions(planState, generated, points);
      setComparison({ revision, options: next });
      if (incomplete) setError("Couldn't check every walk. Compare again.");
      setMessage(next.length === 1 ? "No better route found." : "Your route stays the same until the host agrees to a change.");
    } catch (caught) {
      if (!controller.signal.aborted && alive.current) setError(offlineOrMessage(caught instanceof Error ? caught.message : "Couldn't compare routes. Try again."));
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function propose() {
    if (inFlight.current || !choice || choice.kind === "original" || ended) return;
    inFlight.current = true;
    setBusy(true); setMessage(""); setError("");
    const controller = new AbortController();
    request.current = controller;
    const payload = JSON.stringify({
      reason: choice.kind === "shorter-walk" ? "A shorter walk, by straight-line estimate." : "A route with more pub history.",
      expectedRouteRevision: Number(revision), stops: choice.stops, resolvedConstraintIds: [],
      groundingProof: choice.groundingProof, operationKey: choice.operationKey,
    });
    const key = proposalKeys.current.get(payload) ?? crypto.randomUUID();
    proposalKeys.current.set(payload, key);
    try {
      const response = await slidingDoorsJson(`/api/plans/${encodeURIComponent(planState.plan.id)}/proposals`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${memberToken}`, "idempotency-key": key },
        body: payload,
      }, controller.signal);
      const body = response.body;
      if (!response.ok) {
        if (response.status === 409 || response.status === 410) setComparison(null);
        throw new Error(errorMessageFrom(body, "The route didn't change. Compare again."));
      }
      if (!alive.current) return;
      setComparison(null);
      setMessage("Sent. Everyone can vote below. The host decides.");
      onProposalCreated();
    } catch (caught) {
      if (!controller.signal.aborted && alive.current) setError(offlineOrMessage(caught instanceof Error ? caught.message : "Couldn't send this. Try again."));
    } finally {
      inFlight.current = false;
      if (alive.current) setBusy(false);
    }
  }

  if (ended || !planState.context) return null;

  return (
    <section className="slidingDoors" aria-labelledby={headingId}>
      <div className="slidingDoors__heading">
        <div><h4 id={headingId}>Other routes</h4></div>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void compare()}>{busy ? "Checking routes…" : options.length ? "Compare again" : "Compare routes"}</Button>
      </div>
      {options.length ? <fieldset className="slidingDoors__choices"><legend>Choose a route</legend>
        <div className="slidingDoors__grid">{options.map((option) => <label className="slidingDoors__option" key={option.kind} data-selected={selected === option.kind}>
          <span className="slidingDoors__name"><input type="radio" name={radioName} value={option.kind} checked={selected === option.kind} onChange={() => setSelected(option.kind)} /><strong>{TITLES[option.kind]}</strong></span>
          {option.kind === "plot-twist" ? <p>Pubs with more history.</p> : null}
          <ol>{option.stops.map((stop) => <li key={stop.venueId}>{stop.venueName}<small className="slidingDoors__price">{priceLine(option, stop)}</small></li>)}</ol>
          <p className="slidingDoors__distance">{option.straightLineKm === null ? "No walk distance." : `${option.straightLineKm.toFixed(1)} km in a straight line.`}</p>
        </label>)}</div>
        {choice && choice.stops.length >= 2 ? <div aria-label={`${TITLES[choice.kind]} map`}>
          <PlanRouteMiniMap stops={choice.stops} mapHref={buildCrawlMapHref(choice.stops.map((stop) => stop.venueId), savedPlanDrink(planState))} />
        </div> : null}
        {choice && choice.kind !== "original" ? <Button type="button" variant="secondary" disabled={busy} onClick={() => void propose()}>Suggest route</Button> : null}
      </fieldset> : null}
      {comparison && comparison.revision !== revision ? <p role="status">The route changed. Compare again.</p> : null}
      {message ? <p className="slidingDoors__message" role="status">{message}</p> : null}
      {error ? <p className="slidingDoors__error" role="alert">{error}</p> : null}
    </section>
  );
}
