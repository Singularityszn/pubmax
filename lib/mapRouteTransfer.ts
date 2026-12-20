import { PLANNING_INTENT_SOURCES, type PlanningIntentSource } from "@/lib/planningIntent";
import {
  cleanRoutePrice,
  routeDraftContext,
  writePlanRouteDraftEnvelope,
  type ParsedPlanRouteDraft,
  type PlanRouteDraftOrigin,
  type PlanRouteDraftStorage,
} from "@/lib/planRouteDraft";

/**
 * L12 Map-to-Plan transfer seam. Maps a /api/plans/generate response into a
 * PlanRouteDraft V2 (origin "map-generated") so the Plan composer hydrates the
 * exact same Route — same Stops, order, anchor, and proof — without issuing a
 * second generation request. It only ever writes storage; it never fetches.
 * A malformed or incomplete Route maps to null and nothing is written, so the
 * caller falls back to the existing navigate-and-regenerate path.
 */

type RawVenue = Parameters<typeof cleanRoutePrice>[1] & {
  venueId?: unknown;
  venueName?: unknown;
};

type RawStop = RawVenue & {
  reason?: unknown;
  alternatives?: RawVenue[];
};

export type MapGeneratedRouteResponse = {
  outcome?: unknown;
  anchored?: unknown;
  anchorVenueId?: unknown;
  anchorSource?: unknown;
  groundingProof?: unknown;
  operationKey?: unknown;
  routeRevision?: unknown;
  stops?: RawStop[];
  inferredContext?: unknown;
  routeTotals?: unknown;
  planningConfidence?: unknown;
};

type RouteDraftValue = ParsedPlanRouteDraft["value"];

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Build the route-draft value from a generation response, or null when the
 * Stops are missing or malformed. Downstream `writePlanRouteDraftEnvelope`
 * re-validates every field, so partial or inconsistent data still fails closed.
 */
export function mapGeneratedRouteDraftValue(
  body: MapGeneratedRouteResponse | null | undefined,
  now = Date.now(),
): RouteDraftValue | null {
  if (!body || typeof body !== "object" || !Array.isArray(body.stops) || body.stops.length < 1) return null;

  const nightContext = routeDraftContext(body.inferredContext);
  if (body.inferredContext != null && !nightContext) return null;
  function venue(raw: RawVenue) {
    const venueId = text(raw?.venueId);
    const venueName = text(raw?.venueName);
    if (!venueId || !venueName) return null;
    return { venueId, venueName, ...cleanRoutePrice(venueId, raw, nightContext, "generated", now) };
  }

  const stops: RouteDraftValue["stops"] = [];
  for (const raw of body.stops) {
    const stop = venue(raw);
    if (!stop) return null;
    const reason = text(raw.reason);
    const alternatives = Array.isArray(raw.alternatives)
      ? raw.alternatives.map(venue).filter((alt) => alt !== null) : [];
    stops.push({ key: stops.length + 1, ...stop, ...(reason ? { reason } : {}), alternatives });
  }

  const anchoredOutcome = body.outcome === "route" || body.outcome === "anchor-only";
  const outcome = anchoredOutcome ? (body.outcome as "route" | "anchor-only") : "unanchored";
  const anchorVenueId = anchoredOutcome ? text(body.anchorVenueId) : null;
  const anchorSource = anchoredOutcome
    && typeof body.anchorSource === "string"
    && (PLANNING_INTENT_SOURCES as readonly string[]).includes(body.anchorSource)
    ? (body.anchorSource as PlanningIntentSource)
    : null;

  const confidence = body.planningConfidence as { warnings?: unknown } | null | undefined;
  const warnings = Array.isArray(confidence?.warnings)
    ? confidence.warnings.filter((warning): warning is string => typeof warning === "string")
    : [];
  const routeTotals = body.routeTotals as { distanceBasis?: unknown } | null | undefined;
  const transportBasis = routeTotals?.distanceBasis === "routed" || routeTotals?.distanceBasis === "street"
    ? routeTotals.distanceBasis
    : routeTotals
      ? "straight-line"
      : null;

  return {
    anchorVenueId,
    anchorSource,
    outcome,
    stops,
    alternatives: [],
    nightContext,
    routeTotals: (body.routeTotals ?? null) as RouteDraftValue["routeTotals"],
    transportBasis,
    planningConfidence: (body.planningConfidence ?? null) as RouteDraftValue["planningConfidence"],
    warnings,
    groundingProof: text(body.groundingProof),
    operationKey: text(body.operationKey),
    routeRevision: typeof body.routeRevision === "number" || typeof body.routeRevision === "string"
      ? body.routeRevision
      : null,
    routeStale: false,
  };
}

/**
 * Transfer a generate response into the Plan route draft. Returns true only
 * when the canonical V2 envelope was written. Storage exceptions and malformed
 * Routes are non-destructive and simply return false.
 */
export function transferGeneratedRouteToDraft(
  body: MapGeneratedRouteResponse | null | undefined,
  storage: PlanRouteDraftStorage | null,
  origin: PlanRouteDraftOrigin = "plan-generated",
  now = Date.now(),
): boolean {
  const value = mapGeneratedRouteDraftValue(body, now);
  if (!value || !storage) return false;
  return writePlanRouteDraftEnvelope(value, origin, storage, now).v2;
}

/**
 * Transfer a Map-generated Route into the Plan route draft. Returns true only
 * when the canonical V2 envelope was written. Storage exceptions and malformed
 * Routes are non-destructive and simply return false.
 */
export function transferMapRouteToDraft(
  body: MapGeneratedRouteResponse | null | undefined,
  storage: PlanRouteDraftStorage | null,
  now = Date.now(),
): boolean {
  return transferGeneratedRouteToDraft(body, storage, "map-generated", now);
}
