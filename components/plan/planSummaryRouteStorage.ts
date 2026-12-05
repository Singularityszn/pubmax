import { cleanSelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence";
import type { EditableStop, PendingRoute, RouteAlternative, RouteRevision } from "@/lib/planRouteEditor";

type PendingRouteV1 = PendingRoute & { version: 1; savedAt: string };

export const PLAN_PENDING_ROUTE_PREFIX = "pubmaxx:plan-pending-route:v1:";

export function pendingRouteKey(planId: string): string {
  return `${PLAN_PENDING_ROUTE_PREFIX}${planId}`;
}

function cleanRevision(value: unknown): RouteRevision | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) return value;
  return null;
}

export function routeRevisionFromPlanState(value: unknown): RouteRevision | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { routeRevision?: unknown; revision?: unknown; plan?: unknown };
  const direct = cleanRevision(row.routeRevision ?? row.revision);
  if (direct !== null) return direct;
  if (row.plan && typeof row.plan === "object") {
    const plan = row.plan as { routeRevision?: unknown; revision?: unknown };
    return cleanRevision(plan.routeRevision ?? plan.revision);
  }
  return null;
}

function cleanAlternative(value: unknown): RouteAlternative | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { venueId?: unknown; venueName?: unknown; name?: unknown; selectedDrinkPriceEvidence?: unknown };
  const venueId = typeof row.venueId === "string" ? row.venueId.trim() : "";
  const venueName = typeof row.venueName === "string"
    ? row.venueName.trim()
    : typeof row.name === "string" ? row.name.trim() : "";
  const evidence = cleanSelectedDrinkPriceEvidence(row.selectedDrinkPriceEvidence);
  return venueId && venueName ? { venueId, venueName, ...(evidence ? { selectedDrinkPriceEvidence: evidence } : {}) } : null;
}

export function cleanStops(value: unknown): EditableStop[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate, index) => {
    if (!candidate || typeof candidate !== "object") return [];
    const row = candidate as {
      venueId?: unknown;
      venueName?: unknown;
      position?: unknown;
      alternatives?: unknown;
      selectedDrinkPriceEvidence?: unknown;
    };
    const venueId = typeof row.venueId === "string" ? row.venueId.trim() : "";
    const venueName = typeof row.venueName === "string" ? row.venueName.trim() : "";
    if (!venueId || !venueName) return [];
    const alternatives = Array.isArray(row.alternatives)
      ? row.alternatives.flatMap((alternative) => {
        const cleaned = cleanAlternative(alternative);
        return cleaned ? [cleaned] : [];
      })
      : [];
    const selectedDrinkPriceEvidence = cleanSelectedDrinkPriceEvidence(row.selectedDrinkPriceEvidence);
    return [{
      venueId,
      venueName,
      position: typeof row.position === "number" ? row.position : index,
      ...(selectedDrinkPriceEvidence ? { selectedDrinkPriceEvidence } : {}),
      alternatives,
    }];
  });
}

export function parsePendingRoute(raw: string | null): PendingRoute | null {
  if (!raw || raw.length > 20_000) return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingRouteV1>;
    if (value.version !== undefined && value.version !== 1) return null;
    const stops = cleanStops(value.stops);
    if (!stops.length) return null;
    return {
      stops,
      expectedRouteRevision: cleanRevision(value.expectedRouteRevision),
      groundingProof: typeof value.groundingProof === "string" && value.groundingProof.length <= 8_000
        ? value.groundingProof
        : null,
      operationKey: typeof value.operationKey === "string" && value.operationKey.trim().length >= 8 && value.operationKey.trim().length <= 120
        ? value.operationKey.trim()
        : null,
    };
  } catch {
    return null;
  }
}

export function readPendingRoute(planId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(pendingRouteKey(planId));
  } catch {
    return null;
  }
}

function announcePendingRouteChange(planId: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(`pubmax:pending-route:${planId}`));
}

export function writePendingRoute(planId: string, pending: PendingRoute): void {
  try {
    localStorage.setItem(pendingRouteKey(planId), JSON.stringify({ ...pending, version: 1, savedAt: new Date().toISOString() } satisfies PendingRouteV1));
    announcePendingRouteChange(planId);
  } catch {
    // The editor remains usable in a storage-restricted browser.
  }
}

export function clearPendingRoute(planId: string): void {
  try {
    localStorage.removeItem(pendingRouteKey(planId));
    announcePendingRouteChange(planId);
  } catch {
    // Best effort only; a failed clear cannot publish a route.
  }
}

