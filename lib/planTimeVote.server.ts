import "server-only";

import { z } from "zod";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { POLL_MIN_OPTIONS, pollResults, readPollOptionIndex } from "@/lib/messagePoll";
import { hostOnDateStartIso } from "@/lib/openCrawl";
import { isPlanId, type PlanDTO } from "@/lib/plan";
import { deferPlanEditNotice } from "@/lib/planCrewAlerts.server";
import { isClassicPlanInviteToken } from "@/lib/planCrewInviteUrl";
import { RSVP_PLAN_CEILING } from "@/lib/planInvite";
import { resolveClassicInvitePlan } from "@/lib/planInviteResolve";
import { inviteRsvpAccount } from "@/lib/planInviteRsvpAccount.server";
import { rsvpStore } from "@/lib/planInviteRsvpStore";
import { planSeatToken } from "@/lib/planSeatAccount.server";
import { PLAN_SHORTLIST_MAX, PLAN_SHORTLIST_TTL_MS } from "@/lib/planShortlist";
import { readPlanShortlist } from "@/lib/planShortlistStore";
import { hashPlanMemberToken, planInviteToken, planStateResult, planStore } from "@/lib/planStore";
import { selectStore } from "@/lib/storeBackend";
import { requireSupabaseAdmin } from "@/lib/supabase";
import { isPlanTerminal } from "@/lib/planTerminal";

type TimeVote = {
  invite: string;
  expires: number;
  startTime: number;
  revision: number;
} & (
  | { kind: "open"; starts: string[]; votes: Map<string, number> }
  | { kind: "saving" | "confirmed" }
);

// The keyless development store. A configured server always uses the database.
const polls = new Map<string, TimeVote>();
export const hasMemoryTimePoll = (id: string) => polls.has(id);
const closed = () => publicApiError("This vote has closed. Check the Plan time.", "CONFLICT", 409);
const unavailable = () => publicApiError("Couldn’t check the vote.", "UNAVAILABLE", 503, { retryable: true });
const forbidden = () => publicApiError("Only the host can choose the time.", "FORBIDDEN", 403);

function startOptions(raw: unknown, now: number) {
  if (!Array.isArray(raw) || raw.length < POLL_MIN_OPTIONS || raw.length > PLAN_SHORTLIST_MAX) return null;
  const starts = raw.flatMap(value => {
    if (typeof value !== "string" || value.length !== 16) return [];
    const iso = hostOnDateStartIso(value.slice(0, 10), value.slice(11), now);
    return iso && value[10] === "T" ? [iso] : [];
  });
  return new Set(starts).size === raw.length ? starts : null;
}

async function timeAccess(request: Request, id: string) {
  const writing = request.method === "POST";
  const invite = request.headers.get("x-plan-invite");
  const missing = () => publicApiError("This invite is unavailable.", "NOT_FOUND", 404);
  if (!isPlanId(id)) return missing();
  let hostToken: string | undefined;
  let voter = "";
  let hostId: string | undefined;
  if (invite !== null) {
    if (!isClassicPlanInviteToken(invite)) return missing();
    const resolved = await resolveClassicInvitePlan(invite);
    if ("response" in resolved) return resolved.response;
    if (resolved.planId !== id) return missing();
    if (writing || request.headers.has("authorization")) {
      const caller = await inviteRsvpAccount(request);
      if ("response" in caller) return caller.response;
      voter = caller.account.userId;
    }
  } else {
    const member = await planSeatToken(request, id, null, { read: !writing });
    if ("response" in member) return member.response;
    if (member.identity?.role !== "host" || !member.token) return forbidden();
    hostToken = member.token;
    hostId = member.identity.memberId;
  }
  return { hostToken, hostId, voter, invite: invite?.trim().toLowerCase(), writing };
}

async function startVote(id: string, starts: string[], now: number, revision: number, startTime: number, invite: string) {
  if (polls.has(id) || startTime <= now) return closed();
  const [shortlist, replies] = await Promise.all([readPlanShortlist(id), rsvpStore().summarize(id).catch(() => null)]);
  if (shortlist.status !== "missing" || !replies || polls.size >= 1000) return unavailable();
  if (replies.guests.length) return publicApiError("Guests have already replied. Edit the Plan time instead.", "CONFLICT", 409);
  if (polls.has(id)) return closed();
  const vote: TimeVote = {
    kind: "open", starts, votes: new Map(), startTime, revision, invite,
    expires: Math.min(now + PLAN_SHORTLIST_TTL_MS, Math.max(...starts.map(Date.parse))),
  };
  polls.set(id, vote);
  return vote;
}

async function confirmTime(plan: PlanDTO, hostToken: string, current: TimeVote, chosen: string) {
  const { id } = plan;
  const { revision, startTime, invite } = current;
  polls.set(id, { kind: "saving", revision, startTime, invite, expires: current.expires });
  try {
    const result = await planStore().update(id, hostToken, {
      editDetails: { title: plan.title, startTime: chosen, note: plan.note },
    });
    if (!result.ok) return result.error === "forbidden" ? forbidden() : unavailable();
    polls.set(id, { kind: "confirmed", revision, invite, startTime: Date.parse(chosen), expires: Date.parse(chosen) });
    if (Date.parse(chosen) !== startTime) deferPlanEditNotice(id);
    return jsonNoStore({ startTime: chosen, confirmed: true, poll: null });
  } finally {
    if (polls.get(id)?.kind === "saving") polls.set(id, current);
  }
}

