import type { resolveRequestedPlanIntent } from "@/lib/planDraftArbitration";
import type { StoredPlanDraft } from "@/lib/planDraft";

export function composerRouteStaleForSave(input: {
  routeStale: boolean;
  ownCrawl: boolean;
  recoveredRouteDraft: { routeStale?: boolean } | null;
  groundingProof: string | null;
  createOperationKey: string | null;
}): boolean {
  const { routeStale, ownCrawl, recoveredRouteDraft, groundingProof, createOperationKey } = input;
  return routeStale || Boolean(ownCrawl && recoveredRouteDraft?.routeStale && !groundingProof && !createOperationKey);
}

/** Every material edit clears the proof or marks the route stale, so a live proof over the same stops is an unedited route. */
export function isUneditedRoute(
  route: { stops: readonly { venueId: string }[]; routeStale: boolean; groundingProof: string | null; createOperationKey: string | null } | null,
  draft: StoredPlanDraft | null,
): boolean {
  return Boolean(route && !route.routeStale && route.groundingProof && route.createOperationKey
    && (!draft || (draft.stops.length === route.stops.length && draft.stops.every((stop, index) => stop.venueId === route.stops[index]?.venueId))));
}

export function composerEntryMode(ownCrawl: boolean, wizardChosen: boolean): Pick<StoredPlanDraft, "entryMode"> {
  if (ownCrawl) return { entryMode: "manual" };
  return wizardChosen ? { entryMode: "wizard" } : {};
}

export function recoveredComposerRequest(input: {
  title: string;
  creatorName: string;
  startTime: string;
  recoveredIntent: ReturnType<typeof resolveRequestedPlanIntent>;
  recoveredDraft: StoredPlanDraft | null;
  explicitNightContext: StoredPlanDraft["explicitNightContext"];
}): StoredPlanDraft {
  const { title, creatorName, startTime, recoveredIntent, recoveredDraft, explicitNightContext } = input;
  return {
    title,
    creatorName,
    startTime,
    conciergeQuery: recoveredIntent.conciergeQuery,
    requestedStopCount: recoveredIntent.stopCount,
    requestedStopCountSource: recoveredIntent.stopCountSource,
    acceptedAnchor: recoveredDraft?.acceptedAnchor,
    entryMode: recoveredDraft?.entryMode,
    mysteryEnabled: recoveredDraft?.mysteryEnabled,
    provisionalStop: recoveredDraft?.provisionalStop,
    explicitNightContext,
    stops: [],
  };
}
