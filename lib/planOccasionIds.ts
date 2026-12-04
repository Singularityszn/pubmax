import { isCultureCrawlChipId } from "@/lib/cultureCrawlIds";
import { PLAN_OCCASION_PARAM } from "@/lib/mapArrivalParams";

/** Closed occasion ids for soft-social plan deep links. */
export const SOFT_PLAN_OCCASION_IDS = ["quiet", "af", "coffee", "chill"] as const;
export type SoftPlanOccasionId = (typeof SOFT_PLAN_OCCASION_IDS)[number];

export function isSoftPlanOccasionId(value: unknown): value is SoftPlanOccasionId {
  return typeof value === "string" && (SOFT_PLAN_OCCASION_IDS as readonly string[]).includes(value);
}

export function parsePlanOccasionIdFromSearch(search: string): string | null {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search);
  } catch {
    return null;
  }
  const occasion = params.get(PLAN_OCCASION_PARAM);
  if (isSoftPlanOccasionId(occasion) || isCultureCrawlChipId(occasion)) {
    return occasion;
  }
  return null;
}

