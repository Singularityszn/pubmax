import type { CrawlMode } from "@/lib/venues";

const ADD_TO_PLAN_LABEL = "Add to plan";
const IN_PLAN_LABEL = "In plan";

export type VenuePlanDoor =
  | { kind: "stop-1"; label: typeof ADD_TO_PLAN_LABEL }
  | {
      kind: "crawl";
      label: typeof ADD_TO_PLAN_LABEL | typeof IN_PLAN_LABEL;
      inCrawl: boolean;
    };

export function crawlInProgress(input: { mode: CrawlMode; builtCount: number }): boolean {
  return input.mode === "build" && input.builtCount > 0;
}

/**
 * The one plan door a phone pub sheet shows, or null when the sheet shows none
 * (not a pub, or no crawl to add to and no Stop 1 acceptance on offer).
 */
export function phoneVenuePlanDoor(input: {
  isPub: boolean;
  mode: CrawlMode;
  builtIds: readonly string[];
  venueId: string;
  canAcceptStop1: boolean;
}): VenuePlanDoor | null {
  if (!input.isPub) return null;
  if (crawlInProgress({ mode: input.mode, builtCount: input.builtIds.length })) {
    const inCrawl = input.builtIds.includes(input.venueId);
    return { kind: "crawl", label: inCrawl ? IN_PLAN_LABEL : ADD_TO_PLAN_LABEL, inCrawl };
  }
  return input.canAcceptStop1 ? { kind: "stop-1", label: ADD_TO_PLAN_LABEL } : null;
}
