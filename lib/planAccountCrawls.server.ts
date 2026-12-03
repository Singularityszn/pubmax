import "server-only";

import type { PlanDTO } from "@/lib/plan";
import { memoryAccountCrawls } from "@/lib/planStore";
import { isSupabaseConfigured, requireSupabaseAdmin } from "@/lib/supabase";

type AccountCrawl = Pick<PlanDTO, "id" | "title" | "startTime" | "createdAt">;
const ACCOUNT_CRAWLS_PAGE_SIZE = 20;

export async function listAccountCrawls(userId: string, before: Pick<AccountCrawl, "createdAt" | "id"> | null) {
  let rows: AccountCrawl[];
  if (isSupabaseConfigured()) {
    let query = requireSupabaseAdmin().from("plans")
      .select("id,title,start_time,created_at,plan_crew_members!plan_crew_members_plan_id_fkey!inner(id)")
      .is("social_owner_account_id", null)
      .eq("plan_crew_members.user_id", userId)
      .is("plan_crew_members.membership_revoked_at", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(ACCOUNT_CRAWLS_PAGE_SIZE + 1);
    if (before) {
      query = query.or(`created_at.lt.${before.createdAt},and(created_at.eq.${before.createdAt},id.lt.${before.id})`);
    }
    const { data, error } = await query;
    if (error) throw error;
    rows = data.map(({ id, title, start_time, created_at }) => ({ id, title, startTime: start_time, createdAt: created_at }));
  } else {
    rows = memoryAccountCrawls(userId)
      .filter(({ createdAt, id }) => !before || createdAt < before.createdAt || (createdAt === before.createdAt && id < before.id))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }
  const page = rows.slice(0, ACCOUNT_CRAWLS_PAGE_SIZE);
  const last = page.at(-1);
  return {
    crawls: page.map(({ id, title, startTime }) => ({ id, title, startTime })),
    next: rows.length > page.length && last ? `${last.createdAt},${last.id}` : null,
  };
}
