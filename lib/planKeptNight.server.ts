import "server-only";

// What one account holds of one finished Plan. The completion is the link, so
// a newer night can never answer for this one.

import { listNightStoryInbox, memoriesOfCompletion } from "@/lib/nightMemoryStore";

export type KeptNight = {
  /** This account's own private Memory of the night. */
  memoryId: string | null;
  /** The photo album of the night: this account's own, or a mate's that it joined. */
  storyId: string | null;
};

/** Null when a read failed. It is never read as "not kept", because a save would then write over the kept words. */
export async function readKeptNight(accountId: string, completionId: string): Promise<KeptNight | null> {
  const kept = await memoriesOfCompletion(completionId);
  if (!kept) return null;
  const inbox = await listNightStoryInbox(accountId, kept.map((memory) => memory.id));
  if (!inbox.ok) return null;
  const joined = inbox.value.filter((story) => story.membership.status === "accepted");
  const story = joined.find((item) => item.membership.role === "host") ?? joined[0];
  return {
    memoryId: kept.find((memory) => memory.ownerId === accountId)?.id ?? null,
    storyId: story?.id ?? null,
  };
}
