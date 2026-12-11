export const CRAWL_ARRIVAL_PARAMS = [
  "to", "pubs", "sel", "style", "mode", "q", "area", "drink", "cocktails", "landmark", "band", "food",
  "garden", "max", "alt", "log", "crawl", "experience", "mapNotice",
] as const;
export const TRUSTED_HANDOFF_ARRIVAL_PARAMS = ["plan", "accept", "src"] as const;
export const PLAN_DESCRIBE_PARAM = "describe";
export const PLAN_OCCASION_PARAM = "occasion";
export const PLAN_QUERY_PARAM = "query";
export const PLAN_MANUAL_ENTRY_PARAM = "build";
export const PLAN_MANUAL_ENTRY_HREF = `/plan?${PLAN_MANUAL_ENTRY_PARAM}=1`;
export const PLAN_HANDOFF_PARAMS = [PLAN_QUERY_PARAM, PLAN_OCCASION_PARAM, PLAN_DESCRIBE_PARAM] as const;

export function requestsManualPlanEntry(search: string): boolean {
  return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search)
    .get(PLAN_MANUAL_ENTRY_PARAM) === "1";
}

export function planManualEntryHref(pubName: string): string {
  const params = new URLSearchParams({
    [PLAN_MANUAL_ENTRY_PARAM]: "1",
    pubName,
  });
  return `/plan?${params.toString()}`;
}

export function requestedPlanManualEntryPubName(search: string): string | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const name = params.get("pubName")?.trim();
  return name ? name.slice(0, 160) : null;
}

export function searchHasArrivalParam(search: string, keys: readonly string[]): boolean {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  for (const key of keys) if (params.has(key)) return true;
  return false;
}
