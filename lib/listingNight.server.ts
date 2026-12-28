import "server-only";

import { readCrewInvitationInbox } from "@/lib/crewInvitationInbox.server";
import type { ListingCrew, ListingNight, ListingPlanReply } from "@/lib/listingNight";
import type { ListingOccurrence } from "@/lib/listingRsvp";
import { instantInWindow, type ReadWindow } from "@/lib/londonMonthWindow";
import { londonWallTimeToUtcMs } from "@/lib/londonWallTime";
import { londonNightServiceDate } from "@/lib/nightServiceDay";
import { NIGHT_SERVICE_END_HOUR } from "@/lib/nightServiceHours";
import type { PlanDTO } from "@/lib/plan";
import { planWithStoredDetails } from "@/lib/planEditMetadata";
import { isPublicRsvpStatus } from "@/lib/planInvite";
import { inviteRsvpSubmitterHash } from "@/lib/planInviteRsvpAccount.server";
import { accountPlanInviteReplies } from "@/lib/planInviteRsvpStore";
import { memoryPlans } from "@/lib/planMemory.server";
import { isPlanTerminal } from "@/lib/planTerminal";
import { existingSocialActor } from "@/lib/socialAccessServer";
import { createSocialCrewStore, SocialCrewStoreError } from "@/lib/socialCrewStore";
import type { SocialPostActor } from "@/lib/socialPostStore";
import { selectStore } from "@/lib/storeBackend";
import { isSupabaseConfigured, requireSupabaseAdmin } from "@/lib/supabase";

const store = createSocialCrewStore();

function nightWindow(occurrence: ListingOccurrence): ReadWindow {
  const date = occurrence.startsAt ? londonNightServiceDate(Date.parse(occurrence.startsAt))
    : new Date(`${occurrence.startsDate}T12:00:00Z`);
  const edge = (offset: number) => new Date(londonWallTimeToUtcMs(
    date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate() + offset, NIGHT_SERVICE_END_HOUR,
  )).toISOString();
  return { from: edge(0), until: edge(1) };
}

function byStart(a: { startsAt: string }, b: { startsAt: string }) {
  return Date.parse(a.startsAt) - Date.parse(b.startsAt);
}

// A Maybe can see the Plan title and time in Vibes, but not the route. Even
// filtering these replies by pub would reveal a private stop to the caller.
async function planReplies(userId: string, window: ReadWindow): Promise<ListingPlanReply[]> {
  const hash = inviteRsvpSubmitterHash(userId);
  const rows = await selectStore<() => Promise<{ plan: PlanDTO; status: string }[]>>(
    async () => (await accountPlanInviteReplies(hash)).flatMap(({ planId, status }) => {
      const plan = memoryPlans.get(planId)?.plan;
      return plan && !isPlanTerminal(plan.status) ? [{ plan, status }] : [];
    }),
    async () => {
      const { data, error } = await requireSupabaseAdmin().from("plan_invite_rsvps")
        .select("status,plans!inner(id,title,start_time,created_at,plan_edit:night_context->__planEdit)")
        .eq("submitter_hash", hash).is("plans.social_owner_account_id", null)
        .not("plans.status", "in", "(completed,abandoned)").neq("status", "declined");
      if (error) throw error;
      return data.map(({ status, plans: row }) => ({
        status, plan: planWithStoredDetails({
          id: row.id, title: row.title, startTime: row.start_time, createdAt: row.created_at,
        }, { __planEdit: row.plan_edit }),
      }));
    },
  )();
  return rows.flatMap(({ status, plan }) => isPublicRsvpStatus(status) && instantInWindow(plan.startTime, window)
    ? [{ status, id: plan.id, title: plan.title, startsAt: plan.startTime }] : []).sort(byStart);
}