function currentVote(id: string, revision: number, startTime: number, now: number, invite: string) {
  for (const [key, vote] of polls) if (vote.expires <= now && vote.kind !== "saving") polls.delete(key);
  const cached = polls.get(id);
  if (cached && cached.kind !== "saving" && (cached.revision !== revision || cached.startTime !== startTime || cached.invite !== invite)) polls.delete(id);
  return polls.get(id);
}

type Access = Exclude<Awaited<ReturnType<typeof timeAccess>>, Response>;
type Action = { kind: "read" } | { kind: "start"; starts: string[] }
  | { kind: "vote" | "withdraw" | "confirm"; index: number; choice: string };

async function timeAction(request: Request, access: Access): Promise<Action | Response> {
  if (!access.writing) return { kind: "read" };
  const body = await request.json().catch(() => null);
  if (access.hostToken && body?.starts) {
    const starts = startOptions(body.starts, Date.now());
    return starts ? { kind: "start", starts } : publicApiError("Pick different future times in London.", "INVALID_REQUEST", 400);
  }
  if (!access.hostToken && body?.vote === undefined && body?.withdraw === undefined) return forbidden();
  const kind = access.hostToken ? "confirm" : body?.withdraw !== undefined ? "withdraw" : "vote";
  const index = readPollOptionIndex(body?.[kind], PLAN_SHORTLIST_MAX);
  const choice = body?.choice;
  if (index === null || typeof choice !== "string" || !Number.isFinite(Date.parse(choice)) ||
    new Date(choice).toISOString() !== choice) return closed();
  return { kind, index, choice };
}

async function memoryVote(id: string, { writing, hostToken, voter, invite }: Access, action: Action) {
  const lookup = await planStateResult(id);
  if (!lookup.ok) return unavailable();
  if (!lookup.plan) return publicApiError("This invite is unavailable.", "NOT_FOUND", 404);
  const { plan, stops } = lookup.plan;
  const startTime = Date.parse(plan.startTime);
  const revision = Number(plan.routeRevision ?? 1);
  const now = Date.now();
  const link = await planInviteToken(id);
  if (!link.ok || !link.inviteToken) return unavailable();
  if (invite && invite !== link.inviteToken) return publicApiError("This invite is unavailable.", "NOT_FOUND", 404);
  const current = currentVote(id, revision, startTime, now, link.inviteToken);
  if (current?.kind === "saving") return writing ? closed() : unavailable();
  const active = !isPlanTerminal(plan.status) && !lookup.plan.ending && stops.length > 0;
  const view = (vote?: TimeVote) => jsonNoStore({
    startTime: plan.startTime, confirmed: vote?.kind === "confirmed",
    poll: vote?.kind === "open" ? pollResults("When can you make it?", vote.starts, vote.votes, voter) : null,
  });
  if (action.kind === "read") return view(active ? current : undefined);
  if (!active) return closed();
  if (action.kind === "start") {
    const result = await startVote(id, action.starts, now, revision, startTime, link.inviteToken);
    return result instanceof Response ? result : view(result);
  }
  const { index, choice } = action;
  if (current?.kind !== "open" || current.starts[index] !== choice) return closed();
  if (action.kind === "withdraw") {
    if (current.votes.get(voter) !== index) return closed();
    current.votes.delete(voter);
    return view(current);
  }
  if (Date.parse(choice) <= now) return closed();
  if (hostToken) return confirmTime(plan, hostToken, current, choice);
  if (!current.votes.has(voter) && current.votes.size >= RSVP_PLAN_CEILING) return closed();
  current.votes.set(voter, index);
  return view(current);
}

const storedResult = z.object({
  status: z.literal("ok"),
  startTime: z.string(),
  confirmed: z.boolean(),
  changed: z.boolean(),
  starts: z.array(z.string()).min(POLL_MIN_OPTIONS).max(PLAN_SHORTLIST_MAX).nullable(),
  counts: z.array(z.number().int().nonnegative()),
  mine: z.number().int().nonnegative().nullable(),
});

async function durableVote(id: string, access: Access, action: Action) {
  const { data, error } = await requireSupabaseAdmin().rpc("plan_time_vote_atomic", {
    p_plan_id: id,
    p_host_id: access.hostId ?? null,
    p_host_hash: access.hostToken ? hashPlanMemberToken(access.hostToken.trim()) : null,
    p_invite_token: access.invite ?? null,
    p_account_id: access.voter || null,
    p_action: action.kind,
    p_starts: action.kind === "start" ? action.starts : null,
    p_index: "index" in action ? action.index : null,
    p_choice: "choice" in action ? action.choice : null,
  });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) return unavailable();
  if (data.status === "missing") return publicApiError("This invite is unavailable.", "NOT_FOUND", 404);
  if (data.status === "forbidden") return forbidden();
  if (data.status === "closed") return closed();
  const { startTime, changed, confirmed, starts, counts, mine } = storedResult.parse(data);
  if ((starts?.length ?? 0) !== counts.length || (mine !== null && mine >= counts.length)) return unavailable();
  const poll = starts && {
    question: "When can you make it?",
    options: starts.map((iso, index) => ({ index, label: new Date(iso).toISOString(), votes: counts[index]! })),
    viewerOptionIndex: mine,
    totalVotes: counts.reduce((total, n) => total + n, 0),
  };
  if (changed && action.kind === "confirm") deferPlanEditNotice(id);
  return jsonNoStore({ startTime: new Date(startTime).toISOString(), confirmed, poll });
}

export async function planTimeVote(request: Request, id: string): Promise<Response> {
  try {
    const access = await timeAccess(request, id);
    if (access instanceof Response) return access;
    const action = await timeAction(request, access);
    if (action instanceof Response) return action;
    return await selectStore(memoryVote, durableVote)(id, access, action);
  } catch {
    return unavailable();
  }
}
