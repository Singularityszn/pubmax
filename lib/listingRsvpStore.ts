import "server-only";

import { dropWithdrawnAuthors } from "@/lib/accountPublicAccess.server";
import { listingOccurrence } from "@/lib/listingRsvpSchema";
import { listingOccurrenceKey, type ListingOccurrence, type ListingRsvpStatus, type ListingRsvpSummary } from "@/lib/listingRsvp";
import { presenceHandlesForViewer } from "@/lib/presenceAudience.server";
import { profileStore } from "@/lib/profileStore";
import { selectStore } from "@/lib/storeBackend";
import { requireSupabaseAdmin } from "@/lib/supabase";
import { loadBaselineWhatsOn } from "@/lib/whatsOnStore";
import { loadServedWhatsOnListings } from "@/lib/whatsOnListings.server";

type Answer = { user_id: string; occurrence_key: string; status: string };
type Backend = {
  read(keys: string[], users: string[]): Promise<Answer[]>;
  counts(keys: string[]): Promise<Map<string, number>>;
  set(userId: string, key: string, status: ListingRsvpStatus): Promise<void>;
};
const answers = new Map<string, Answer>();
const memory: Backend = {
  async read(keys, users) {
    return [...answers.values()].filter((row) => keys.includes(row.occurrence_key) && users.includes(row.user_id));
  },
  async counts(keys) {
    const counts = new Map<string, number>();
    for (const row of answers.values()) if (keys.includes(row.occurrence_key) && row.status === "going") {
      counts.set(row.occurrence_key, (counts.get(row.occurrence_key) ?? 0) + 1);
    }
    return counts;
  },
  async set(userId, key, status) {
    answers.set(JSON.stringify([userId, key]), { user_id: userId, occurrence_key: key, status });
  },
};
const durable: Backend = {
  async read(keys, users) {
    const { data, error } = await requireSupabaseAdmin().rpc("read_listing_rsvps", { p_keys: keys, p_users: users });
    if (error) throw error;
    return data ?? [];
  },
  async counts(keys) {
    const { data, error } = await requireSupabaseAdmin().rpc("listing_going_counts", { p_keys: keys });
    if (error) throw error;
    return new Map((data ?? []).map((row) => [row.occurrence_key, Number(row.going_count)]));
  },
  async set(userId, key, status) {
    const { error } = await requireSupabaseAdmin().from("listing_rsvps").upsert({
      user_id: userId, occurrence_key: key, status,
    }, { onConflict: "user_id,occurrence_key" });
    if (error) throw error;
  },
};

export async function readListingRsvps(userId: string, occurrences: ListingOccurrence[]): Promise<ListingRsvpSummary[]> {
  const backend = selectStore(memory, durable);
  const profile = await profileStore().getByUserId(userId);
  const handles = profile ? await presenceHandlesForViewer({ profileId: profile.id, handle: profile.handle }) : [];
  const visible = await dropWithdrawnAuthors(handles.filter((handle) => handle !== profile?.handle), (handle) => handle);
  const profilesByHandle = await profileStore().getByHandles(visible);
  const profiles = visible.map((handle) => profilesByHandle.get(handle));
  const mates = new Map(profiles.flatMap((mate) => mate?.userId && mate.userId !== userId ? [[mate.userId, mate.handle] as const] : []));
  const keys = occurrences.map(listingOccurrenceKey);
  const [rows, counts] = await Promise.all([backend.read(keys, [userId, ...mates.keys()]), backend.counts(keys)]);
  return occurrences.map((occurrence, index) => {
    const matching = rows.filter((row) => row.occurrence_key === keys[index]);
    return {
      occurrence,
      status: (matching.find((row) => row.user_id === userId)?.status as ListingRsvpStatus | undefined) ?? null,
      goingCount: counts.get(listingOccurrenceKey(occurrence)) ?? 0,
      matesGoing: matching.filter((row) => row.status === "going" && mates.has(row.user_id)).map((row) => mates.get(row.user_id)!),
    };
  });
}

export async function canAnswerListing(occurrence: ListingOccurrence): Promise<boolean> {
  const key = listingOccurrenceKey(occurrence);
  const rows = await loadServedWhatsOnListings({
    bundled: loadBaselineWhatsOn(), now: Date.now(), listingId: occurrence.listingId, city: "all",
  });
  return rows.some((row) => {
    const identity = listingOccurrence(row);
    return identity !== null && listingOccurrenceKey(identity) === key;
  });
}

export async function setListingRsvp(userId: string, occurrence: ListingOccurrence, status: ListingRsvpStatus): Promise<ListingRsvpSummary | null> {
  if (!await canAnswerListing(occurrence)) return null;
  await selectStore(memory, durable).set(userId, listingOccurrenceKey(occurrence), status);
  return (await readListingRsvps(userId, [occurrence]))[0] ?? null;
}