// The discovery feed stops at twenty and omits crews after requests close.
// Candidate IDs confer no access. Admission and the viewer snapshot decide.
async function candidateIds(actor: SocialPostActor, venueId: string, window: ReadWindow) {
  const admin = requireSupabaseAdmin();
  const [open, joined, requested] = await Promise.all([
    admin.from("social_crews").select("id,plans!inner(start_time,plan_stops!inner(venue_id))")
      .eq("visibility", "open").eq("plans.plan_stops.venue_id", venueId)
      .gte("plans.start_time", window.from).lt("plans.start_time", window.until),
    admin.from("social_crew_members").select("crew_id,social_crews!inner(plans!inner(start_time))")
      .eq("social_account_id", actor.accountId).eq("state", "active")
      .gte("social_crews.plans.start_time", window.from).lt("social_crews.plans.start_time", window.until),
    admin.from("social_crew_join_requests").select("crew_id,social_crews!inner(plans!inner(start_time))")
      .eq("requester_account_id", actor.accountId).in("state", ["pending", "declined"])
      .gte("social_crews.plans.start_time", window.from).lt("social_crews.plans.start_time", window.until),
  ]);
  if (open.error || joined.error || requested.error) throw new Error("Could not check Crews");
  return new Set([...open.data.map(row => row.id), ...joined.data.map(row => row.crew_id), ...requested.data.map(row => row.crew_id)]);
}

async function crewStatus(actor: SocialPostActor, crewId: string, venueId: string, window: ReadWindow,
  invitationId?: string): Promise<ListingCrew | null> {
  const admission = await store.readAdmission(crewId, actor, { invitationId });
  if (admission === undefined) throw new Error("Crew admission unavailable");
  if (!admission || admission.phase === "ended" || !instantInWindow(admission.startsAt, window)) return null;
  if (!invitationId && admission.stopVenueId !== venueId) return null;
  const item = { crewId, title: admission.title, startsAt: admission.startsAt };
  const crew = await store.read(crewId, actor).catch((error: unknown) => {
    if (error instanceof SocialCrewStoreError && error.code === "NOT_FOUND") return null;
    throw error;
  });
  if (crew && (crew.phase === "ended" || Date.parse(crew.startsAt) !== Date.parse(item.startsAt))) return null;
  if (crew?.kind === "member") {
    if (crew.crewId !== crewId || admission.stopVenueId !== venueId) return null;
    const arrival = crew.arrival;
    return { ...item, status: crew.viewer.role === "owner" ? "hosting" : "member",
      ...(arrival ? { arrival: arrival.here ? "here" : arrival.open ? "open" : "closed" } : {}) };
  }
  if (invitationId) return { ...item, status: "invited", invitationId };
  if (!crew || crew.memberCount === undefined) return null;
  if (crew.joinRequestState !== "none") return { ...item, status: crew.joinRequestState };
  if (!admission.acceptsRequests) return null;
  return { ...item, status: crew.memberCount >= admission.capacity ? "full" : "available" };
}

async function crewsHere(request: Request, userId: string, venueId: string, window: ReadWindow) {
  if (!isSupabaseConfigured()) return [];
  const access = await existingSocialActor(request);
  if (!access.ok) return access.status === 503 ? null : [];
  if (access.authUserId !== userId) return [];
  const { actor } = access;
  const [ids, invitations] = await Promise.all([
    candidateIds(actor, venueId, window), readCrewInvitationInbox(userId),
  ]);
  if (!invitations) return null;
  const invited = new Map(invitations.map(row => [row.crewId, row.invitationId]));
  for (const id of invited.keys()) ids.add(id);
  const candidates = [...ids];
  const visible: ListingCrew[] = [];
  for (let start = 0; start < candidates.length; start += 6) {
    const rows = await Promise.all(candidates.slice(start, start + 6).map(id => crewStatus(actor, id, venueId, window, invited.get(id))));
    visible.push(...rows.filter(row => row !== null));
  }
  return visible.sort(byStart);
}

export async function readListingNight(request: Request, userId: string, occurrence: ListingOccurrence): Promise<ListingNight> {
  const window = nightWindow(occurrence);
  const [plans, crews] = await Promise.all([
    planReplies(userId, window).catch(() => null),
    crewsHere(request, userId, occurrence.venueId, window).catch(() => null),
  ]);
  return { plans, crews };
}
