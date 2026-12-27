import "server-only";

import { guestPlanExpiresAt } from "@/lib/guestPlan";
import type { PlanState } from "@/lib/plan";
import { memoryPlans } from "@/lib/planMemory.server";
import { isSupabaseConfigured, requireSupabaseAdmin } from "@/lib/supabase";

/** Whether no account owns the Plan. Throws when the owner cannot be read, so the read is unavailable, never a guess. */
async function hasNoOwner(planId: string): Promise<boolean> {
  if (!isSupabaseConfigured()) return !memoryPlans.get(planId)?.ownerUserId;
  const { data, error } = await requireSupabaseAdmin().from("plans").select("owner_user_id").eq("id", planId).maybeSingle();
  if (error) throw new Error(error.message);
  return !data?.owner_user_id;
}

/** A Plan that no account took stops answering after its life. The owner is read only once that time has passed. */
export async function unexpiredPlanRead(
  state: PlanState,
  now = Date.now(),
): Promise<{ status: "found"; state: PlanState } | { status: "expired" }> {
  const expiresAt = guestPlanExpiresAt(state.plan);
  return expiresAt !== null && now > expiresAt && await hasNoOwner(state.plan.id) ? { status: "expired" } : { status: "found", state };
}
