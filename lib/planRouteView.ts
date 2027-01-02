// What the Plan result reads out of its stops: the one summary line, the walk
// between two stops and the price stamp on a card. Pure, so the card list, the
// header and the tests all say the same figure.
//
// The subtotal uses the prices selected for the stop cards. A walk measured
// for a different neighbour stays hidden until the map measures the new leg.

import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { currencyForVenueId, formatMoneyPence, type PriceCurrency } from "@/lib/formatGbp";
import { londonNightsAhead, parseLondonInput } from "@/lib/londonDateTimeInput";
import { matchingPlanPintPriceEvidence, type PlanPintPriceFields } from "@/lib/planPintPrice";
import type { SelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence";
import { legMinutes } from "@/lib/routeLegs";
import type { WalkLegDistance } from "@/lib/walkRoute";

export type RouteViewStop = PlanPintPriceFields & {
  venueId: string;
  venueName: string;
  displayPrice?: { pence: number; pint: boolean } | null;
  selectedDrinkPriceEvidence?: Pick<SelectedDrinkPriceEvidence, "pence"> | null;
  /** Minutes from the stop before it, as the generator timed them. */
  walkingMinutesFromPrevious?: number | null;
  /** The stop the generator timed that walk FROM. A reorder breaks the match. */
  walkFromVenueId?: string;
};

/** Walk minutes the browser measured per leg, keyed by `fromId>toId`. */
export type MeasuredLegMinutes = ReadonlyMap<string, number>;

export function legKey(fromVenueId: string, toVenueId: string): string {
  return `${fromVenueId}>${toVenueId}`;
}

/**
 * `/api/walk-route` legs, indexed by position, mapped onto the stops they join.
 * Only a routed leg is a measured walk: a straight-line one is not printed as one.
 */
export function measuredLegMinutes(
  venueIds: readonly string[],
  legs: readonly WalkLegDistance[],
): MeasuredLegMinutes {
  const out = new Map<string, number>();
  for (const leg of legs) {
    if (leg.source !== "ors") continue;
    const from = venueIds[leg.fromIndex];
    const to = venueIds[leg.toIndex];
    if (!from || !to || !Number.isFinite(leg.distanceKm) || leg.distanceKm <= 0) continue;
    // Timed from the routed distance at walking pace. The generator times its own
    // routed leg from the router's duration, so the two can differ by a minute.
    out.set(legKey(from, to), legMinutes(leg.distanceKm));
  }
  return out;
}

export type TimedPlanStop = { venueId: string; walkingMinutesFromPrevious?: number | null };

/** The generator's own minutes for each walk, keyed by the pubs it joins, so an edited route keeps only the walks it still has. */
export function plannedLegMinutes(stops: readonly TimedPlanStop[]): MeasuredLegMinutes {
  const out = new Map<string, number>();
  stops.forEach((stop, index) => {
    const from = stops[index - 1];
    const minutes = stop.walkingMinutesFromPrevious;
    if (!from || typeof minutes !== "number" || !(minutes > 0)) return;
    out.set(legKey(canonicalBundledVenueId(from.venueId), canonicalBundledVenueId(stop.venueId)), minutes);
  });
  return out;
}

/**
 * The walk into `stop` from `previous`. The generator's figure counts only when
 * it was timed from this very neighbour, otherwise the map's own measurement of
 * this pair, otherwise nothing.
 */
export function walkMinutesBetween(
  previous: RouteViewStop,
  stop: RouteViewStop,
  measured?: MeasuredLegMinutes,
): number | null {
  const timed = stop.walkingMinutesFromPrevious;
  if (
    typeof timed === "number"
    && Number.isFinite(timed)
    && timed >= 0
    && stop.walkFromVenueId === previous.venueId
  ) {
    return Math.max(1, Math.round(timed));
  }
  return measured?.get(legKey(previous.venueId, stop.venueId)) ?? null;
}

export function walkLabel(minutes: number): string {
  return `${minutes} min walk`;
}

/** `3 stops`, `1 stop`. The unit is the product's own word for a Stop. */
function stopCountLabel(count: number): string {
  return count === 1 ? "1 stop" : `${count} stops`;
}

type PricedStop = { venueId?: string };

/** A mixed route keeps each local price, without converting or adding different currencies. */
export function planCurrency(stops: readonly PricedStop[]): PriceCurrency | null {
  const first = currencyForVenueId(stops[0]?.venueId ?? "");
  return stops.every((stop) => currencyForVenueId(stop.venueId ?? "") === first) ? first : null;
}

export function routePriceTotals(amounts: readonly (number | null | undefined)[], stops: readonly PricedStop[] = []) {
  const currency = planCurrency(stops);
  let sum = 0;
  let pricedStops = 0;
  for (const pence of amounts) {
    if (typeof pence !== "number" || !Number.isSafeInteger(pence) || pence <= 0) continue;
    if (currency) sum += pence;
    pricedStops += 1;
  }
  const subtotalPence = currency && pricedStops > 0 ? sum : null;
  const pricePence = pricedStops === amounts.length ? subtotalPence : null;
  return { pricePence, subtotalPence, pricedStops, currency };
}

/** The plan's one cost line: a full total, or what the priced stops add up to. */
export function routePriceLabel(totals: ReturnType<typeof routePriceTotals>): string | null {
  if (!totals.currency) return totals.pricedStops ? "Prices in pounds and euros" : null;
  if (totals.pricePence !== null) return `${formatMoneyPence(totals.pricePence, totals.currency)} a head`;
  if (totals.subtotalPence === null) return null;
  return `${formatMoneyPence(totals.subtotalPence, totals.currency)} for ${totals.pricedStops} priced ${totals.pricedStops === 1 ? "stop" : "stops"}`;
}

/** An unmeasured report belongs on its stop, never in a subtotal or budget. */
export function routeStopPricePence(stop: RouteViewStop, displayPrice = stop.displayPrice): number | null {
  if (stop.selectedDrinkPriceEvidence) return null;
  return (displayPrice === undefined ? stop.estimatedPintPricePence : displayPrice?.pence) ?? null;
}

export function routeTotals(
  stops: readonly RouteViewStop[],
  measured?: MeasuredLegMinutes,
): ReturnType<typeof routePriceTotals> & { walkMinutes: number | null } {
  const prices = routePriceTotals(stops.map((stop) => routeStopPricePence(stop)), stops);
  let walkMinutes = 0;
  for (let index = 1; index < stops.length; index += 1) {
    const leg = walkMinutesBetween(stops[index - 1]!, stops[index]!, measured);
    if (leg === null) return { ...prices, walkMinutes: null };
    walkMinutes += leg;
  }
  return { ...prices, walkMinutes: stops.length > 1 ? walkMinutes : null };
}

export function routeHasKnownPintServings(stops: readonly RouteViewStop[]): boolean {
  return stops.length > 0 && stops.every((stop) =>
    stop.displayPrice === undefined
      ? !stop.selectedDrinkPriceEvidence && matchingPlanPintPriceEvidence(
        stop.venueId, stop.estimatedPintPricePence, stop.priceKind, stop.pintPriceEvidence,
      )?.serving === "pint"
      : stop.displayPrice?.pint === true,
  );
}

/**
 * `Fri 17 Oct, 19:00 · 3 stops · £18.00 a head · 18 min walk`, each part
 * only when it is real. The night is named by its DATE and not by "tonight":
 * the composer's default steps over tonight late in the evening
 * (`defaultLondonStartInput`), so a summary that only said "3 stops" let a
 * reader lock a plan for the wrong night.
 */
export function routeSummaryLine(
  stops: readonly RouteViewStop[],
  measured?: MeasuredLegMinutes,
  startInput?: string,
): string {
  const totals = routeTotals(stops, measured);
  return [
    startInput ? routeStartLabel(startInput) : null,
    stopCountLabel(stops.length),
    routePriceLabel(totals),
    totals.walkMinutes === null ? null : walkLabel(totals.walkMinutes),
  ].filter((part): part is string => part !== null).join(" · ");
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Past this many nights ahead a weekday alone reads as this week's, so the date rides with it. */
const WEEKDAY_ALONE_NIGHTS = 6;

/** `Fri 17 Oct, 19:00` from a London datetime-local value, or null when it is not one. */
export function routeStartLabel(startInput: string): string | null {
  const parts = parseLondonInput(startInput);
  if (!parts) return null;
  const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  const time = `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
  return `${WEEKDAYS[weekday]?.slice(0, 3)} ${parts.day} ${MONTHS[parts.month - 1]}, ${time}`;
}

/**
 * The page's heading: where and when, in the product's own words. When is the
 * start time's night against tonight's, a night running until 05:00 London: the
 * same night by its daypart, then tomorrow, then the weekday, with the date
 * once it is more than a week away. A start that has already passed is just the night.
 */
export function routeHeading(input: {
  daypart: string | null | undefined;
  areaName: string | null;
  startInput: string;
  now?: Date;
}): string {
  if (!input.areaName) return "Your route";
  const daytime = input.daypart === "daytime";
  const ahead = londonNightsAhead(input.startInput, input.now);
  if (ahead?.past) return `Your night in ${input.areaName}`;
  if (!ahead || ahead.nights <= 0) return `${daytime ? "Today" : "Tonight"} in ${input.areaName}`;
  const when = `${ahead.nights === 1 ? "Tomorrow" : WEEKDAYS[ahead.night.getUTCDay()]}${daytime ? "" : " night"}`;
  const date = ahead.nights > WEEKDAY_ALONE_NIGHTS
    ? `, ${ahead.night.getUTCDate()} ${MONTHS[ahead.night.getUTCMonth()]}`
    : "";
  return `${when} in ${input.areaName}${date}`;
}
