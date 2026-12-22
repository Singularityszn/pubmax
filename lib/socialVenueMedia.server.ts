import "server-only";

import { type SocialPostActor, socialPostStore } from "@/lib/socialPostStore";
import { chronological } from "@/lib/socialPostWindow";
import type { SocialPostDTO } from "@/lib/socialPosts";
import { requireVenueAliasResolver } from "@/lib/venueAliases";

/** The newest photos and videos of a pub that this reader may see, whichever id of the pub each post names. */
export async function socialVenueMedia(actor: SocialPostActor, venueId: string, limit: number): Promise<SocialPostDTO[]> {
  const ids = (await requireVenueAliasResolver({ joined: false })).storedIds(venueId);
  const posts = await Promise.all(ids.map((id) => socialPostStore().venueMedia(actor, id, limit)));
  return chronological(posts.flat()).slice(0, limit);
}
