import "server-only";

import { cache } from "react";

import { PLAN_STOP_MAX, type PlanState, type PlanStopDTO } from "@/lib/plan";
import { formatPlanStartLabel } from "@/lib/planPresentation";
import { planMeetingStop, planStopsAhead } from "@/lib/planStopsAhead";
import { inviteCostPerHead, type InviteStop } from "@/lib/planInviteDetails";
import { lookupVenueDetail } from "@/lib/venueDetailIndex";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { readNationalPlanPubs } from "@/lib/nationalPlanPubs.server";
import { planPintReader } from "@/lib/planStopListedPint.server";
import { selectedPlanBeer } from "@/lib/planDrinkServing";
import { directVenueImageUrl } from "@/lib/venueImages";

export const CANCELLED_INVITE_TITLE = "This plan was cancelled";

export const loadInviteStops = cache(async (stops: PlanStopDTO[], context?: PlanState["context"]): Promise<InviteStop[]> => {
  const ordered = [...stops].sort((a, b) => a.position - b.position).slice(0, PLAN_STOP_MAX);
  const { pubs } = await readNationalPlanPubs(ordered.map((stop) => stop.venueId));
  const readPint = planPintReader(context);
  const beer = selectedPlanBeer(context);
  return Promise.all(ordered.map(async (stop) => {
    const identity = { venueId: stop.venueId, venueName: stop.venueName, position: stop.position };
    if (isNationalBaseVenueId(stop.venueId)) {
      const pub = pubs.get(stop.venueId);
      const listedPint = beer ? await readPint(stop.venueId) ?? pub?.listedPint : pub?.listedPint;
      return { ...identity, listedPint: listedPint ?? null, imageUrl: null, address: pub?.address || null,
        coordinates: pub?.lng !== undefined && pub.lat !== undefined ? [pub.lng, pub.lat] as [number, number] : null };
    }
    const [detail, listedPint] = await Promise.all([lookupVenueDetail(stop.venueId), readPint(stop.venueId)]);
    const venue = detail.status === "found" ? detail.venue : null;
    return {
      ...identity,
      listedPint: listedPint ?? null,
      coordinates: venue ? ([venue.longitude, venue.latitude] as [number, number]) : null,
      address: venue?.address.trim() || null,
      imageUrl: venue ? directVenueImageUrl(venue.imageUrl) || null : null,
    };
  }));
});

// Call only after the invite token resolves. Metadata and the share image use
// the meeting pub, with the image adding only the known per-head cost.
export async function buildPlanInviteLinkPreview(state: PlanState) {
  const stops = await loadInviteStops(state.stops, state.context);
  const meeting = planMeetingStop(state, stops);
  const available = planStopsAhead(state, stops).filter((stop) => !stop.shut);
  const meet = meeting?.shut ? available[0] : meeting;
  const route = available.length ? `${available.length} ${available.length === 1 ? "stop" : "stops"}` : null;
  const metadataTitle = meet?.venueName || "You’re invited";
  const start = formatPlanStartLabel(state.plan.startTime);
  const details = inviteCostPerHead(state, stops);
  return {
    metadataTitle,
    start,
    details,
    firstStopImageUrl: meet?.imageUrl ?? null,
    description: [start, route, details].filter(Boolean).join(" · "),
  };
}
