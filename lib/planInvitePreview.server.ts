import "server-only";

import { cache } from "react";

import { PLAN_STOP_MAX, type PlanState, type PlanStopDTO } from "@/lib/plan";
import { formatPlanStartLabel } from "@/lib/planPresentation";
import {
  formatPlanInviteSpendBand,
  planInviteSpendBandFromListedPrices,
  type PlanInviteSpendBand,
} from "@/lib/shareArtifacts";
import { lookupVenueDetail } from "@/lib/venueDetailIndex";
import { venueListedPint, type VenueListedPint } from "@/lib/venueListedPint";

type InviteStop = {
  venueId: string;
  venueName: string;
  position: number;
  listedPint: VenueListedPint | null;
  coordinates: [number, number] | null;
  address: string | null;
};

export const loadInviteStops = cache(async (stops: PlanStopDTO[]): Promise<InviteStop[]> => {
  const ordered = [...stops].sort((a, b) => a.position - b.position).slice(0, PLAN_STOP_MAX);
  const details = await Promise.all(
    ordered.map(async (stop) => ({ stop, detail: await lookupVenueDetail(stop.venueId) })),
  );
  return details.map(({ stop, detail }) => {
    const venue = detail.status === "found" ? detail.venue : null;
    return {
      venueId: stop.venueId,
      venueName: stop.venueName,
      position: stop.position,
      listedPint: venue ? venueListedPint(venue) : null,
      coordinates: venue ? ([venue.longitude, venue.latitude] as [number, number]) : null,
      address: venue?.address.trim() || null,
    };
  });
});

export function inviteSpendBand(stops: readonly InviteStop[]): PlanInviteSpendBand | null {
  return planInviteSpendBandFromListedPrices(stops.map((stop) => stop.listedPint?.priceGbp));
}

// Only call after the current classic invite token resolves. The bare Plan
// remains redacted. The link preview names only the meeting pub and the price band.
export async function buildPlanInviteLinkPreview(state: PlanState) {
  const stops = await loadInviteStops(state.stops);
  const title = stops[0]?.venueName || "You’re invited";
  const start = formatPlanStartLabel(state.plan.startTime);
  const band = inviteSpendBand(stops);
  const details = band ? formatPlanInviteSpendBand(band) : null;
  return { title, start, details, description: [start, details].filter(Boolean).join(" · ") };
}
