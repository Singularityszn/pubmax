import "server-only";

import { isLimited } from "@/lib/pintDrops";

export async function communityWriteIsLimited(
  actor: string,
  venueId: string,
): Promise<boolean> {
  const actorLimitKey = `price-submit-actor:${actor}`;
  if (await isLimited(actorLimitKey, actorLimitKey, 30, 3_600_000)) return true;
  const venueLimitKey = `price-submit:${actor}:${venueId}`;
  return isLimited(venueLimitKey, venueLimitKey);
}
