import "server-only";

import type { PostgrestResponse } from "@supabase/supabase-js";

import { PINT_DROPS_TABLE } from "@/lib/pintDropTable";
import { findPintDropsByIds } from "@/lib/pintDrops";
import { readSocialBlockSnapshot } from "@/lib/socialRelationships.server";
import { requireSupabaseAdmin } from "@/lib/supabase";

type Subject = { dropId: string | null; diaryEntryId: string | null };

export async function readInboxBlocks(viewerId: string, taggerIds: readonly string[]) {
  const blocked = await readSocialBlockSnapshot([viewerId], taggerIds);
  if (!blocked) throw new Error("The tag inbox could not check blocks.");
  return blocked;
}

function complete<T extends { id: string; venue_id: string }>(
  { data, error, status, count }: PostgrestResponse<T>,
  ids: readonly string[],
): T[] {
  if (error || status !== 200 || !Array.isArray(data) || count !== data.length) {
    throw new Error("The tag inbox could not read all its venues.");
  }
  const remaining = new Set(ids);
  for (const row of data) {
    if (!remaining.delete(row.id) || typeof row.venue_id !== "string") {
      throw new Error("The tag inbox returned an invalid venue.");
    }
  }
  return data;
}

async function dropVenues(ids: string[]) {
  const venues = new Map<string, { venueId: string }>();
  if (!ids.length) return venues;
  const result = await requireSupabaseAdmin().from(PINT_DROPS_TABLE)
    .select("id,venue_id", { count: "exact" }).in("id", ids);
  for (const row of complete(result, ids)) venues.set(row.id, { venueId: row.venue_id });
  // Like the single-drop reader, try memory only for a confirmed miss.
  for (const [id, drop] of findPintDropsByIds(ids.filter((id) => !venues.has(id)))) {
    venues.set(id, { venueId: drop.venueId });
  }
  return venues;
}

async function diaryVenues(ids: string[]) {
  const venues = new Map<string, { venueId: string; venueName: string }>();
  if (!ids.length) return venues;
  const result = await requireSupabaseAdmin().from("diary_entries")
    .select("id,venue_id,venue_name", { count: "exact" }).in("id", ids);
  for (const row of complete(result, ids)) {
    if (typeof row.venue_name !== "string") throw new Error("The tag inbox returned an invalid venue name.");
    if (row.venue_id) venues.set(row.id, { venueId: row.venue_id, venueName: row.venue_name });
  }
  return venues;
}

/** Only the visible part of one inbox page, at most 50 subjects. */
export async function readInboxSubjects(rows: readonly Subject[]) {
  const [drops, entries] = await Promise.all([
    dropVenues(rows.flatMap((row) => row.dropId ? [row.dropId] : [])),
    diaryVenues(rows.flatMap((row) => row.diaryEntryId ? [row.diaryEntryId] : [])),
  ]);
  return {
    drop: (id: string) => drops.get(id),
    diaryEntry: (id: string) => entries.get(id),
  };
}
