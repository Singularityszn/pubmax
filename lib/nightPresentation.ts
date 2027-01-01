import { isNightAreaRouteReady, type NightArea } from "@/lib/nightAreas";

export function nightAreaCoverageDetail(area: NightArea, now: Date): string {
  if (isNightAreaRouteReady(area, now)) {
    return "You can plan a night here now.";
  }
  return "Check opening times and travel before you go.";
}

export function getHomeEndingDescription(
  stationName: string | null,
  leaveByIso: string | null,
): string {
  return leaveByIso
    ? `Live time to leave for ${stationName ?? "the nearest station"}.`
    : `Check ${stationName ?? "the nearest station"} before you go.`;
}

export function keepGoingDistanceDescription(distanceKm: number): string {
  return `${distanceKm.toFixed(1)} km straight-line`;
}

export function nextStopWalkDescription(minutes: number): string {
  return `about ${minutes} min on foot, straight-line estimate`;
}

type NightAreaCoverageTone = "ready" | "review" | "capture" | "discovery" | "paused";

export type NightAreaCoverageSummary = {
  label: string;
  detail: string;
  tone: NightAreaCoverageTone;
};

const GATE_LABELS: Partial<Record<NightArea["missingEvidence"][number], string>> = {
  venue_density: "enough pubs",
  identity_conflict: "pub details",
  opening_hours: "opening hours",
  price_coverage: "prices",
  amenity_coverage: "pub features",
  transport_anchor: "a station",
  route_feasibility: "a walking route",
  terminal_get_home: "the route home",
  terminal_food: "late food",
  stale_review: "a recent check",
  unreviewed_source: "checked details",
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
      label: "Ready to plan",
      detail: "You can plan a night here now.",
      tone: "ready",
    };
  }

  const missing = area.missingEvidence.slice(0, 2).map(formatGateCode);
  const remaining = area.missingEvidence.length - missing.length;
  const missingEvidenceDetail = missing.length > 0
    ? `missing ${missing.join(" and ")}${remaining > 0 ? ` + ${remaining} more` : ""}.`
    : "Check each stop before you go.";

  switch (area.coverageStatus) {
    case "captured":
      return { label: "Not all checked", detail: `${missingEvidenceDetail[0]?.toUpperCase()}${missingEvidenceDetail.slice(1)}`, tone: "capture" };
    case "discovered":
      return { label: "Not checked yet", detail: "We haven't checked this area yet.", tone: "discovery" };
    case "reviewed":
      return { label: "Not all checked", detail: `${missingEvidenceDetail[0]?.toUpperCase()}${missingEvidenceDetail.slice(1)}`, tone: "review" };
    case "paused":
      return { label: "Not all checked", detail: "Check each stop before you go.", tone: "paused" };
    default:
      return { label: "Not all checked", detail: `${missingEvidenceDetail[0]?.toUpperCase()}${missingEvidenceDetail.slice(1)}`, tone: "review" };
  }
}
