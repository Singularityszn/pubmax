import "server-only";

import { profileStore } from "@/lib/profileStore";
import { isBuiltInListType } from "@/lib/savedListPolicy";
import type { SavedPubDTO } from "@/lib/savedPubs";
import { savedListsStore, savedPubsStore } from "@/lib/savedPubsStore";

/** Opening an email twice or retrying a lost response must never undo a bookmark. */
export async function ensureOwnedPubSave(
  { handle, callerUserId }: { handle: string; callerUserId: string | null },
  venueId: string,
  listType: string,
): Promise<SavedPubDTO[] | null> {
  const profile = await profileStore().getByHandle(handle).catch(() => null);
  if (!callerUserId || profile?.userId !== callerUserId) return null;
  if (!isBuiltInListType(listType)) {
    const lists = await savedListsStore(handle).createList(handle, listType);
    if (!lists?.includes(listType)) return null;
  }
  const store = savedPubsStore(handle);
  const { outcome } = await store.ensureSaved({ profileId: profile.id, handle, venueId, listType });
  if (outcome === "unavailable") return null;
  const read = await store.readSaved({ handle });
  return read.status === "ready" ? read.rows : null;
}
