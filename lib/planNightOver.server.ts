import "server-only";

import type { PlanState } from "@/lib/plan";
import { currentMemoryTimeVote } from "@/lib/planMemory.server";
import { isNightOver } from "@/lib/planStopsAhead";
import { planInviteToken } from "@/lib/planStore";
import { isPlanTerminal } from "@/lib/planTerminal";
import { selectStore } from "@/lib/storeBackend";
import { requireSupabaseAdmin } from "@/lib/supabase";

async function storedTimeVoteOpen(id: string): Promise<boolean | null> {
  try {
    const link = await planInviteToken(id);
    if (!link.ok || !link.inviteToken) return null;
    const { data, error } = await requireSupabaseAdmin().rpc("plan_time_vote_atomic", {
      p_plan_id: id, p_invite_token: link.inviteToken, p_action: "read",
      p_host_id: null, p_host_hash: null, p_account_id: null, p_starts: null, p_index: null, p_choice: null,
    });
    if (error || !data || typeof data !== "object" || Array.isArray(data)) return null;
    return data.status === "ok" ? Array.isArray(data.starts) : data.status === "missing" ? false : null;
  } catch {
    return null;
  }
}

/**
 * Whether the night takes no more replies. An open time vote means that its time is not fixed yet,
 * so only a night that looks over pays for that read. Null when the vote could not be read.
 */
export async function nightTakesNoReplies(state: PlanState): Promise<boolean | null> {
  if (!isNightOver(state)) return false;
  const { id, status } = state.plan;
  if (isPlanTerminal(status) || state.ending) return true;
  const vote = await selectStore(async (planId: string) => ["open", "saving"].includes(currentMemoryTimeVote(planId)?.kind ?? ""), storedTimeVoteOpen)(id);
  return vote === null ? null : !vote;
}
