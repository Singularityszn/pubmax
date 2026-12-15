import { openCrawlJoinWindow, openCrawlPlacesLeft } from "@/lib/openCrawl";
import type { SocialCrewPageDTO, SocialCrewPublicPreviewDTO } from "@/lib/socialCrew";

export function canOfferGameSeat(crew: SocialCrewPageDTO): boolean {
  const { admission, occupiedPlaces, openCrawl, plan, viewer } = crew;
  if (viewer.role !== "owner" || viewer.memberId !== crew.owner.memberId) return false;
  if (crew.visibility !== "open" || crew.phase !== "planning" || !admission?.acceptsRequests) return false;
  if (!openCrawl || openCrawl.capacity !== admission.capacity || occupiedPlaces === undefined) return false;
  if (plan.stops.length !== 1 || plan.stops[0]?.venueId !== openCrawl.meetingVenueId) return false;
  return openCrawlPlacesLeft({ capacity: admission.capacity, memberCount: occupiedPlaces }) === 1;
}

export function seatStillOpen(
  crew: SocialCrewPageDTO,
  preview: SocialCrewPublicPreviewDTO | null,
  now: number,
): boolean {
  if (!canOfferGameSeat(crew) || !preview?.acceptsRequests || preview.placesLeft !== 1) return false;
  if (preview.crewId !== crew.crewId || preview.hostHandle !== crew.owner.handle) return false;
  if (preview.meetingPoint.kind !== "venue" || preview.meetingPoint.name !== crew.openCrawl?.meetingVenueName) return false;
  const start = Date.parse(crew.startsAt);
  return start === Date.parse(preview.startsAt) && start > now && start < Date.parse(openCrawlJoinWindow(now).until);
}
