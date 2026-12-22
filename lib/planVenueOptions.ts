import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { comparablePint, pintObservationTime } from "@/lib/comparablePint.mjs";
import { selectedComparableVenuePint } from "@/lib/comparableVenuePint";
import { normalizeRows } from "@/lib/normalizeSlimVenues";
import type { PlanStopListedPint } from "@/lib/planStopDrinkPrice";
import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { haversineKm } from "@/lib/haversine";
import type { EstimatedPriceInput } from "@/lib/priceTier";
import { isSampledPintEstimate } from "@/lib/sampledPintEstimate";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { isVenueKind, type VenueKind } from "@/lib/venues";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { normalizeSearchText } from "@/lib/textSlug";
import { toZoneId } from "@/lib/zones";

type PlanVenueListedPint = PlanStopListedPint;

export type PlanVenueOption = {
  id: string;
  name: string;
  address?: string;
  borough?: string;
  locality?: string;
  lat?: number;
  lng?: number;
  /** Nearest-station fare zone, for the stop card's zone estimate. */
  zone?: number;
  hasRecordedPrice?: boolean;
  /** The index's own estimate for a pub with no recorded price. */
  estimate?: EstimatedPriceInput;
  /** The index's one exact listed pint observation, when it carries one. */
  listedPint?: PlanVenueListedPint;
};

/**
 * The pint the map prints for this slim row: the map's own row check
 * (lib/normalizeSlimVenues.ts), then its comparable-pint rule
 * (lib/comparableVenuePint.ts). The publisher and read day come from the same
 * row. Only a matching observation adds a page link.
 */
export function listedPintFromRow(row: Record<string, unknown>): PlanVenueListedPint | undefined {
  const [venue] = normalizeRows([row]);
  const selected = venue ? selectedComparableVenuePint(venue, null, false) : null;
  const pounds = selected ? comparablePint(selected) : null;
  if (!venue || !selected || pounds === null) return undefined;
  const pence = Math.round(pounds * 100);
  const [fairPence, fairUrl, fairDate] = venue.fairPint ?? [];
  const fair = fairPence === pence;
  const day = selected.priceObservedAt;
  return {
    pence,
    sourceUrl: fair && typeof fairUrl === "string" && /^https?:\/\//i.test(fairUrl) ? fairUrl : null,
    sourceLabel: selected.priceSource?.trim() || null,
    observedAt: fair && typeof fairDate === "string" && Number.isFinite(Date.parse(fairDate)) ? fairDate
      : typeof day === "string" && pintObservationTime(day) !== null ? day : null,
  };
}

export function planVenueOptions(value: unknown): PlanVenueOption[] {
  const rows = rowsFromSlimPayload(value);
  if (!rows) return [];
  return rows.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const id = typeof row.id === "string" ? row.id.trim() : "";
    const name = typeof row.name === "string" ? row.name.trim() : "";
    const kind: VenueKind | undefined | null =
      row.kind === undefined ? undefined : isVenueKind(row.kind) ? row.kind : null;
    // A plan may be shared with people who have never met, so its pub picker
    // offers only pubs the public can walk into (lib/venueKindFilters.ts).
    if (!id || !name || kind === null || !isPublicRankablePub({ id, kind, name })) return [];
    const address =
      typeof row.address === "string" ? row.address.trim() : "";
    const borough =
      typeof row.borough === "string" ? row.borough.trim() : "";
    const locality =
      typeof row.locality === "string" ? row.locality.trim() : "";
    const coordinates = typeof row.lat === "number" && typeof row.lng === "number"
      && Number.isFinite(row.lat) && Number.isFinite(row.lng)
      && Math.abs(row.lat) <= 90 && Math.abs(row.lng) <= 180
        ? { lat: row.lat, lng: row.lng }
        : {};
    const zone = toZoneId(row.zone);
    const price = row.cheapestPrice;
    const hasRecordedPrice = typeof price === "number" && Number.isFinite(price) && price > 0
      ? true : typeof row.hasRecordedPrice === "boolean" ? row.hasRecordedPrice : undefined;
    const listedPint = listedPintFromRow(row);
    const estimate = isSampledPintEstimate(row.estimate) ? row.estimate : undefined;
    return [{
      id, name, ...(address ? { address } : {}), ...(borough ? { borough } : {}), ...coordinates,
      ...(locality ? { locality } : {}),
      ...(zone !== null ? { zone } : {}),
      ...(hasRecordedPrice !== undefined ? { hasRecordedPrice } : {}),
      ...(estimate ? { estimate } : {}),
      ...(listedPint ? { listedPint } : {}),
    }];
  });
}

/** The pubs a plan may still add. A closed stop already on a plan keeps its name and place. */
export function offeredPlanPubs(pubs: readonly PlanVenueOption[]): PlanVenueOption[] {
  return pubs.filter(({ id }) => !isVerifiedClosedVenue(id));
}

export function isSearchablePlanQuery(query: string): boolean {
  return normalizeSearchText(query).length >= 2;
}

export function searchPlanVenueOptions(
  pubs: readonly PlanVenueOption[],
  query: string,
  selected: ReadonlySet<string>,
  lastStop?: PlanVenueOption,
): PlanVenueOption[] {
  if (!isSearchablePlanQuery(query)) return [];
  const search = normalizeSearchText(query);
  const terms = search.split(/\s+/);
  const nameQuery = search.replace(/^the /, "");
  const selectedIds = new Set([...selected].map(canonicalBundledVenueId));
  return pubs.flatMap((pub) => {
    if (selectedIds.has(canonicalBundledVenueId(pub.id))) return [];
    const name = normalizeSearchText(pub.name).replace(/^the /, "");
    const rank = name === nameQuery ? 0 : name.startsWith(nameQuery) ? 1 : 2;
    if (rank === 2) {
      const text = normalizeSearchText([pub.name, pub.address, pub.locality, pub.borough].filter(Boolean).join(" "));
      if (!terms.every((term) => text.includes(term))) return [];
    }
    const distance = lastStop?.lat !== undefined && lastStop.lng !== undefined
      && pub.lat !== undefined && pub.lng !== undefined
      ? haversineKm([lastStop.lng, lastStop.lat], [pub.lng, pub.lat])
      : Number.MAX_VALUE;
    return [{ pub, rank, distance }];
  }).sort((left, right) =>
    left.rank - right.rank || left.distance - right.distance || left.pub.name.localeCompare(right.pub.name))
    .slice(0, 5)
    .map(({ pub }) => pub);
}
