import { isNightAreaRouteReady, type NightArea } from "@/lib/nightAreas";

export function nightAreaCoverageDetail(area: NightArea, now: Date): string {
  if (isNightAreaRouteReady(area, now)) {
    return "Enough checked information to plan a crawl.";
  }
  return "Area review is unavailable. Check opening times and travel before you go.";
}

export function getHomeEndingDescription(
  stationName: string | null,
  leaveByIso: string | null,
): string {
  return leaveByIso
    ? `Live leave-by time for ${stationName ?? "the nearest station"}.`
    : `Check ${stationName ?? "the nearest station"} before you confirm.`;
}

export function keepGoingDistanceDescription(distanceKm: number): string {
  return `${distanceKm.toFixed(1)} km straight-line`;
}

export function nextStopWalkDescription(minutes: number): string {
  return `about ${minutes} min on foot, straight-line estimate`;
}

function formatCoverageDate(value: string | null): string | null {
  if (!value) return null;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(timestamp));
}

/** Keep the review window visible anywhere coverage is presented. */
export function nightAreaCoverageMeta(area: NightArea, now = new Date()): string {
  const reviewed = formatCoverageDate(area.lastReviewedAt);
  const expires = formatCoverageDate(area.reviewExpiresAt);
  if (!reviewed) return "Not checked yet.";
  if (!expires) return `Last checked ${reviewed}.`;
  const expiry = Date.parse(area.reviewExpiresAt ?? "");
  if (Number.isFinite(expiry) && expiry <= now.getTime()) {
    return `Last checked ${reviewed} · review expired ${expires}.`;
  }
  return `Last checked ${reviewed} · review through ${expires}.`;
}

type NightAreaCoverageTone = "ready" | "review" | "capture" | "discovery" | "paused";

export type NightAreaCoverageSummary = {
  label: string;
  detail: string;
  tone: NightAreaCoverageTone;
};

const GATE_LABELS: Partial<Record<NightArea["missingEvidence"][number], string>> = {
  venue_density: "venue density",
  identity_conflict: "venue identity checks",
  opening_hours: "opening hours",
  price_coverage: "price coverage",
  amenity_coverage: "amenity coverage",
  transport_anchor: "a transport anchor",
  route_feasibility: "route feasibility",
  terminal_get_home: "the route home",
  terminal_food: "a food ending",
  stale_review: "a fresh review",
  unreviewed_source: "reviewed sources",
};

function formatGateCode(code: NightArea["missingEvidence"][number]): string {
  return GATE_LABELS[code] ?? code.replaceAll("_", " ");
}

export function nightAreaCoverageSummary(
  area: NightArea,
  now = new Date(),
): NightAreaCoverageSummary {
  if (isNightAreaRouteReady(area, now)) {
    return {
      label: "Route-ready",
      detail: "You can plan a crawl here now.",
      tone: "ready",
    };
  }

  const missing = area.missingEvidence.slice(0, 2).map(formatGateCode);
  const remaining = area.missingEvidence.length - missing.length;
  const missingEvidenceDetail = missing.length > 0
    ? `missing ${missing.join(" and ")}${remaining > 0 ? ` + ${remaining} more` : ""}.`
    : "Area review is unavailable. Check each stop before you go.";

  switch (area.coverageStatus) {
    case "captured":
      return { label: "Not all checked", detail: `Some checks complete. ${missingEvidenceDetail[0]?.toUpperCase()}${missingEvidenceDetail.slice(1)}`, tone: "capture" };
    case "discovered":
      return { label: "Rough guess", detail: "We haven't checked this area yet. The route stays yours to change.", tone: "discovery" };
    case "reviewed":
      return { label: "Not all checked", detail: `Checked with gaps. ${missingEvidenceDetail[0]?.toUpperCase()}${missingEvidenceDetail.slice(1)}`, tone: "review" };
    case "paused":
      return { label: "Gone stale", detail: "Prices here have gone stale. You can still plan, but check each stop.", tone: "paused" };
    default:
      return { label: "Not all checked", detail: `Checks in progress. ${missingEvidenceDetail[0]?.toUpperCase()}${missingEvidenceDetail.slice(1)}`, tone: "review" };
  }
}
