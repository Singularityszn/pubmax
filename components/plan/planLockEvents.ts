import { trackPlanCreation } from "@/lib/planAnalytics";
import { laneSourceFromSearch, trackEvent, trackMeaningfulCoreAction } from "@/lib/analytics";
import { offlineOrMessage } from "@/lib/apiErrorMessage";
import type { GeneratedPlanAnchor } from "@/components/plan/PlanComposer";
import type { PlanningIntentSource } from "@/lib/planningIntent";

export type ServerPlanCreationAttribution = {
  created: boolean;
  grounded: boolean;
};

/** What the person reads when the save fails. A request that never got an answer throws a TypeError whose own text is the browser's, not ours. */
export function planLockFailureText(caught: unknown): string {
  if (caught instanceof TypeError) return offlineOrMessage("Couldn't save the plan. Try again.");
  return caught instanceof Error ? caught.message : "Couldn't create the plan. Try again.";
}

/** Validate attribution returned by POST /api/plans; never source it from draft storage. */
export function serverPlanCreationAttribution(value: unknown): ServerPlanCreationAttribution | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { created?: unknown; grounded?: unknown };
  if (typeof row.created !== "boolean" || typeof row.grounded !== "boolean") return null;
  return { created: row.created, grounded: row.grounded };
}

/** Rebuild the exact props app/api/plans signed into plan_accepted. A Plan with no anchor is a direct Plan. */
export function planAcceptanceTelemetry(value: unknown, anchor: GeneratedPlanAnchor | null) {
  if (!serverPlanCreationAttribution(value)?.grounded || anchor?.outcome === "anchor-only") return null;
  const source: PlanningIntentSource | "direct-plan" = anchor?.source ?? "direct-plan";
  return { stops: 3, grounded: true, anchored: anchor !== null, routeReady: true, source } as const;
}

/**
 * The unsigned lock count. It needs the server's attribution and nothing else,
 * and stays inside the one-to-ten band the sanitizer accepts.
 */
function crawlLockedTelemetry(value: unknown, stops: number): { stops: number } | null {
  if (!serverPlanCreationAttribution(value) || !Number.isInteger(stops) || stops < 1 || stops > 10) return null;
  return { stops };
}

/** Rebuild the signed one-Stop save event from server attribution and the submitted anchor. */
export function planDraftSavedTelemetry(
  value: unknown,
  anchor: GeneratedPlanAnchor | null,
  stops: ReadonlyArray<{ venueId: string }>,
): {
  stops: 1;
  grounded: true;
  anchored: true;
  routeReady: false;
  source: PlanningIntentSource;
} | null {
  const attribution = serverPlanCreationAttribution(value);
  if (
    !attribution?.grounded
    || anchor?.outcome !== "anchor-only"
    || stops.length !== 1
    || stops[0]?.venueId !== anchor.venueId
  ) return null;
  return {
    stops: 1,
    grounded: true,
    anchored: true,
    routeReady: false,
    source: anchor.source,
  };
}

function responseEventToken(
  value: unknown,
  key: "planDraftSaved" | "planAccepted" | "meaningfulCoreAction",
): string | null {
  if (!value || typeof value !== "object") return null;
  const tokens = (value as { eventTokens?: unknown }).eventTokens;
  if (!tokens || typeof tokens !== "object") return null;
  const token = (tokens as Record<string, unknown>)[key];
  return typeof token === "string" && token.length <= 2_000 ? token : null;
}

// The lock's analytics, in their original order. The server's attribution
// decides what was created; signed tokens gate the acceptance events.
export function trackPlanLockEvents(
  body: Parameters<typeof planAcceptanceTelemetry>[0],
  attribution: NonNullable<ReturnType<typeof serverPlanCreationAttribution>>,
  planAnchor: Parameters<typeof planDraftSavedTelemetry>[1],
  completeStops: Parameters<typeof planDraftSavedTelemetry>[2],
): void {
  const acceptanceTelemetry = planAcceptanceTelemetry(body, planAnchor);
  const draftSavedTelemetry = planDraftSavedTelemetry(body, planAnchor, completeStops);
  const draftSavedToken = responseEventToken(body, "planDraftSaved");
  const acceptedToken = responseEventToken(body, "planAccepted");
  const meaningfulToken = responseEventToken(body, "meaningfulCoreAction");
  if (draftSavedTelemetry && draftSavedToken) {
    trackEvent("plan_draft_saved", draftSavedTelemetry, { deliveryToken: draftSavedToken });
  }
  // The lock is counted for every plan the server attributed, not only the
  // ones that carry signed acceptance tokens: those fail closed for a plan
  // with no grounding proof, such as a hand-built crawl.
  const lockTelemetry = crawlLockedTelemetry(body, completeStops.length);
  if (lockTelemetry) trackEvent("crawl_locked", lockTelemetry);
  if (acceptanceTelemetry && acceptedToken && meaningfulToken) {
    trackEvent("plan_accepted", acceptanceTelemetry, { deliveryToken: acceptedToken });
    trackMeaningfulCoreAction("plan_accepted", meaningfulToken);
  }
  // lane_to_plan only counts creations with lane provenance (?src=…, set
  // by lane surfaces such as the W1 Tonight lane). window.location is read
  // at submit time — not via useSearchParams — so this client component
  // needs no Suspense boundary on the server-rendered /plan page. Without
  // a known src the event stays silent: honest zero > invented signal.
  const laneSource = laneSourceFromSearch(window.location.search);
  if (attribution.created && laneSource) {
    trackEvent("lane_to_plan", { source: laneSource, stops: completeStops.length });
  }
  trackPlanCreation(attribution.created, completeStops);
}
