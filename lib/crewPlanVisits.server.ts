import "server-only";

import { memoryPlans } from "@/lib/planMemory.server";
import { planCompletionResult, planStore } from "@/lib/planStore";
import { visitedPubs } from "@/lib/recapNight";
import { isSupabaseConfigured, requireSupabaseAdmin } from "@/lib/supabase";

async function planOfCompletion(completionId: string): Promise<string | null> {
  if (!isSupabaseConfigured()) {
    return [...memoryPlans.values()].find((plan) => plan.completion?.id === completionId)?.plan.id ?? null;
  }
  const { data, error } = await requireSupabaseAdmin().from("plan_completions").select("plan_id").eq("id", completionId).maybeSingle();
  return error || !data ? null : String(data.plan_id);
}

/** The pubs of a finished Plan that the crew checked in to. Null when nobody can prove any: the plan has gone, or a read failed. */
export async function visitedPubsOfCompletion(completionId: string): Promise<Set<string> | null> {
  try {
    const planId = await planOfCompletion(completionId);
    if (!planId) return null;
    const [read, lookup] = await Promise.all([planStore().read(planId), planCompletionResult(planId)]);
    if (read.status !== "found" || !lookup.ok || !lookup.completion) return null;
    return visitedPubs(read.state, lookup.completion);
  } catch {
    return null;
  }
}
