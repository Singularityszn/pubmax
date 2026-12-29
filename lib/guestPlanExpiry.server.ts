import "server-only";

import { guestPlanExpiresAt } from "@/lib/guestPlanNight";
import type { PlanState } from "@/lib/plan";
import { type MemoryPlan, memoryPlans, planMemory } from "@/lib/planMemory.server";
import { isSupabaseConfigured, requireSupabaseAdmin } from "@/lib/supabase";

// A Plan that no account took stops answering after its life. Each door to a
// Plan asks here: the read of its state, the lookup of a seat and the lookup of
// its invite link. A seat or a link to an expired Plan names no Plan.

/** The columns of a stored Plan row that this rule reads. */
export const PLAN_LIFE_COLUMNS = "id,created_at,start_time,owner_user_id";
type PlanLifeRow = { id: unknown; created_at: unknown; start_time: unknown; owner_user_id: unknown };
type InviteTokenPlan = { ok: true; planId: string | null; expired?: true };

function pastLife(plan: { createdAt: string; startTime: string }, now: number): boolean {
  const expiresAt = guestPlanExpiresAt(plan);
  return expiresAt !== null && now > expiresAt;
}

/** Whether a stored Plan row is past its life with no account behind it. */
export function planRowExpired(row: PlanLifeRow | null, now = Date.now()): boolean {
  return Boolean(row) && !row?.owner_user_id && pastLife({ createdAt: String(row?.created_at), startTime: String(row?.start_time) }, now);
}

export function memoryPlanExpired(plan: MemoryPlan | undefined, now = Date.now()): boolean {
  return Boolean(plan) && !plan?.ownerUserId && pastLife(plan!.plan, now);
}

/** What an invite link answers for the Plan row it found. An expired Plan says so, and its link stays honest. */
export function inviteTokenPlan(row: PlanLifeRow | null): InviteTokenPlan {
  if (!row) return { ok: true, planId: null };
  return planRowExpired(row) ? { ok: true, planId: null, expired: true } : { ok: true, planId: String(row.id) };
}

export function memoryInviteTokenPlan(token: string): InviteTokenPlan {
  const planId = planMemory.inviteTokens.get(token) ?? null;
  return planId && memoryPlanExpired(memoryPlans.get(planId)) ? { ok: true, planId: null, expired: true } : { ok: true, planId };
}

/** Whether no account owns the Plan. Throws when the owner cannot be read, so the read is unavailable, never a guess. */
export async function hasNoOwner(planId: string): Promise<boolean> {
  if (!isSupabaseConfigured()) return !memoryPlans.get(planId)?.ownerUserId;
  const { data, error } = await requireSupabaseAdmin().from("plans").select("owner_user_id").eq("id", planId).maybeSingle();
  if (error) throw new Error(error.message);
  return !data?.owner_user_id;
}

/** The state read of a Plan. A caller that read the Plan row passes its owner. Otherwise the owner is read once the Plan's time has passed. */
export async function unexpiredPlanRead(
  state: PlanState,
  ownerUserId?: unknown,
  now = Date.now(),
): Promise<{ status: "found"; state: PlanState } | { status: "expired" }> {
  if (!pastLife(state.plan, now)) return { status: "found", state };
  return (ownerUserId === undefined ? await hasNoOwner(state.plan.id) : !ownerUserId) ? { status: "expired" } : { status: "found", state };
}
