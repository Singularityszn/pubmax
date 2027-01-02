import { planDisplayTitle } from "@/lib/planTitles";
import "server-only";

import { SAVED_PLAN_PAGE_SIZE, type SavedPlanPage } from "@/lib/authorCrawlList";
import { PLANNED_NIGHT_STATUSES, type PlanStopDTO } from "@/lib/plan";
import { memoryPlans, type MemoryPlan } from "@/lib/planMemory.server";
import { mysteryPlanIds } from "@/lib/planPresentationStore";
import { planStopPlaces } from "@/lib/planStopPlaces.server";
import { isPlanTerminal } from "@/lib/planTerminal";
import { selectStore } from "@/lib/storeBackend";
import { requireSupabaseAdmin } from "@/lib/supabase";

const OPEN_PLAN_STATUSES = PLANNED_NIGHT_STATUSES.filter((status) => !isPlanTerminal(status));
const CREW_SEAT = "plan_crew_members!plan_crew_members_plan_id_fkey!inner(id)";

type RouteStop = Pick<PlanStopDTO, "venueId" | "venueName" | "position">;
type PlanListEntry = { id: string; title: string; startTime: string };
type PlanListRead = (accountId: string, offset: number) => Promise<PlanListPage | null>;
type PlanListPage = { plans: PlanListEntry[]; total: number; routes: ReadonlyMap<string, readonly RouteStop[]> };
type PlanListRow = { id: string; title: string; start_time: string; created_at: string };

function accountHoldsPlan(stored: MemoryPlan, accountId: string): boolean {
  if (isPlanTerminal(stored.plan.status)) return false;
  if (stored.ownerUserId === accountId) return true;
  return stored.crew.some((member) => member.userId === accountId);
}

async function listOwnMemoryPlans(accountId: string, offset: number): Promise<PlanListPage> {
  const plans = [...memoryPlans.values()]
    .filter((stored) => accountHoldsPlan(stored, accountId))
    .sort((a, b) => b.plan.createdAt.localeCompare(a.plan.createdAt) || b.plan.id.localeCompare(a.plan.id));
  const page = plans.slice(offset, offset + SAVED_PLAN_PAGE_SIZE);
  return {
    plans: page.map(({ plan: { id, title, startTime } }) => ({ id, title, startTime })),
    total: plans.length,
    routes: new Map(page.map(({ plan, stops }) => [plan.id, stops])),
  };
}

function pageOfAccountPlans(hosted: PlanListRow[], joined: PlanListRow[], offset: number, total: number): Omit<PlanListPage, "routes"> {
  const byId = new Map<string, PlanListRow>();
  for (const row of [...hosted, ...joined]) byId.set(row.id, row);
  const rows = [...byId.values()].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
  return {
    plans: rows.slice(offset, offset + SAVED_PLAN_PAGE_SIZE).map(({ id, title, start_time }) => ({
      id, title: planDisplayTitle(title), startTime: start_time,
    })),
    total,
  };
}

function planListRows(rows: Array<PlanListRow & Record<string, unknown>>): PlanListRow[] {
  return rows.map(({ id, title, start_time, created_at }) => ({ id, title, start_time, created_at }));
}

async function readRoutes(planIds: string[]): Promise<Map<string, RouteStop[]> | null> {
  const routes = new Map<string, RouteStop[]>();
  if (planIds.length === 0) return routes;
  const { data, error } = await requireSupabaseAdmin().from("plan_stops")
    .select("plan_id,venue_id,venue_name,position").in("plan_id", planIds);
  if (error || !data) return null;
  for (const row of data) {
    const stop = { venueId: String(row.venue_id), venueName: String(row.venue_name), position: Number(row.position) };
    routes.set(row.plan_id, [...(routes.get(row.plan_id) ?? []), stop]);
  }
  return routes;
}

async function listOwnSupabasePlans(accountId: string, offset: number): Promise<PlanListPage | null> {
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
    // Starts from the account's own seats. A read that starts from plans and
    // filters on the seat's account makes Postgres visit every open plan.
    admin.from("plan_crew_members")
      .select("plans!plan_crew_members_plan_id_fkey!inner(id,title,start_time,created_at)", { count: "exact" })
      .eq("user_id", accountId)
      .is("membership_revoked_at", null)
      .is("plans.social_owner_account_id", null)
      .in("plans.status", OPEN_PLAN_STATUSES)
      .order("plans(created_at)", { ascending: false })
      .order("plans(id)", { ascending: false })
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
  const page = pageOfAccountPlans(planListRows(hosted.data), planListRows(joined.data.map(({ plans }) => plans)), offset, hosted.count + joined.count - both.count);
  const routes = await readRoutes(page.plans.map(({ id }) => id));
  return routes && { ...page, routes };
}

async function withRoutes({ plans, total, routes }: PlanListPage): Promise<SavedPlanPage | null> {
  const mystery = await mysteryPlanIds(plans.map(({ id }) => id));
  if (!mystery) return null;
  const shown = new Map(plans.map(({ id }) => {
    const stops = [...(routes.get(id) ?? [])].sort((a, b) => a.position - b.position);
    return [id, mystery.has(id) ? stops.slice(0, 1) : stops];
  }));
  const places = await planStopPlaces([...shown.values()].flat().map(({ venueId }) => venueId));
  return {
    total,
    plans: plans.map((plan) => {
      const stops = shown.get(plan.id) ?? [];
      return {
        ...plan,
        stopCount: routes.get(plan.id)?.length ?? 0,
        stops: stops.map(({ venueId, venueName }) => ({
          name: venueName, point: places.get(venueId)?.point ?? null, photo: places.get(venueId)?.photo ?? null,
        })),
      };
    }),
  };
}

export async function listOwnSavedPlans(accountId: string, offset: number): Promise<SavedPlanPage | null> {
  try {
    const page = await selectStore<PlanListRead>(listOwnMemoryPlans, listOwnSupabasePlans)(accountId, offset);
    return page && await withRoutes(page);
  } catch {
    return null;
  }
}
