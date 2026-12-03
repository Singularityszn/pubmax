import "server-only";

import { cache } from "react";

import { formatPence } from "@/lib/formatGbp";
import { PLAN_STOP_MAX, type PlanState, type PlanStopDTO } from "@/lib/plan";
import { formatPlanStartLabel } from "@/lib/planPresentation";
import { rsvpStore } from "@/lib/planInviteRsvpStore";
import { planInviteSpendBandFromListedPrices } from "@/lib/shareArtifacts";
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

export const readInviteRsvpSummary = cache(async (planId: string) => (
  rsvpStore().summarize(planId).catch(() => null)
));

function invitePriceLabel(stops: readonly InviteStop[]): string | null {
  const prices = stops.flatMap((stop) => stop.listedPint ? [stop.listedPint.priceGbp] : []);
  if (prices.length !== stops.length) return null;
  const band = planInviteSpendBandFromListedPrices(prices);
  if (!band) return null;
  const cheapestPence = Math.round(band.minGbp * 100);
  const totalPence = prices.reduce((sum, price) => sum + Math.round(price * 100), 0);
  if (prices.length === 1) return `${formatPence(cheapestPence)} per person (1 pint)`;
  return `${formatPence(cheapestPence)}–${formatPence(totalPence)} per person (1–${prices.length} pints)`;
}

// Only call after the current classic invite token resolves. The bare Plan
// remains redacted. The link preview names only the meeting pub and aggregates.
export async function buildPlanInviteLinkPreview(state: PlanState) {
  const [stops, rsvp] = await Promise.all([
    loadInviteStops(state.stops),
    readInviteRsvpSummary(state.plan.id),
  ]);
  const title = stops[0]?.venueName || "You’re invited";
  const start = formatPlanStartLabel(state.plan.startTime);
  const price = invitePriceLabel(stops);
  const going = rsvp ? `${rsvp.counts.going} Going` : null;
  const details = [price, going].filter(Boolean).join(" · ");
  return { title, start, details, description: [start, details].filter(Boolean).join(" · ") };
}
