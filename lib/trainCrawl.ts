// A crawl that goes by one train line. Only the unfinished draft carries it, so a leg is
// looked up by the two pubs it joins and an edit can never leave a train on the wrong leg.

import { isRecord } from "@/lib/isRecord";
import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";

/** `stops[a][b]` is the number of stops a direct train takes from pub a to pub b. 0 when none runs. */
export type TrainCrawl = { line: string; pubs: string[]; stops: number[][] };

type CrawlStop = { venueId: string };

export function cleanTrainCrawl(value: unknown): TrainCrawl | undefined {
  if (!isRecord(value)) return;
  const { line, pubs, stops } = value;
  if (typeof line !== "string" || !line.trim() || line.length > 60) return;
  if (!Array.isArray(pubs) || pubs.length < 2 || pubs.length > MAX_PLAN_STOP_COUNT
    || !pubs.every((id) => typeof id === "string" && id.length <= 200)) return;
  if (!Array.isArray(stops) || stops.length !== pubs.length || !stops.every((row) => Array.isArray(row)
    && row.length === pubs.length && row.every((count) => Number.isInteger(count) && count >= 0 && count < 100))) return;
  return { line, pubs: [...pubs], stops: stops.map((row) => [...row]) };
}

/** "Northern Line, 2 stops", or null when no direct train on the line joins these pubs. */
export function trainLegText(crawl: TrainCrawl | undefined, from: CrawlStop, to: CrawlStop): string | null {
  const count = crawl?.stops[crawl.pubs.indexOf(from.venueId)]?.[crawl.pubs.indexOf(to.venueId)];
  return crawl && count ? `${crawl.line}, ${count} ${count === 1 ? "stop" : "stops"}` : null;
}

/** Whether any leg goes by train. We hold no train times, so such a route has no travel total. */
export function goesByTrain(crawl: TrainCrawl | undefined, stops: readonly CrawlStop[]): boolean {
  return stops.some((stop, index) => index > 0 && trainLegText(crawl, stops[index - 1]!, stop) !== null);
}
