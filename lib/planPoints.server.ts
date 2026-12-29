import "server-only";

import { isUnclaimedGuestPlan } from "@/lib/guestPlanNight";
import type { PlannedNightStatus } from "@/lib/plan";
import { memoryPlans } from "@/lib/planMemory.server";
import { isSupabaseConfigured, requireSupabaseAdmin } from "@/lib/supabase";

const RAN: readonly PlannedNightStatus[] = ["active", "ending", "completed"];
const PAGE = 500;

export type PlanActivityDates = { hosted: string[]; joined: string[] };

/** When the person created each Plan they hosted, and joined each Plan they did not host, for Plans that got going. */
export async function readPlanActivityDates(userId: string, scope: "self" | "mutual" | "other" = "self"): Promise<PlanActivityDates> {
  if (scope !== "self") return { hosted: [], joined: [] };
  if (!isSupabaseConfigured()) {
    const hosted: string[] = [];
    const joined: string[] = [];
    for (const { plan, crew, ownerUserId } of memoryPlans.values()) {
      if (!RAN.includes(plan.status ?? "draft")) continue;
      if (ownerUserId === userId) hosted.push(plan.createdAt);
      else if (!isUnclaimedGuestPlan({ createdAt: plan.createdAt, ownerUserId })) {
        const member = crew.find((seat) => seat.userId === userId);
        if (member) joined.push(member.joinedAt);
      }
    }
    return { hosted, joined };
  }
  const client = requireSupabaseAdmin();
  async function pages(read: (start: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>) {
    const rows: Array<Record<string, unknown>> = [];
    for (let start = 0; ; start += PAGE) {
      const { data, error } = await read(start);
      if (error || !data) throw error ?? new Error("Plan activity unavailable");
      rows.push(...(data as Array<Record<string, unknown>>));
      if (data.length < PAGE) return rows;
    }
  }
  const [hosted, memberships] = await Promise.all([
    pages((start) => client.from("plans").select("id,created_at")
      .eq("owner_user_id", userId).in("status", RAN).order("id", { ascending: true }).range(start, start + PAGE - 1)),
    pages((start) => client.from("plan_crew_members").select("plan_id,joined_at,plans!plan_crew_members_plan_id_fkey!inner(status,owner_user_id,created_at)")
      .eq("user_id", userId).is("membership_revoked_at", null).in("plans.status", RAN).order("id", { ascending: true }).range(start, start + PAGE - 1)),
  ]);
  const hostedIds = new Set(hosted.map((row) => row.id));
  const joined = new Map<string, string>();
  for (const row of memberships) {
    if (typeof row.plan_id !== "string" || typeof row.joined_at !== "string" || hostedIds.has(row.plan_id)) continue;
    const plan = row.plans as { owner_user_id: string | null; created_at: string };
    if (isUnclaimedGuestPlan({ createdAt: plan.created_at, ownerUserId: plan.owner_user_id })) continue;
    const held = joined.get(row.plan_id);
    if (!held || row.joined_at < held) joined.set(row.plan_id, row.joined_at);
  }
  return {
    hosted: hosted.map((row) => row.created_at).filter((value): value is string => typeof value === "string"),
    joined: [...joined.values()],
  };
}
