"use client";

import { selectedPlanBeer, type PlanDrink } from "@/lib/planDrinkServing";
import Link from "next/link";
import type { Route } from "next";
import { useEffect, useState, type CSSProperties } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowUpRight, CalendarClock, Music, Tag, Ticket, Tv, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePlanActionAccount } from "@/components/plan/usePlanActionAccount";
import { usePlanRoutePriceEstimates } from "@/components/plan/usePlanRoutePriceEstimates";

// Type-only import of the wire contract — the API and this component share one
// source of truth (lib/planGetIn) so the shapes cannot drift. Erased at build,
// so no server code reaches the client bundle.
import type { PlanGetInReportDTO, PlanGetInStopDTO } from "@/lib/planGetIn";
import KeepPlanCopy from "@/components/plan/KeepPlanCopy";
import type { PlanState } from "@/lib/plan";
import PlanReceipt from "@/components/plan/PlanReceipt";
import PlanStopDeal, { usePlanStopDeals } from "@/components/plan/PlanStopDeal";
import PlanRouteMiniMap from "@/components/plan/PlanRouteMiniMap";
import { MysteryStopTitle, useSealedStops } from "@/components/plan/PlanNightPresentation";
import { buildCrawlMapHref } from "@/lib/crawlUrl";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { discardBody } from "@/lib/responseBody";
import { isValidWhatsOnRow, type WhatsOnKind, type WhatsOnRow } from "@/lib/whatsOn";
import { stopEventChips, type StopEventChip } from "@/lib/planWhatsOn";
import { SourceCredit } from "@/components/out/SourceCredit";
import { FootballDataCredit } from "@/components/out/FootballDataCredit";
import type { CityId } from "@/lib/cities";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { currencyForVenueId, formatMoneyPence } from "@/lib/formatGbp";
import { routePriceLabel, routePriceTotals } from "@/lib/planRouteView";
import { cleanSelectedDrinkPriceEvidence, selectedDrinkReportDate, type SelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence";
import { fetchPlanSeat } from "@/lib/planSessionCapability";
import { NO_PRICE_YET, NO_PRICES_YET, planDrinkName, planStopDrinkPence, type PlanStopListedPint } from "@/lib/planStopDrinkPrice";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

type RouteStop = { venueId: string; venueName: string; position: number; closure?: string | null; selectedDrinkPriceEvidence?: SelectedDrinkPriceEvidence };
const NO_LISTED_PINTS: ReadonlyMap<string, PlanStopListedPint> = new Map();

type StopSignal = PlanGetInStopDTO;
type GetInReport = PlanGetInReportDTO;

type FetchState = "loading" | "ready" | "unavailable";

// Same glyph vocabulary as the venue-sheet W1 "on tonight" chips
// (components/map/VenueTonightChips.tsx) so a stop event reads as the same
// signal wherever it appears — redeclared locally rather than imported since
// that module is a held map-lane surface.
const KIND_ICON: Record<WhatsOnKind, LucideIcon> = {
  quiz: CalendarClock,
  sport: Tv,
  deal: Tag,
  music: Music,
  event: Ticket,
};

const CONFIDENCE_LABEL: Record<StopEventChip["confidence"], string> = {
  confirmed: "Confirmed",
  listed: "Listed",
  derived: "Inferred",
};

export default function PlanRoute({
  planId,
  startTime,
  stops,
  visitedPositions = [],
  drink = null,
  cityId = null,
  listedPints = NO_LISTED_PINTS,
  receiptTitle,
  anchorVenueId,
  onSwapStop,
  copyOf,
}: {
  planId: string;
  startTime: string;
  stops: RouteStop[];
  visitedPositions?: readonly number[];
  drink?: PlanDrink | null;
  cityId?: CityId | null;
  listedPints?: ReadonlyMap<string, PlanStopListedPint>;
  /** The plan's name: shows Get the receipt under the total. */
  receiptTitle?: string;
  /** The pub the plan was made around, which stays Stop 1. */
  anchorVenueId?: string | null;
  /** Present for a member who can change the route. */
  onSwapStop?: (venueId: string) => void;
  /** The member's plan, kept on this device for a night without signal. */
  copyOf?: { night: PlanState; answer: object };
}) {
  const [report, setReport] = useState<GetInReport | null>(null);
  const [state, setState] = useState<FetchState>("loading");
  const [events, setEvents] = useState<Map<string, StopEventChip>>(new Map());
  const venueKey = stops.map((stop) => stop.venueId).join(",");

  useEffect(() => {
    let active = true;
    fetchPlanSeat(`/api/plans/${planId}/getin`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("unavailable"))))
      .then((body: GetInReport) => {
        if (!active) return;
        setReport(body && Array.isArray(body.stops) ? body : null);
        setState(body && Array.isArray(body.stops) ? "ready" : "unavailable");
      })
      .catch(() => {
        if (active) setState("unavailable");
      });
    return () => {
      active = false;
    };
  }, [planId, venueKey]);

  // On-tonight event chips (C3): honest, grounded from the primary What's-On
  // spine — the same venueId-exact join the venue sheet's W1 badges use. Fail
  // soft: any fetch failure or no-match simply renders no chips.
  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/whats-on?window=tonight&limit=60", {
          signal: controller.signal,
          headers: { accept: "application/json" },
        });
        if (!res.ok) {
          discardBody(res);
          return;
        }
        const body = (await res.json()) as { rows?: unknown };
        const rows = Array.isArray(body.rows)
          ? body.rows.filter((row): row is WhatsOnRow => isValidWhatsOnRow(row))
          : [];
        const chips = stopEventChips(rows, venueKey ? venueKey.split(",") : [], startTime);
        if (!controller.signal.aborted) setEvents(chips);
      } catch {
        /* fail-soft: no chips */
      }
    })();
    return () => controller.abort();
  }, [venueKey, startTime]);

  const deals = usePlanStopDeals(venueKey, startTime);
  const isSealed = useSealedStops(visitedPositions);
  const hidden = stops.some(isSealed);
  const signals = new Map((report?.stops ?? []).map((stop) => [stop.venueId, stop]));
  const groupSize = report?.groupSize ?? 0;
  // Keep the ordered walk when selecting one stop. A mixed-city list falls
  // back to individual venue links rather than implying a walk between cities.
  const walkRouteHref = hidden ? null : buildCrawlMapHref(stops.map((stop) => stop.venueId), drink);
  const drinkName = planDrinkName(drink);
  const usesPints = !drink || planUsesPintPrices(drink);
  const planned = <T,>(rows: readonly T[]) => rows.filter((_, index) => !stops[index]?.closure);
  const priceEstimates = usePlanRoutePriceEstimates(planned(stops).map((stop) => ({
    venueId: stop.venueId,
    hasSelectedDrinkPriceEvidence: Boolean(stop.selectedDrinkPriceEvidence),
    listedPint: listedPints.get(stop.venueId),
  })), cityId, usesPints && !selectedPlanBeer(drink));
  const prices = stops.map((stop) => planStopDrinkPence({
    selectedDrinkPriceEvidence: cleanSelectedDrinkPriceEvidence(stop.selectedDrinkPriceEvidence),
    listedPint: listedPints.get(stop.venueId),
    estimatedPintPricePence: priceEstimates.estimates.get(stop.venueId),
  }, drink));
  const comparablePrices = usesPints ? prices : prices.map(() => null);
  const hasReports = !usesPints && prices.some((pence) => pence !== null);
  const priceCheckPending = priceEstimates.loadingVenueIds.size > 0;

  return (
    <div className="planRoute">
      {copyOf ? <KeepPlanCopy {...copyOf} listedPints={listedPints} estimates={priceEstimates.estimates} /> : null}
      {/* Route card (T8): a read-only MapLibre preview of the crawl, numbered
          stops, and the walking line once its streets are known. Tapping it opens the same
          map deep link. Degrades to nothing when it can't locate ≥2 stops or
          WebGL2 is unavailable, so the deep link below always stands on its own. */}
      {!hidden && stops.length >= 2 && !stops.some((stop) => stop.closure) ? (
        <PlanRouteMiniMap stops={stops} mapHref={walkRouteHref} />
      ) : null}
      {walkRouteHref ? (
        <Button asChild variant="secondary" className="planRoute__walk">
          <Link<string> href={walkRouteHref}>
            See the walk
            <ArrowUpRight size={ICON_SIZE.inline} aria-hidden="true" />
          </Link>
        </Button>
      ) : null}
      {state === "ready" && groupSize > 0 ? (
        <p className="planRoute__basis">
          How easy it may be to get in with {groupSize === 1 ? "one" : groupSize}. Entry isn&apos;t guaranteed.
        </p>
      ) : null}
      <div className="planRoute__stopsTrack">
        <ol className="planSummary__stops">
          {stops.map((stop, index) => {
            const signal = signals.get(stop.venueId);
            const walk = signal?.walk;
            const pence = prices[index] ?? null;
            return (
              <li key={`${stop.position}-${stop.venueId}`} style={{ "--i": index } as CSSProperties}>
                <span className="planSummary__marker">{index + 1}</span>
                <div className="planRoute__body">
                  <MysteryStopTitle venueId={stop.venueId} name={stop.venueName} position={stop.position} alreadyVisited={visitedPositions.includes(stop.position)} />
                  {stop.closure ? (
                    <ClosedStop label={stop.closure} number={index + 1} anchored={index === 0 && stop.venueId === anchorVenueId}
                      onSwap={onSwapStop ? () => onSwapStop(stop.venueId) : undefined} />
                  ) : (
                    <>
                      <small className="planRoute__price" data-priced={pence !== null ? "true" : undefined}>
                        {drinkName} · {pence !== null ? <b>{formatMoneyPence(pence, currencyForVenueId(stop.venueId))}</b> : priceEstimates.loadingVenueIds.has(stop.venueId) ? <PriceLoading label="Checking price" /> : NO_PRICE_YET}
                        {!usesPints && pence !== null && stop.selectedDrinkPriceEvidence ? ` · ${selectedDrinkReportDate(stop.selectedDrinkPriceEvidence)}` : null}
                      </small>
                      {!isSealed(stop) && <StopEventBadge event={events.get(stop.venueId)} />}
                      {isSealed(stop) ? null : <PlanStopDeal deal={deals.get(stop.venueId)} />}
                      {isVerifiedClosedVenue(stop.venueId) || isSealed(stop) ? null : <Link<string> href={walkRouteHref
                        ? `${walkRouteHref}&sel=${encodeURIComponent(stop.venueId)}` as Route
                        : venueMapUrl(stop.venueId)}>See map</Link>}
                      {hidden && index > 0 && state !== "loading" && <small className="planRoute__price">
                        {walk && walk.from === stops[index - 1]?.venueId
                          ? `About ${walk.minutes} min walk${walk.straight ? " · straight line" : ""}`
                          : "Walk time unknown"}
                      </small>}
                      <StopGetIn state={state} signal={signal} sealed={isSealed(stop)} />
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        {planned(stops).length > 0 ? (
          <p className="planRoute__total" data-testid="plan-route-total">
            {drinkName} · {priceCheckPending ? <PriceLoading label="Checking prices" /> : routePriceLabel(routePriceTotals(planned(comparablePrices), planned(stops))) ?? (hasReports ? "No total yet" : NO_PRICES_YET)}
          </p>
        ) : null}
        {hidden ? null : receiptTitle && planned(stops).length > 0 && !priceCheckPending ? (
          <PlanReceipt title={receiptTitle} drinkName={drinkName} stops={planned(stops)} prices={planned(comparablePrices)} />
        ) : receiptTitle && planned(stops).length > 0 ? <span className="planRoute__signal--loading" role="status" aria-label="Loading receipt" /> : null}
      </div>
    </div>
  );
}

/** A stop whose pub has closed keeps its place. Only a member who can edit the route can swap it. */
function ClosedStop({ label, number, anchored, onSwap }: { label: string; number: number; anchored: boolean; onSwap?: () => void }) {
  const wayOut = anchored ? " This plan starts here. Make a new plan to meet elsewhere."
    : onSwap ? "" : " Ask the host to swap it.";
  return (
    <>
      <p className="planRoute__closed"><b>{label}</b>{wayOut ? `.${wayOut}` : null}</p>
      {onSwap && !anchored ? (
        <Button type="button" variant="secondary" className="planRoute__swap" onClick={onSwap}>Swap stop {number}</Button>
      ) : null}
    </>
  );
}

function PriceLoading({ label }: { label: string }) {
  return <span role="status" aria-label={label}><span className="planRoute__priceLoading" aria-hidden="true" /></span>;
}

function StopEventBadge({ event }: { event: StopEventChip | undefined }) {
  if (!event) return null;
  const Icon = KIND_ICON[event.kind];
  return (
    <>
      <span className="planRoute__event" data-kind={event.kind} title={CONFIDENCE_LABEL[event.confidence]}>
        <Icon size={14} aria-hidden="true" />
        {event.label}
      </span>
      <SourceCredit source={event.source} />
      <FootballDataCredit rowId={event.rowId} />
    </>
  );
}

function StopGetIn({ state, signal, sealed }: { state: FetchState; signal: StopSignal | undefined; sealed: boolean }) {
  const requireAccount = usePlanActionAccount();
  if (state === "loading") {
    return <span className="planRoute__signal planRoute__signal--loading" aria-hidden="true" />;
  }
  if (state === "unavailable" || !signal) return null;

  const { busyness, getIn, booking } = signal;
  const closed = busyness?.isOpen === false;

  return (
    <div className="planRoute__signal" data-fit={getIn.fit}>
      {busyness ? (
        <span className="planRoute__busy" title={busyness.explanation}>
          <span className="planRoute__dot" data-level={busyness.level} aria-hidden="true" />
          {closed ? "Probably closed now" : busyness.label}
        </span>
      ) : null}
      <span className="planRoute__fit" title={getIn.reason}>
        {getIn.label}
      </span>
      {!sealed && booking.available && booking.href ? (
        <a
          className="planRoute__book"
          href={booking.href}
          onClick={(event) => { if (!requireAccount()) event.preventDefault(); }}
          target="_blank"
          rel="noreferrer noopener"
        >
          {booking.label}
        </a>
      ) : null}
    </div>
  );
}
