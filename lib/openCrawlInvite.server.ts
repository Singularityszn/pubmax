import "server-only";

// THE OLD INVITE LINK FOLLOWS THE PLAN (launch plan P0 #5). "Open it up" turns a
// plan into an Open Crew (migration 0208), and from then on the plan is
// Crew-bound, so the invite page reads it as gone. A host who already posted
// that invite (on WhatsApp, X or Luma) would lose every click. The invite page
// asks this module for the open crew that now carries the plan and sends the
// reader there.
//
// Unlisted redirects must retain the current invite token. A Crew ID alone
// does not grant a private preview or membership.

import { hashPlanMemberToken } from "@/lib/planStore";
import { isSupabaseConfigured, requireSupabaseAdmin } from "@/lib/supabase";

export type OpenCrawlForPlanResult = { ok: true; crewId: string | null } | { ok: false };

export type OpenCrawlInviteDependencies = {
  /** The open crew row for the plan, or null when there is none. Throws on a failed read. */
  readOpenCrewId(planId: string): Promise<string | null>;
};

const defaultDependencies: OpenCrawlInviteDependencies = {
  async readOpenCrewId(planId) {
    const { data, error } = await requireSupabaseAdmin()
      .from("social_crews")
      .select("id")
      .eq("plan_id", planId)
      .eq("visibility", "open")
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? String(data.id) : null;
  },
};

/**
 * The open crew that carries this plan, if any. Keyless dev holds no crews, so
 * it answers none. A failed read is `{ ok: false }`, never a guess.
 */
export async function openCrawlCrewIdForPlan(
  planId: string,
  dependencies?: OpenCrawlInviteDependencies,
): Promise<OpenCrawlForPlanResult> {
  if (!dependencies && !isSupabaseConfigured()) return { ok: true, crewId: null };
  try {
    return { ok: true, crewId: await (dependencies ?? defaultDependencies).readOpenCrewId(planId) };
  } catch {
    return { ok: false };
  }
}

export async function unlistedCrawlCrewIdForPlan(planId: string): Promise<OpenCrawlForPlanResult> {
  if (!isSupabaseConfigured()) return { ok: true, crewId: null };
  try {
    const { data, error } = await requireSupabaseAdmin()
      .from("social_crews")
      .select("id")
      .eq("plan_id", planId)
      .in("visibility", ["private", "friends"])
      .maybeSingle();
    return error ? { ok: false } : { ok: true, crewId: data?.id ?? null };
  } catch {
    return { ok: false };
  }
}

/**
 * The live Plan seat a member capability holds, read past the Crew-bound
 * boundary that planMemberIdentityResult keeps. claim_plan_membership decides
 * whether that seat may take a reserved crawl place.
 */
export async function crawlPlanSeatId(
  planId: string,
  token: string,
): Promise<{ ok: true; memberId: string | null } | { ok: false }> {
  if (!isSupabaseConfigured()) return { ok: true, memberId: null };
  try {
    const { data, error } = await requireSupabaseAdmin()
      .from("plan_crew_members")
      .select("id")
      .eq("plan_id", planId)
      .eq("token_hash", hashPlanMemberToken(token.trim()))
      .is("membership_revoked_at", null)
      .maybeSingle();
    return error ? { ok: false } : { ok: true, memberId: data ? String(data.id) : null };
  } catch {
    return { ok: false };
  }
}
