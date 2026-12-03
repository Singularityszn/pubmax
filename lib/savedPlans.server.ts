import "server-only";

import { SAVED_PLAN_PAGE_SIZE, type SavedPlanPage } from "@/lib/authorCrawlList";
import { PLANNED_NIGHT_STATUSES } from "@/lib/plan";
import { memoryPlans } from "@/lib/planMemory.server";
import { isPlanTerminal } from "@/lib/planTerminal";
import { selectStore } from "@/lib/storeBackend";
import { requireSupabaseAdmin } from "@/lib/supabase";

async function listOwnMemoryPlans(ownerId: string, offset: number): Promise<SavedPlanPage> {
  const plans = [...memoryPlans.values()]
    .filter(({ ownerUserId, plan }) => ownerUserId === ownerId && !isPlanTerminal(plan.status))
    .map(({ plan }) => plan)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  return {
    plans: plans.slice(offset, offset + SAVED_PLAN_PAGE_SIZE).map(({ id, title, startTime }) => ({ id, title, startTime })),
    total: plans.length,
  };
}

async function listOwnSupabasePlans(ownerId: string, offset: number): Promise<SavedPlanPage | null> {
  const { data, count, error } = await requireSupabaseAdmin()
    .from("plans")
    .select("id,title,start_time", { count: "exact" })
    .eq("owner_user_id", ownerId)
    .is("social_owner_account_id", null)
    .in("status", PLANNED_NIGHT_STATUSES.filter((status) => !isPlanTerminal(status)))
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + SAVED_PLAN_PAGE_SIZE - 1);
  if (error || !data || count === null) return null;
  return {
    plans: data.map(({ id, title, start_time }) => ({ id, title, startTime: start_time })),
    total: count,
  };
}

export async function listOwnSavedPlans(ownerId: string, offset: number): Promise<SavedPlanPage | null> {
  try {
    return await selectStore(listOwnMemoryPlans, listOwnSupabasePlans)(ownerId, offset);
  } catch {
    return null;
  }
}
