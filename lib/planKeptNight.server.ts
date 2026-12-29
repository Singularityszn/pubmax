import "server-only";

// What one account holds of one finished Plan. The completion is the link, so
// a newer night can never answer for this one.

import type { NightMemory } from "@/lib/nightMemory";
import { recapMomentId } from "@/lib/nightMemoryFirstKeep.server";
import { listNightMoments, listNightStoryInbox, memoriesOfCompletion } from "@/lib/nightMemoryStore";
import { pendingPlanRecapStore } from "@/lib/pendingPlanRecapStore";
import { wordsOf, type NightWords } from "@/lib/recapNightWords";
import { isSupabaseConfigured, requireSupabaseAdmin } from "@/lib/supabase";

export type KeptNight = {
  /** This account's own private Memory of the night. */
  memoryId: string | null;
  /** The photo album of the night: this account's own, or a mate's that it joined. */
  storyId: string | null;
  /** Only when this account has a choice of albums for this completion. */
  albums?: { id: string; title: string; host: boolean }[];
  /** The words in that Memory. Null when there is no Memory, or when it has no pubs yet. */
  words: NightWords | null;
  /** Words this account typed for the night and has not put in the Memory. */
  draft: NightWords | null;
};

/** The words this Memory holds for its route, and null words when it has no pubs yet. Null when the read failed. */
async function readRecapWords(memory: NightMemory, stops: number): Promise<{ words: NightWords | null } | null> {
  const ids = Array.from({ length: stops }, (_, position) => recapMomentId(memory.id, position));
  const { data, error } = isSupabaseConfigured()
    ? await requireSupabaseAdmin().from("night_moments").select("id, caption").eq("memory_id", memory.id).in("id", ids)
    : { data: (await listNightMoments(memory.ownerId, memory.id)).filter((moment) => ids.includes(moment.id)), error: null };
  if (error) return null;
  if (!data.length) return { words: null };
  const captions = new Map(data.map((row) => [String(row.id), String(row.caption ?? "")]));
  // A pub that the owner took out of the Memory reads as no words.
  return { words: { title: memory.title, captions: ids.map((id) => captions.get(id) ?? "") } };
}

/** Null when a read failed. It is never read as "not kept", because the page would then hide the kept words. */
export async function readKeptNight(accountId: string, completionId: string, stops: number): Promise<KeptNight | null> {
  const [kept, draft] = await Promise.all([
    memoriesOfCompletion(completionId),
    pendingPlanRecapStore().getByCompletion(accountId, completionId).catch(() => "unread" as const),
  ]);
  if (!kept || draft === "unread") return null;
  const mine = kept.find((memory) => memory.ownerId === accountId);
  const [inbox, held] = await Promise.all([
    listNightStoryInbox(accountId, kept.map((memory) => memory.id)),
    mine ? readRecapWords(mine, stops) : { words: null },
  ]);
  if (!inbox.ok || !held) return null;
  const joined = inbox.value.filter((story) => story.membership.status === "accepted");
  const story = joined.find((item) => item.membership.role === "host") ?? joined[0];
  return {
    memoryId: mine?.id ?? null,
    storyId: story?.id ?? null,
    albums: joined.length > 1 ? joined.map(({ id, title, membership }) => ({ id, title, host: membership.role === "host" })) : undefined,
    words: held.words,
    draft: draft && wordsOf(draft),
  };
}
