import "server-only";

import { SAVED_PLAN_PAGE_SIZE, type SavedPlanPage } from "@/lib/authorCrawlList";
import { PLANNED_NIGHT_STATUSES } from "@/lib/plan";
import { memoryPlans, type MemoryPlan } from "@/lib/planMemory.server";
import { isPlanTerminal } from "@/lib/planTerminal";
import { selectStore } from "@/lib/storeBackend";
import { requireSupabaseAdmin } from "@/lib/supabase";

const OPEN_PLAN_STATUSES = PLANNED_NIGHT_STATUSES.filter((status) => !isPlanTerminal(status));
const CREW_SEAT = "plan_crew_members!plan_crew_members_plan_id_fkey!inner(id)";

type PlanListRow = { id: string; title: string; start_time: string; created_at: string };

function accountHoldsPlan(stored: MemoryPlan, accountId: string): boolean {
  if (isPlanTerminal(stored.plan.status)) return false;
  if (stored.ownerUserId === accountId) return true;
  return stored.crew.some((member) => member.userId === accountId);
}

async function listOwnMemoryPlans(accountId: string, offset: number): Promise<SavedPlanPage> {
  const plans = [...memoryPlans.values()]
    .filter((stored) => accountHoldsPlan(stored, accountId))
    .map(({ plan }) => plan)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  return {
    plans: plans.slice(offset, offset + SAVED_PLAN_PAGE_SIZE).map(({ id, title, startTime }) => ({ id, title, startTime })),
    total: plans.length,
  };
}

function pageOfAccountPlans(hosted: PlanListRow[], joined: PlanListRow[], offset: number, total: number): SavedPlanPage {
  const byId = new Map<string, PlanListRow>();
  for (const row of [...hosted, ...joined]) byId.set(row.id, row);
  const rows = [...byId.values()].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
  return {
    plans: rows.slice(offset, offset + SAVED_PLAN_PAGE_SIZE).map(({ id, title, start_time }) => ({
      id, title, startTime: start_time,
    })),
    total,
  };
}

function planListRows(rows: Array<PlanListRow & Record<string, unknown>>): PlanListRow[] {
  return rows.map(({ id, title, start_time, created_at }) => ({ id, title, start_time, created_at }));
}

async function listOwnSupabasePlans(accountId: string, offset: number): Promise<SavedPlanPage | null> {
  const admin = requireSupabaseAdmin();
  const last = offset + SAVED_PLAN_PAGE_SIZE - 1;
  const [hosted, joined, both] = await Promise.all([
    admin.from("plans")
      .select("id,title,start_time,created_at", { count: "exact" })
      .eq("owner_user_id", accountId)
      .is("social_owner_account_id", null)
      .in("status", OPEN_PLAN_STATUSES)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(0, last),
    admin.from("plans")
      .select(`id,title,start_time,created_at,${CREW_SEAT}`, { count: "exact" })
      .is("social_owner_account_id", null)
      .in("status", OPEN_PLAN_STATUSES)
      .eq("plan_crew_members.user_id", accountId)
      .is("plan_crew_members.membership_revoked_at", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(0, last),
    admin.from("plans")
      .select(`id,${CREW_SEAT}`, { count: "exact", head: true })
      .eq("owner_user_id", accountId)
      .is("social_owner_account_id", null)
      .in("status", OPEN_PLAN_STATUSES)
      .eq("plan_crew_members.user_id", accountId)
      .is("plan_crew_members.membership_revoked_at", null),
  ]);
  if (hosted.error || joined.error || both.error || hosted.count === null || joined.count === null || both.count === null
    || !hosted.data || !joined.data) {
    return null;
  }
  return pageOfAccountPlans(planListRows(hosted.data), planListRows(joined.data), offset, hosted.count + joined.count - both.count);
}

export async function listOwnSavedPlans(accountId: string, offset: number): Promise<SavedPlanPage | null> {
  try {
    return await selectStore(listOwnMemoryPlans, listOwnSupabasePlans)(accountId, offset);
  } catch {
    return null;
  }
}
