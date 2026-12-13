import type { venueFromDetailPayload } from "@/lib/venues";

export type HoveredVenue = { id: string; name: string; x: number; y: number };
/**
 * What `GET /api/venue/[id]` publishes: the amenity STATUS and no amenity
 * booleans, so a payload is read through `venueFromDetailPayload` rather than
 * used as a `Venue` directly.
 */
export type VenueDetailResponse = { venue?: VenueDetailPayload | null };
type VenueDetailPayload = Parameters<typeof venueFromDetailPayload>[0];
export type FailedHoverImage = { venueId: string; url: string };
