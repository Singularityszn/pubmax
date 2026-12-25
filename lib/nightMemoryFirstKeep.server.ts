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
 * The first save writes the Memory, then its pubs. A save that lands between the two waits for the pubs,
 * so it never compares its words with a half-written night. An older Memory with no pubs is not waited for.
 */
async function firstSaveWritten(memoryId: string, createdAt: string, recap: PendingPlanRecap): Promise<void> {
  const ids = recap.stops.map((stop) => recapMomentId(memoryId, stop.position));
  for (let tries = 0; tries < 20 && Date.now() - Date.parse(createdAt) < 5_000; tries += 1) {
    const { data, error } = await requireSupabaseAdmin().from("night_moments").select("id").eq("memory_id", memoryId).in("id", ids);
    if (error || data.length) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** Only the first save can name the Memory. A repair can add a missing set of pubs to that exact Memory. */
export async function insertFirstRecapMemory(
  ownerId: string,
  recap: PendingPlanRecap,
  repairMemoryId?: string,
): Promise<{ memoryId: string; existing: boolean } | "changed" | null> {
  const admin = requireSupabaseAdmin();
  const plan = await admin.from("plans").select("id").eq("id", recap.planId).is("social_owner_account_id", null).maybeSingle();
  if (plan.error || !plan.data) return null;

  const memoryId = repairMemoryId ?? randomUUID();
  if (repairMemoryId === undefined) {
    const { error } = await admin.from("night_memories").insert({
      id: memoryId,
      owner_id: ownerId,
      title: cleanText(recap.title, 120),
      plan_completion_id: recap.completionId,
      visibility: "private",
    });
    if (error && !isUniqueViolation(error)) return null;
    if (!error) return insertPubs();
  }
  const held = await admin.from("night_memories").select("id, created_at")
    .eq("owner_id", ownerId).eq("plan_completion_id", recap.completionId).maybeSingle();
  if (held.error) return null;
  if (!held.data || (repairMemoryId !== undefined && held.data.id !== repairMemoryId)) return "changed";
  if (repairMemoryId === undefined) {
    await firstSaveWritten(held.data.id, held.data.created_at, recap);
    return { memoryId: held.data.id, existing: true };
  }
  return insertPubs();

  // One plain insert. A single existing pub prevents the entire batch, even if two tabs race.
  // The caller reads the pubs back so an interrupted save can offer a repair.
  async function insertPubs() {
    await admin.from("night_moments").insert(recap.stops.map((stop) => ({
      id: recapMomentId(memoryId, stop.position),
      memory_id: memoryId,
      owner_id: ownerId,
      kind: "venue",
      caption: cleanText(stop.caption, 500),
      venue_id: stop.venueId,
      occurred_at: recap.completedAt,
      visibility: "private",
    })));
    return { memoryId, existing: repairMemoryId !== undefined };
  }
}
