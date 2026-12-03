import "server-only";

import { memoryPlanPoints } from "@/lib/planStore";
import { isSupabaseConfigured, requireSupabaseAdmin } from "@/lib/supabase";

export async function countPlanActivity(userId: string): Promise<{ hosted: number; joined: number }> {
  if (!isSupabaseConfigured()) {
    let hosted = 0;
    let joined = 0;
    for (const plan of memoryPlanPoints()) {
      if (plan.ownerUserId === userId) hosted += 1;
      else if (plan.userIds.includes(userId)) joined += 1;
    }
    return { hosted, joined };
  }
  const client = requireSupabaseAdmin();
  async function ids(table: "plans" | "plan_crew_members", column: string, idColumn: string): Promise<Set<string>> {
    const result = new Set<string>();
    let start = 0;
    for (;;) {
      const query = table === "plans" ? client.from("plans").select("id") : client.from("plan_crew_members").select("plan_id");
      const { data, error } = await query.eq(column, userId).order("id", { ascending: true }).range(start, start + 499);
      if (error || !data) throw error ?? new Error("Plan count unavailable");
      for (const row of data) {
        const value = (row as unknown as Record<string, unknown>)[idColumn];
        if (typeof value === "string") result.add(value);
      }
      if (data.length < 500) return result;
      start += data.length;
    }
  }
  const [hosted, memberships] = await Promise.all([
    ids("plans", "owner_user_id", "id"),
    ids("plan_crew_members", "user_id", "plan_id"),
  ]);
  for (const id of hosted) memberships.delete(id);
  return { hosted: hosted.size, joined: memberships.size };
}
