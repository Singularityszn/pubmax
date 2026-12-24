import "server-only";

import { createHash, randomUUID } from "node:crypto";

import type { PendingPlanRecap } from "@/lib/planRecap";
import { isUniqueViolation } from "@/lib/storeBackend";
import { requireSupabaseAdmin } from "@/lib/supabase";
import { cleanText } from "@/lib/textClean";

/** The same id that `create_plan_recap_atomic` gives this stop of this Memory. */
export function recapMomentId(memoryId: string, position: number): string {
  const hex = createHash("md5").update(`${memoryId}:plan-stop:${position}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Saves the night only when this account has no Memory of it, and answers the
 * Memory's id. The unique index on (owner_id, plan_completion_id) picks the one
 * winner, so a second tab or phone writes nothing. `create_plan_recap_atomic`
 * cannot do this: it updates the words of a Memory that is already there.
 *
 * The Memory and its pubs are two writes. When the second one fails, the Memory
 * stays without pubs, and the caller sees that because it reads them back.
 */
export async function insertFirstRecapMemory(
  ownerId: string,
  recap: PendingPlanRecap,
): Promise<{ memoryId: string; existing: boolean } | null> {
  const admin = requireSupabaseAdmin();
  // The same fence as the atomic save: a plan that a crew owns is not kept from here.
  const plan = await admin.from("plans").select("id").eq("id", recap.planId).is("social_owner_account_id", null).maybeSingle();
  if (plan.error || !plan.data) return null;

  const memoryId = randomUUID();
  const { error } = await admin.from("night_memories").insert({
    id: memoryId,
    owner_id: ownerId,
    title: cleanText(recap.title, 120),
    plan_completion_id: recap.completionId,
    visibility: "private",
  });
  if (isUniqueViolation(error)) {
    const held = await admin.from("night_memories").select("id")
      .eq("owner_id", ownerId).eq("plan_completion_id", recap.completionId).maybeSingle();
    return held.error || !held.data ? null : { memoryId: String(held.data.id), existing: true };
  }
  if (error) return null;
  // An explicit save can land between the two writes. Its words stay.
  await admin.from("night_moments").upsert(recap.stops.map((stop) => ({
    id: recapMomentId(memoryId, stop.position),
    memory_id: memoryId,
    owner_id: ownerId,
    kind: "venue",
    caption: cleanText(stop.caption, 500),
    venue_id: stop.venueId,
    occurred_at: recap.completedAt,
    visibility: "private",
  })), { onConflict: "id", ignoreDuplicates: true });
  return { memoryId, existing: false };
}
