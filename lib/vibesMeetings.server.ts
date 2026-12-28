import "server-only";
import { laterArrival, scheduleForStops, type EventSchedule } from "@/lib/planEventSchedule";
import { visitHours } from "@/lib/vibesMeetings";
import { getVenueDetail } from "@/lib/venueDetailIndex";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

export async function canVisitLaterPub(event: EventSchedule, start: string, stops: readonly { venueId: string }[]) {
  const schedule = scheduleForStops(event, start, stops);
  const arrival = schedule && laterArrival(schedule);
  if (!arrival) return true;
  const id = stops[stops.length - 1]!.venueId;
  const pub = await getVenueDetail(id);
  return !isVerifiedClosedVenue(id) && visitHours(arrival, pub?.openingHours) !== false;
}
