import "server-only";

import { PLANNED_NIGHT_STATUSES, planHost } from "@/lib/plan";
import { memoryPlans } from "@/lib/planMemory.server";
import { inviteRsvpSubmitterHash } from "@/lib/planInviteRsvpAccount.server";
import { accountPlanInviteReplies } from "@/lib/planInviteRsvpStore";
import { mysteryPlanIds } from "@/lib/planPresentationStore";
import { planNextStop } from "@/lib/planPresentation";
import { planMeetingStop, planStopsAhead } from "@/lib/planStopsAhead";
import { isPlanTerminal } from "@/lib/planTerminal";
import { planStateResult } from "@/lib/planStore";
import { ownPlanInviteToken } from "@/lib/planOwnInviteToken.server";
import { readPlanCover } from "@/lib/planCoverStore";
import { planCrewUserIds } from "@/lib/planCrewIdentity";
import { profileStore } from "@/lib/profileStore";
import { planCoverUrl } from "@/lib/planCover";
import { requireSupabaseAdmin } from "@/lib/supabase";
import { selectStore } from "@/lib/storeBackend";
import type { VibesNight } from "@/lib/vibes";

type NightClock = { status?: string; startTime: string };
/** `clock` is absent when the row cannot say when the night is, so the Plan is read in full. */
type AccountPlan = { id: string; host: boolean; memberId?: string; clock?: NightClock };

const PLAN_COLUMNS = "id,status,start_time,plan_edit:night_context->__planEdit";

/** An old `__planEdit` replaces the start time of its own row (`lib/planEditMetadata.ts`). */
function rowClock(row: { status: string; start_time: string; plan_edit: unknown }): NightClock | undefined {
  return row.plan_edit === null ? { status: row.status, startTime: row.start_time } : undefined;
}

function hasEnded({ status, startTime }: NightClock, now: number): boolean {
  return status === "completed" || Date.parse(startTime) < now - 12 * 3_600_000;
}

function provesOtherPeriod(clock: NightClock | undefined, past: boolean, now: number): boolean {
  if (!clock || !PLANNED_NIGHT_STATUSES.some((status) => status === clock.status)) return false;
  return Number.isFinite(Date.parse(clock.startTime)) && hasEnded(clock, now) !== past;
}

async function accountPlans(userId: string): Promise<AccountPlan[]> {
  return selectStore<() => Promise<AccountPlan[]>>(
    async () => [...memoryPlans.values()].flatMap((stored) => {
      const host = stored.ownerUserId === userId || stored.crew[0]?.userId === userId;
      return host || stored.crew.some((member) => member.userId === userId) ? [{ id: stored.plan.id, host, clock: stored.plan }] : [];
    }),
    async () => {
      const admin = requireSupabaseAdmin();
      const [hosted, joined] = await Promise.all([
        admin.from("plans").select(PLAN_COLUMNS).eq("owner_user_id", userId).is("social_owner_account_id", null),
        // Starts from the account's own seats. A read that starts from plans and
        // filters on the seat's account makes Postgres visit every plan.
        admin.from("plan_crew_members").select(`id,plans!plan_crew_members_plan_id_fkey!inner(${PLAN_COLUMNS})`)
          .eq("user_id", userId).is("membership_revoked_at", null).is("plans.social_owner_account_id", null),
      ]);
      if (hosted.error || joined.error) throw new Error("Could not read your nights");
      const ids = new Map<string, AccountPlan>((joined.data ?? []).map(({ id, plans }) => [plans.id, { id: plans.id, host: false, memberId: id, clock: rowClock(plans) }]));
      for (const row of hosted.data ?? []) ids.set(row.id, { id: row.id, host: true, clock: rowClock(row) });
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
  const [plans, replies] = await Promise.all([accountPlans(userId), accountPlanInviteReplies(inviteRsvpSubmitterHash(userId))]);
  const byId = new Map(plans.map((plan) => [plan.id, { ...plan, seated: true }]));
  for (const reply of replies) if (reply.status !== "declined" && !byId.has(reply.planId)) byId.set(reply.planId, { id: reply.planId, host: false, seated: false });
  const statuses = new Map(replies.map((reply) => [reply.planId, reply.status]));
  const ahead = new Map<string, NonNullable<VibesNight["nextStop"]>>();
  const rows = await Promise.all([...byId.values()].map(async ({ id, host: owned, memberId, clock, seated }): Promise<VibesNight | null> => {
    if (provesOtherPeriod(clock, past, now)) return null;
    const result = await planStateResult(id);
    if (!result.ok) throw new Error("Could not read your nights");
    const state = result.plan;
    const organiser = state && planHost(state);
    const host = owned || Boolean(memberId && organiser?.id === memberId);
    if (!state || state.plan.status === "abandoned" || statuses.get(id) === "declined" && !host) return null;
    if (hasEnded(state.plan, now) !== past) return null;
    const token = seated ? await ownPlanInviteToken(id, userId) : null;
    const cover = token ? await readPlanCover(id, { inviteToken: token }) : null;
    const stop = seated ? planMeetingStop(state, state.stops) : null;
    // The time window in `liveVibesNight` decides when the night is on. A saved Plan stays "ready" until its first check-in.
    const onward = seated && !isPlanTerminal(state.plan.status);
    const next = onward && !state.ending ? planNextStop(state, planStopsAhead(state, state.stops)) : null;
    const nextStop = next && !next.shut ? { venueId: next.venueId, venueName: next.venueName } : null;
    // The row already names the meeting stop, so only a later stop can be a surprise.
    const named = next?.position === stop?.position;
    if (nextStop && !named) ahead.set(id, nextStop);
    return {
      id, title: state.plan.title, startsAt: state.plan.startTime,
      ...(seated && state.plan.status === "completed" ? { destination: "recap" as const }
        : onward ? { destination: "night" as const } : {}),
      ...(nextStop && named ? { nextStop } : {}),
      status: host ? "hosting" : statuses.get(id) === "maybe" ? "maybe" : "going",
      host: organiser?.name ?? "",
      venueId: stop?.venueId ?? null, venueName: stop?.venueName ?? null,
      coverUrl: cover?.ok && cover.coverId && token ? `${planCoverUrl(id, cover.coverId)}&invite=${encodeURIComponent(token)}` : null,
      inviteToken: token, mates: seated ? await guestHandles(id, organiser?.id, userId) : [],
    };
  }));
  // A failed presentation read leaves every later stop inside Night Mode.
  if (ahead.size) {
    const hidden = await mysteryPlanIds([...ahead.keys()]).catch(() => null);
    if (hidden) for (const row of rows) {
      const next = row && ahead.get(row.id);
      if (row && next && !hidden.has(row.id)) row.nextStop = next;
    }
  }
  return rows.filter((row): row is VibesNight => row !== null).sort((a, b) => past
    ? Date.parse(b.startsAt) - Date.parse(a.startsAt) : Date.parse(a.startsAt) - Date.parse(b.startsAt));
}
