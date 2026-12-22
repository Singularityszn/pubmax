import "server-only";

import { memoryPlans } from "@/lib/planMemory.server";
import { inviteRsvpSubmitterHash } from "@/lib/planInviteRsvpAccount.server";
import { accountPlanInviteReplies } from "@/lib/planInviteRsvpStore";
import { planMeetingStop } from "@/lib/planStopsAhead";
import { planStateResult } from "@/lib/planStore";
import { ownPlanInviteToken } from "@/lib/planOwnInviteToken.server";
import { readPlanCover } from "@/lib/planCoverStore";
import { planCrewUserIds } from "@/lib/planCrewIdentity";
import { profileStore } from "@/lib/profileStore";
import { planCoverUrl } from "@/lib/planCover";
import { requireSupabaseAdmin } from "@/lib/supabase";
import { selectStore } from "@/lib/storeBackend";
import type { VibesNight } from "@/lib/vibes";

async function accountPlanIds(userId: string): Promise<{ id: string; host: boolean; memberId?: string }[]> {
  return selectStore(
    async () => [...memoryPlans.values()].flatMap((stored) => {
      const host = stored.ownerUserId === userId || stored.crew[0]?.userId === userId;
      return host || stored.crew.some((member) => member.userId === userId) ? [{ id: stored.plan.id, host }] : [];
    }),
    async () => {
      const admin = requireSupabaseAdmin();
      const [hosted, joined] = await Promise.all([
        admin.from("plans").select("id").eq("owner_user_id", userId).is("social_owner_account_id", null),
        admin.from("plans").select("id,plan_crew_members!plan_crew_members_plan_id_fkey!inner(id)")
          .is("social_owner_account_id", null).eq("plan_crew_members.user_id", userId).is("plan_crew_members.membership_revoked_at", null),
      ]);
      if (hosted.error || joined.error) throw new Error("Could not read your nights");
      const ids = new Map<string, { id: string; host: boolean; memberId?: string }>((joined.data ?? []).map((row) => [row.id, { id: row.id, host: false, memberId: row.plan_crew_members[0]?.id }]));
      for (const row of hosted.data ?? []) ids.set(row.id, { id: row.id, host: true });
      return [...ids.values()];
    },
  )();
}

async function guestHandles(planId: string, hostMemberId: string | undefined, viewerId: string): Promise<string[]> {
  const seats = await planCrewUserIds(planId);
  if (!seats.ok) return [];
  const handles = await Promise.all(seats.value
    .filter((seat) => seat.memberId !== hostMemberId && seat.userId !== viewerId)
    .map((seat) => profileStore().getHandleByUserId(seat.userId).catch(() => null)));
  return [...new Set(handles.filter((handle): handle is string => Boolean(handle)))];
}

export async function readVibesNights(userId: string, past: boolean, now: number): Promise<VibesNight[]> {
  const [plans, replies] = await Promise.all([accountPlanIds(userId), accountPlanInviteReplies(inviteRsvpSubmitterHash(userId))]);
  const byId = new Map(plans.map((plan) => [plan.id, { ...plan, seated: true }]));
  for (const reply of replies) if (reply.status !== "declined" && !byId.has(reply.planId)) byId.set(reply.planId, { id: reply.planId, host: false, seated: false });
  const statuses = new Map(replies.map((reply) => [reply.planId, reply.status]));
  const rows = await Promise.all([...byId.values()].map(async ({ id, host: owned, memberId, seated }): Promise<VibesNight | null> => {
    const result = await planStateResult(id);
    if (!result.ok) throw new Error("Could not read your nights");
    const state = result.plan;
    const host = owned || Boolean(memberId && state?.crew[0]?.id === memberId);
    if (!state || state.plan.status === "abandoned" || statuses.get(id) === "declined" && !host) return null;
    const started = Date.parse(state.plan.startTime);
    const ended = state.plan.status === "completed" || started < now - 12 * 3_600_000;
    if (ended !== past) return null;
    const token = seated ? await ownPlanInviteToken(id, userId) : null;
    const cover = token ? await readPlanCover(id, { inviteToken: token }) : null;
    const stop = seated ? planMeetingStop(state, state.stops) : null;
    return {
      id, title: state.plan.title, startsAt: state.plan.startTime,
      status: host ? "hosting" : statuses.get(id) === "maybe" ? "maybe" : "going",
      host: state.crew[0]?.name ?? "",
      venueId: stop?.venueId ?? null, venueName: stop?.venueName ?? null,
      coverUrl: cover?.ok && cover.coverId && token ? `${planCoverUrl(id, cover.coverId)}&invite=${encodeURIComponent(token)}` : null,
      inviteToken: token, mates: seated ? await guestHandles(id, state.crew[0]?.id, userId) : [],
    };
  }));
  return rows.filter((row): row is VibesNight => row !== null).sort((a, b) => past
    ? Date.parse(b.startsAt) - Date.parse(a.startsAt) : Date.parse(a.startsAt) - Date.parse(b.startsAt));
}
