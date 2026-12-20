import "server-only";

import { cache } from "react";

import { PLAN_STOP_MAX, type PlanState, type PlanStopDTO } from "@/lib/plan";
import { formatPlanStartLabel } from "@/lib/planPresentation";
import { formatGbp } from "@/lib/formatGbp";
import { lookupVenueDetail } from "@/lib/venueDetailIndex";
import { planStopDrinkPence, savedPlanDrink, type PlanStopListedPint } from "@/lib/planStopDrinkPrice";
import { listedStopPint } from "@/lib/planStopListedPint.server";
import { directVenueImageUrl } from "@/lib/venueImages";

export type InviteStop = {
  venueId: string;
  venueName: string;
  position: number;
  listedPint: PlanStopListedPint | null;
  coordinates: [number, number] | null;
  address: string | null;
  imageUrl?: string | null;
};

export function inviteCostPerHead(state: PlanState, stops: readonly InviteStop[]): string | null {
  const drink = savedPlanDrink(state);
  const stateStops = new Map(state.stops.map((stop) => [stop.venueId, stop]));
  const prices = stops.map((stop) => planStopDrinkPence({
    listedPint: stop.listedPint,
    selectedDrinkPriceEvidence: stateStops.get(stop.venueId)?.selectedDrinkPriceEvidence,
  }, drink));
  return prices.length > 0 && prices.every((price) => price !== null)
    ? `${formatGbp(prices.reduce<number>((total, price) => total + (price ?? 0), 0) / 100)} a head`
    : null;
}

export const loadInviteStops = cache(async (stops: PlanStopDTO[]): Promise<InviteStop[]> => {
  const ordered = [...stops].sort((a, b) => a.position - b.position).slice(0, PLAN_STOP_MAX);
  const details = await Promise.all(
    ordered.map(async (stop) => {
      const [detail, listedPint] = await Promise.all([lookupVenueDetail(stop.venueId), listedStopPint(stop.venueId)]);
      return { stop, detail, listedPint };
    }),
  );
  return details.map(({ stop, detail, listedPint }) => {
    const venue = detail.status === "found" ? detail.venue : null;
    return {
      venueId: stop.venueId,
      venueName: stop.venueName,
      position: stop.position,
      listedPint: listedPint ?? null,
      coordinates: venue ? ([venue.longitude, venue.latitude] as [number, number]) : null,
      address: venue?.address.trim() || null,
      imageUrl: venue ? directVenueImageUrl(venue.imageUrl) || null : null,
    };
  });
});

// Call only after the invite token resolves. Metadata and the share image use
// the meeting pub, with the image adding only the known per-head cost.
export async function buildPlanInviteLinkPreview(state: PlanState) {
  const stops = await loadInviteStops(state.stops);
  const metadataTitle = stops[0]?.venueName || "You’re invited";
  const start = formatPlanStartLabel(state.plan.startTime);
  const details = inviteCostPerHead(state, stops);
  return {
    metadataTitle,
    start,
    details,
    firstStopImageUrl: stops[0]?.imageUrl ?? null,
    description: [start, details].filter(Boolean).join(" · "),
  };
}
