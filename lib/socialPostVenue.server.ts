import "server-only";

import { lookupCanonicalVenue } from "@/lib/venueIndex";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import type { SocialPostDTO } from "@/lib/socialPosts";
import type { SlimVenue } from "@/lib/venuesSlim";

export type SocialVenueResolution =
  | { ok: true; venueId: string; venueName: string }
  | { ok: false; unavailable: boolean };

export async function resolveSocialVenueId(
  requestedVenueId: string,
): Promise<SocialVenueResolution> {
  const lookup = await lookupCanonicalVenue(requestedVenueId);
  if (lookup.status === "unavailable") return { ok: false, unavailable: true };
  if (lookup.status !== "found" || !isPubVenueKind(lookup.venue.kind)) {
    return { ok: false, unavailable: false };
  }
  return { ok: true, venueId: lookup.canonicalId, venueName: lookup.venue.name };
}

export async function projectSocialVenueName(
  post: SocialPostDTO,
  known?: { venueId: string; venueName: string } | null,
): Promise<SocialPostDTO> {
  if (!post.venueProjected || !post.venueId) return { ...post, venueName: null };
  if (known?.venueId === post.venueId) return { ...post, venueName: known.venueName };
  const [projected] = await projectSocialVenueNames([post]);
  return projected ?? post;
}

export async function projectSocialVenueNames(posts: SocialPostDTO[]): Promise<SocialPostDTO[]> {
  const ids = new Set(posts.flatMap((post) => post.venueProjected && post.venueId ? [post.venueId] : []));
  const venues = new Map(await Promise.all([...ids].map(async (id) => [id, await lookupCanonicalVenue(id)] as const)));
  const uniquePubs = new Map<string, SlimVenue>();
  for (const lookup of venues.values()) {
    if (lookup.status === "found" && isPubVenueKind(lookup.venue.kind) && lookup.slimVenue) {
      uniquePubs.set(lookup.canonicalId, lookup.slimVenue);
    }
  }
  const prices = uniquePubs.size > 0
    ? await (await import("@/lib/venuePintDisplay.server")).readVenuePintDisplays([...uniquePubs.values()])
    : null;
  return posts.map((post) => {
    const venue = post.venueProjected && post.venueId ? venues.get(post.venueId) : null;
    if (venue?.status !== "found" || !isPubVenueKind(venue.venue.kind)) return { ...post, venueName: null };
    const shown = prices?.get(venue.canonicalId);
    if (!shown) return { ...post, venueName: venue.venue.name };
    const { priceGbp, estimated, loggedAt } = shown;
    return { ...post, venueName: venue.venue.name, pintPrice: { priceGbp, estimated, ...(loggedAt ? { loggedAt } : {}) } };
  });
}
