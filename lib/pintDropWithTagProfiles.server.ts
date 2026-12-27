import "server-only";

import { isProfileWithdrawnFromPublic } from "@/lib/accountPublicAccess.server";
import { normalizeHandle } from "@/lib/handleNormalize";
import { profilesByIds } from "@/lib/profilesByIds.server";
import { isProfileTombstoned, profileStore } from "@/lib/profileStore";

/** The current handle of each live, claimed profile among these ids. */
export async function currentHandles(profileIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const out = new Map<string, string>();
  for (const profile of await profilesByIds(profileIds)) {
    if (!profile.userId || isProfileTombstoned(profile)) continue;
    const handle = normalizeHandle(profile.handle);
    if (handle) out.set(profile.id, handle);
  }
  return out;
}

export async function claimedProfile(handle: string): Promise<{ id: string; handle: string } | null> {
  const profile = await profileStore().getByHandle(handle);
  if (!profile || !profile.userId || isProfileTombstoned(profile)) return null;
  if (normalizeHandle(profile.handle) !== handle) return null;
  if (await isProfileWithdrawnFromPublic(profile)) return null;
  return { id: profile.id, handle: profile.handle };
}
