import { freshestCommunityPrice, type CommunityPrice } from "@/lib/communityPrice";
import { isRecentReport } from "@/lib/priceAskWindow";
import { LANDING_RECEIPT_LABEL } from "@/lib/landingHero";
import type { CrawlMode, SummaryDrop } from "@/lib/venues";

const ADD_TO_CRAWL_LABEL = "Add to crawl";
const IN_CRAWL_LABEL = "In crawl";

export type VenuePlanDoor =
  | { kind: "stop-1"; label: typeof ADD_TO_CRAWL_LABEL }
  | {
      kind: "crawl";
      label: typeof ADD_TO_CRAWL_LABEL | typeof IN_CRAWL_LABEL;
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
    return { kind: "crawl", label: inCrawl ? IN_CRAWL_LABEL : ADD_TO_CRAWL_LABEL, inCrawl };
  }
  return input.canAcceptStop1 ? { kind: "stop-1", label: ADD_TO_CRAWL_LABEL } : null;
}

export const LOG_WHAT_YOU_PAID_LABEL = LANDING_RECEIPT_LABEL;

export function hasFreshDrinkerPrice(
  input: {
    drops: readonly Pick<SummaryDrop, "createdAt" | "priceGbp" | "provenance">[] | undefined;
    communityPrices: readonly CommunityPrice[] | undefined;
  },
  now: number = Date.now(),
): boolean {
  const freshDrop = input.drops?.some((drop) => {
    const submittedAt = Date.parse(drop.createdAt);
    return drop.provenance !== "demo"
      && typeof drop.priceGbp === "number" && Number.isFinite(drop.priceGbp) && drop.priceGbp > 0
      && submittedAt <= now && isRecentReport({ submittedAt }, now);
  });
  if (freshDrop) return true;
  const price = freshestCommunityPrice(input.communityPrices);
  return price !== null && price.submittedAt <= now && isRecentReport(price, now);
}
