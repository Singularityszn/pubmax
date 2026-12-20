"use client";

import { PlanMapRecoveryLink } from "@/components/plan/PlanMapRecoveryLink";
import { Mic, MicOff, ShieldCheck, Sparkles } from "lucide-react";
import { startTransition, useEffect, useRef, useState } from "react";

import { MapRouteTransferButton } from "@/components/plan/MapRouteTransferButton";

import PubmaxxLoadingEmber from "@/components/brand/PubmaxxLoadingEmber";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { useAuth } from "@/components/auth/AuthProvider";
import { useTransientSpeechInput } from "@/components/plan/useTransientSpeechInput";
import AreaNewsBlock from "@/components/areanews/AreaNewsBlock";
import type { CityId } from "@/lib/cities";
import { unpricedPlanDrink, type AltCrawlStyle } from "@/lib/crawlUrl";
import { activeDrinkLane } from "@/lib/drinkLanes";
import { routePriceLabel, routePriceTotals } from "@/lib/planRouteView";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { generatedMapDrinkLane } from "@/lib/pubMap";
import { PLAN_FIELD_LABEL, PLAN_HEADING } from "@/lib/planCopy";
import { getNightAreasForCity, nearestRouteReadyNightArea, type NightAreaSlug } from "@/lib/nightAreas";
import { budgetCeiling, clearPlannerHandoff, readPlannerHandoff } from "@/lib/onboardingFlow";
import { inferNightContext, type NightContext } from "@/lib/nightPlanning";
import type { PlanBudgetSummary, PlanEndingRecommendation, PlanningConfidence, PlanRouteTotals } from "@/lib/planIntelligence";
import type { MapGeneratedRouteResponse } from "@/lib/mapRouteTransfer";
import { shouldWarmMapIntent } from "@/lib/mapWarmup";
import { writeDeviceNightContext } from "@/lib/nightProfileClient";
import { planRouteTotalsFallbackLabel, resolvePlanRouteTotalLabel } from "@/lib/planRouteTotalsClient";
import {
  isPlanStopCount,
  normalizePlanStopCount,
  DEFAULT_PLAN_STOP_COUNT,
  PLAN_STOP_COUNT_RANGE_SENTENCE,
  PLAN_STOP_COUNTS,
  type PlanStopCount,
} from "@/lib/planStopCount";
import { recordWebPushHighIntentAction } from "@/lib/webPushPrompt";
import { recordKeptAction } from "@/lib/nativeReviewPrompt";
import type { Venue } from "@/lib/venues";
import { errorMessageFrom, readApiJson } from "@/lib/apiErrorMessage";
import { mapPlanDrinkDefaultContext, type MapPlanDrinkSelection } from "@/lib/mapPlanDrinkPresentation";

type GeneratedStop = { venueId: string; venueName: string; estimatedPintPricePence?: number | null };

export type GeneratedMobilePlan = {
  stops: GeneratedStop[];
  context: NightContext;
  confidence: PlanningConfidence;
  budget: PlanBudgetSummary;
  routeTotals: PlanRouteTotals;
  endings: PlanEndingRecommendation[];
};

function budgetLabel({ context, budget, stops }: GeneratedMobilePlan) {
  if (!planUsesPintPrices(context) || budget.basis === "selected-drink-price-unavailable") return "No total for this drink.";
  if (budget.estimatedPerPersonPence !== null) return `£${(budget.estimatedPerPersonPence / 100).toFixed(2)} each · one pint per stop`;
  return routePriceLabel(routePriceTotals(stops.map((stop) => stop.estimatedPintPricePence))) ?? "Some prices are missing.";
}

const MOODS = ["quiet", "lively", "historic", "music", "garden"] as const;
const PACES = ["easy pace", "balanced pace", "fast pace"] as const;

type CurrentRoute = { stopIds: readonly string[]; style: AltCrawlStyle; drink?: MapPlanDrinkSelection };

function routeKey({ stopIds, style, drink }: CurrentRoute) {
  const order = drink?.unpricedPlan;
  const unpriced = typeof order === "object" ? [order.drinkCategory, order.drinkServing] : !!order;
  return JSON.stringify([stopIds, style, activeDrinkLane(drink?.drinkCategory ?? ""),
    drink?.drinkBrand ?? "", drink?.drinkSubtype ?? "", !!drink?.topShelfOnly, unpriced]);
}

function generatedRouteKey(stopIds: string[], context: NightContext) {
  const lane = generatedMapDrinkLane(context);
  return routeKey({
    stopIds,
    style: "pint",
    drink: { drinkCategory: activeDrinkLane(lane), drinkBrand: "", drinkSubtype: "", unpricedPlan: unpricedPlanDrink(context) },
  });
}

