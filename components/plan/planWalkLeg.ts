import { haversineKm } from "@/lib/haversine";
import { walkLabel, walkMinutesBetween, type MeasuredLegMinutes, type RouteViewStop } from "@/lib/planRouteView";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import { legMinutes } from "@/lib/routeLegs";
import type { TrainCrawl } from "@/lib/planDraft";

type WalkLeg = { minutes: number; straight: boolean; train?: undefined } | { train: string; line: string } | null;

type CrawlStop = { venueId: string };

/** "Northern Line, 2 stops", or null when no direct train on the line joins these pubs. */
function trainLegText(crawl: TrainCrawl | undefined, from: CrawlStop, to: CrawlStop): string | null {
  const count = crawl?.stops[crawl.pubs.indexOf(from.venueId)]?.[crawl.pubs.indexOf(to.venueId)];
  return crawl && Number.isInteger(count) && count! > 0 ? `${crawl.line}, ${count} ${count === 1 ? "stop" : "stops"}` : null;
}

/** Whether any leg goes by train. We hold no train times, so such a route has no travel total. */
export function goesByTrain(crawl: TrainCrawl | undefined, stops: readonly CrawlStop[]): boolean {
  return stops.some((stop, index) => index > 0 && trainLegText(crawl, stops[index - 1]!, stop) !== null);
}

export function planWalkLeg(
  previous: RouteViewStop, stop: RouteViewStop, measured: MeasuredLegMinutes,
  fallback?: ReadonlyMap<string, PlanVenueOption>, crawl?: TrainCrawl,
): WalkLeg {
  const train = trainLegText(crawl, previous, stop);
  if (crawl && train) return { train, line: crawl.line };
  const minutes = walkMinutesBetween(previous, stop, measured);
  if (minutes !== null) return { minutes, straight: false };
  const from = fallback?.get(previous.venueId);
  const to = fallback?.get(stop.venueId);
  if (from?.lat === undefined || from.lng === undefined || to?.lat === undefined || to.lng === undefined) return null;
  const straight = legMinutes(haversineKm([from.lng, from.lat], [to.lng, to.lat]));
  return straight > 0 ? { minutes: straight, straight: true } : null;
}

export function planWalkText(leg?: WalkLeg) {
  if (!leg) return null;
  if (leg.train !== undefined) return leg.train;
  const walk = walkLabel(leg.minutes);
  return leg.straight ? `About ${walk} · straight line` : walk;
}

export function crawlWalkSummary(legs: readonly WalkLeg[]): string | null {
  if (legs.length === 0) return null;
  // We hold no train times, so a route with a train has no total.
  for (const leg of legs) if (leg?.train !== undefined) return leg.line;
  let minutes = 0;
  let straight = false;
  for (const leg of legs) {
    if (!leg || leg.train !== undefined) return null;
    minutes += leg.minutes;
    straight ||= leg.straight;
  }
  return straight ? `About ${walkLabel(minutes)} · includes straight-line estimates` : walkLabel(minutes);
}