function planResponse(response: Response, data: unknown) {
  const body = data as {
    stops: GeneratedStop[];
    inferredContext: NightContext;
    planningConfidence: PlanningConfidence;
    budgetSummary: PlanBudgetSummary;
    routeTotals: PlanRouteTotals;
    endingRecommendations: PlanEndingRecommendation[];
  } | null;
  if (!response.ok || !body || !Array.isArray(body.stops) || !isPlanStopCount(body.stops.length) ||
    !body.inferredContext || !body.planningConfidence || !body.budgetSummary || !body.routeTotals ||
    !Array.isArray(body.endingRecommendations) || body.endingRecommendations.length !== 3) {
    throw new Error(errorMessageFrom(data, "PUBMAXX could not build that route."));
  }
  return body;
}

export function MobilePlanActivation({
  cityId,
  initialNightArea,
  venuesById,
  currentRoute,
  defaultDrinkSelection,
  onGenerated,
}: {
  cityId: CityId;
  /** Null when no area is crawl-ready, so the reader picks one. */
  initialNightArea: NightAreaSlug | null;
  venuesById?: ReadonlyMap<string, Venue>;
  currentRoute: CurrentRoute;
  defaultDrinkSelection?: MapPlanDrinkSelection;
  onGenerated: (plan: GeneratedMobilePlan) => void;
}) {
  const { user } = useAuth();
  const areas = getNightAreasForCity(cityId);
  // The first-run journey leaves the patch and budget the reader gave. They
  // are read once here and cleared in the effect below.
  const [handoff] = useState(() => {
    const held = readPlannerHandoff();
    const patchArea = held?.patch
      ? nearestRouteReadyNightArea(cityId, [held.patch.lng, held.patch.lat])
      : null;
    const ceiling = held?.budget ? budgetCeiling(held.budget) : null;
    return { area: patchArea?.slug ?? null, pintCeiling: ceiling };
  });
  const [query, setQuery] = useState(() => handoff.pintCeiling ? `maximum £${handoff.pintCeiling} per pint` : "");
  const [area, setArea] = useState<NightAreaSlug | null>(handoff.area ?? initialNightArea);
  const [areaTouched, setAreaTouched] = useState(handoff.area !== null);
  const [daypart, setDaypart] = useState<NightContext["daypart"]>("evening");
  const [daypartTouched, setDaypartTouched] = useState(false);
  const [mood, setMood] = useState<(typeof MOODS)[number]>("lively");
  const [moodTouched, setMoodTouched] = useState(false);
  const [pace, setPace] = useState<(typeof PACES)[number]>("balanced pace");
  const [paceTouched, setPaceTouched] = useState(false);
  const [typedBudgetLimit, setTypedBudgetLimit] = useState<string | null>(null);
  const [groupSize, setGroupSize] = useState(4);
  const [stopCount, setStopCount] = useState<PlanStopCount>(DEFAULT_PLAN_STOP_COUNT);
  const budgetLimit = typedBudgetLimit ?? "";
  const [groupSizeTouched, setGroupSizeTouched] = useState(false);
  const [stepFree, setStepFree] = useState(false);
  const [zeroProof, setZeroProof] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{
    request: string;
    route: string;
    confidence: PlanningConfidence;
    budgetLabel: string;
    routeTotalLabel: string;
    endings: PlanEndingRecommendation[];
    mapRoute: MapGeneratedRouteResponse;
  } | null>(null);
  const request = JSON.stringify([
    cityId, query.trim(), area, areaTouched, daypart, daypartTouched, groupSize, groupSizeTouched,
    moodTouched && mood, paceTouched && pace, stopCount, budgetLimit, stepFree, zeroProof,
  ]);
  const route = routeKey(currentRoute);
  const result = preview?.request === request && preview.route === route ? preview : null;
  const routeUpgradeRef = useRef<AbortController | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const speech = useTransientSpeechInput(query, setQuery);

  useEffect(() => {
    clearPlannerHandoff();
  }, []);

  // An edit made while the server is answering owns the next route.
  useEffect(() => () => { requestRef.current?.abort(); }, [request, route]);

  useEffect(() => () => {
    requestRef.current?.abort();
    requestRef.current = null;
    routeUpgradeRef.current?.abort();
    routeUpgradeRef.current = null;
  }, []);

  useEffect(() => {
    if (!shouldWarmMapIntent(navigator)) return;
    const controller = new AbortController();
    void fetch(`/api/plans/generate?cityId=${encodeURIComponent(cityId)}`, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    }).catch(() => {
      // This only removes cold-start work from the primary action. Generation
      // remains fully functional if warmup is unavailable or interrupted.
    });
    return () => controller.abort();
  }, [cityId]);

  // With no area chosen and none named in the outing, there is nowhere to plan.
  function requestPlan() {
    if (!area && !inferNightContext(query).context.nightArea) {
      setError("Pick an area first.");
      return;
    }
    void generate();
  }

  async function generate() {
    if (requestRef.current) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setError("");
    try {
      const inferred = inferNightContext(query);
      const inferredQuery = inferred.context;
      const queryFields = new Set(inferred.reasons.map((reason) => reason.field));
      const mapDrinkContext = mapPlanDrinkDefaultContext(defaultDrinkSelection, inferred, zeroProof);
      const atmosphere = [
        ...(moodTouched ? [mood] : []),
        ...(paceTouched ? [pace] : []),
      ];
      const context: Partial<NightContext> = {
        ...(area && (areaTouched || !inferredQuery.nightArea) ? { nightArea: area } : {}),
        ...(daypartTouched || !queryFields.has("daypart") ? { daypart } : {}),
        ...(groupSizeTouched || !queryFields.has("groupSize") ? {
          partyType: groupSize === 1 ? "solo" as const : "friends" as const,
          groupSize,
        } : {}),
        ...(queryFields.has("stopCount") ? {} : { stopCount }),
        ...(budgetLimit ? {
          budget: Number(budgetLimit) <= 22 ? "value" as const : "standard" as const,
          budgetLimitPence: Math.round(Number(budgetLimit) * 100),
        } : {}),
        ...(zeroProof ? { zeroProof: true } : {}),
        ...mapDrinkContext,
        ...(atmosphere.length ? { atmosphere } : {}),
        ...(stepFree ? { accessibility: ["step-free"] } : {}),
      };
      const response = await fetch("/api/plans/generate", {
        method: "POST",
        signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cityId, ...(query.trim() ? { query: query.trim() } : {}), context }),
      });
      const body = planResponse(response, await readApiJson(response));
      if (controller.signal.aborted) return;
      const generated = {
        stops: body.stops,
        context: body.inferredContext,
        confidence: body.planningConfidence,
        budget: body.budgetSummary,
        routeTotals: body.routeTotals,
        endings: body.endingRecommendations,
      } satisfies GeneratedMobilePlan;
      const stopIds = generated.stops.map((stop) => stop.venueId);
      setPreview({
        request,
        route: generatedRouteKey(stopIds, generated.context),
        confidence: generated.confidence,
        budgetLabel: budgetLabel(generated),
        routeTotalLabel: planRouteTotalsFallbackLabel(generated.routeTotals),
        endings: generated.endings,
        // Keep the original grounding proof and alternatives for the Plan transfer.
        mapRoute: body,
      });
      routeUpgradeRef.current?.abort();
      const routeController = new AbortController();
      routeUpgradeRef.current = routeController;
      void resolvePlanRouteTotalLabel(stopIds, generated.routeTotals, venuesById, routeController.signal)
        .then((routeTotalLabel) => {
          if (routeController.signal.aborted) return;
          setPreview((current) => (current ? { ...current, routeTotalLabel } : current));
        })
        .catch(() => {
          /* fail-soft: keep the straight-line label already shown */
        });
      if (!user) writeDeviceNightContext(generated.context, cityId, undefined, generated.context);
      // First meaningful plan action (starting a round): arms the daily-brief
      // explainer in an installed PWA. It stays a no-op in an ordinary web tab,
      // in the native shell and during SSR.
      recordWebPushHighIntentAction();
      // A kept plan is the second kept action in the store review table
      // (lib/nativeReviewPrompt.ts). It decides whether this is the moment; the
      // route below is never held up by it.
      void recordKeptAction("plan-kept");
      // Keep the planner result responsive while the map derives and paints
      // the route layers. Route activation is non-urgent and remains ordered.
      startTransition(() => onGenerated(generated));
    } catch (caught) {
      if (controller.signal.aborted) return;
      setError(caught instanceof Error ? caught.message : "PUBMAXX could not build that route.");
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        setLoading(false);
      }
    }
  }

  return (
    <form className="mobilePlannerIntent" aria-labelledby="mobile-plan-intent-title" noValidate onSubmit={(event) => { event.preventDefault(); requestPlan(); }}>
      <div className="mobilePlannerIntentHeading">
        <Sparkles size={20} aria-hidden="true" />
        <div>
          <h3 id="mobile-plan-intent-title">{PLAN_HEADING}</h3>
          <p>Choose {PLAN_STOP_COUNT_RANGE_SENTENCE} stops, all straight off the map.</p>
        </div>
      </div>
      <div className="mobilePlannerIntentInput">
        <label htmlFor="mobile-plan-query">{PLAN_FIELD_LABEL}</label>
        <div>
          <input id="mobile-plan-query" type="text" enterKeyHint="go" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Quiet in Soho, four of us, under £25" maxLength={500} />
          {speech.supported ? <Button type="button" variant="ghost" size="icon" aria-label={speech.listening ? "Stop listening" : "Say it out loud"} aria-pressed={speech.listening} onClick={speech.toggle}>{speech.listening ? <MicOff size={20} /> : <Mic size={20} />}</Button> : null}
        </div>
        {speech.listening ? <small role="status">Listening. The transcript stays in this field only.</small> : null}
        {speech.error ? <small role="status">{speech.error}</small> : null}
      </div>
      <div className="mobilePlannerIntentGrid">
        <label>Area<select value={area ?? ""} onChange={(event) => { setAreaTouched(true); setArea(event.target.value as NightAreaSlug); }}>{area ? null : <option value="" disabled>Pick an area</option>}{areas.map((nightArea) => <option key={nightArea.slug} value={nightArea.slug}>{nightArea.name}</option>)}</select></label>
        <label>Time<select value={daypart} onChange={(event) => { setDaypartTouched(true); setDaypart(event.target.value as NightContext["daypart"]); }}><option value="daytime">Daytime</option><option value="after_work">After work</option><option value="evening">Evening</option><option value="late_night">Late night</option></select></label>
        <label>People<input type="number" min="1" max="30" value={groupSize} onChange={(event) => { setGroupSizeTouched(true); setGroupSize(Math.max(1, Math.min(30, Number(event.target.value) || 1))); }} /></label>
        <label>Stops<select value={stopCount} onChange={(event) => setStopCount(normalizePlanStopCount(Number(event.target.value)))}>{PLAN_STOP_COUNTS.map((count) => <option key={count} value={count}>{count}</option>)}</select></label>
        <label>Max each<input type="number" inputMode="decimal" min="5" max="500" value={budgetLimit} onChange={(event) => setTypedBudgetLimit(event.target.value)} placeholder="£" /></label>
      </div>
      <AreaNewsBlock
        area={area}
        areaLabel={areas.find((nightArea) => nightArea.slug === area)?.name ?? area ?? ""}
      />
      <div className="mobilePlannerIntentChips" role="group" aria-label="Outing mood">
        {MOODS.map((value) => <Chip key={value} aria-pressed={moodTouched && mood === value} onClick={() => { setMoodTouched(true); setMood(value); }}>{value}</Chip>)}
      </div>
      <div className="mobilePlannerIntentChips" role="group" aria-label="Outing pace">
        {PACES.map((value) => <Chip key={value} aria-pressed={paceTouched && pace === value} onClick={() => { setPaceTouched(true); setPace(value); }}>{value.replace(" pace", "")}</Chip>)}
      </div>
      <div className="mobilePlannerIntentChips" role="group" aria-label="Route needs">
        <Chip aria-pressed={stepFree} onClick={() => setStepFree((current) => !current)}>Step-free</Chip>
        {/* "0.0 options" read as broken number formatting, not as a drink.
            The chip names the drink the way the rest of the app does. */}
        <Chip aria-pressed={zeroProof} onClick={() => setZeroProof((current) => !current)}>Alcohol-free</Chip>
      </div>
      <Button type="submit" size="large" className="w-full" disabled={loading} aria-busy={loading}>{loading ? <span className="mobilePlannerIntentPending"><PubmaxxLoadingEmber size={15} />Planning…</span> : "Make a plan"}</Button>
      {error ? <><p className="mobilePlannerIntentError" role="alert">{error}</p><PlanMapRecoveryLink /></> : null}
      {result ? (
        <div className="mobilePlannerResult">
          <div className="mobilePlannerConfidence" data-level={result.confidence.level} role="status">
            <ShieldCheck size={16} aria-hidden="true" />
            <div>
              <span>{result.budgetLabel}</span>
              {result.confidence.warnings.map((warning) => <small key={warning}>{warning}</small>)}
            </div>
          </div>
          <p className="mobilePlannerRouteTotal">{result.routeTotalLabel}</p>
          <MapRouteTransferButton response={result.mapRoute} />
          <p className="mobilePlannerNextStep">Only on this device.</p>
          <details>
            <summary>After the last stop</summary>
            <div className="mobilePlannerEndings">
              {result.endings.map((ending) => (
                <div key={ending.kind}>
                  <span><strong>{ending.label}</strong>{ending.preselected ? <small>Recommended</small> : null}</span>
                  <p>{ending.reason}</p>
                </div>
              ))}
            </div>
          </details>
        </div>
      ) : null}
    </form>
  );
}
