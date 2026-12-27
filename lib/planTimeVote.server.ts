import "server-only";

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
import { planStateResult, planStore } from "@/lib/planStore";
import { isPlanTerminal } from "@/lib/planTerminal";

type TimeVote = {
  expires: number;
  startTime: number;
  revision: number;
} & (
  | { kind: "open"; starts: string[]; votes: Map<string, number> }
  | { kind: "saving" | "confirmed" }
);

// One route owns both sides. Only the chosen Plan time survives a process restart.
const polls = new Map<string, TimeVote>();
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
  if (invite !== null) {
    if (!isClassicPlanInviteToken(invite)) return missing();
    const resolved = await resolveClassicInvitePlan(invite);
    if ("response" in resolved) return resolved.response;
    if (resolved.planId !== id) return missing();
    if (writing || request.headers.has("authorization")) {
      const caller = await inviteRsvpAccount(request);
      if ("response" in caller) return caller.response;
      voter = caller.account.submitterHash;
    }
  } else {
    const member = await planSeatToken(request, id, null, { read: !writing });
    if ("response" in member) return member.response;
    if (member.identity?.role !== "host" || !member.token) return forbidden();
    hostToken = member.token;
  }
  return { hostToken, voter, writing };
}

async function startVote(id: string, raw: unknown, now: number, revision: number, startTime: number) {
  const starts = startOptions(raw, now);
  if (!starts) return publicApiError("Pick different future times in London.", "INVALID_REQUEST", 400);
  if (polls.has(id) || startTime <= now) return closed();
  const [shortlist, replies] = await Promise.all([readPlanShortlist(id), rsvpStore().summarize(id).catch(() => null)]);
  if (shortlist.status !== "missing" || !replies || polls.size >= 1000) return unavailable();
  if (replies.guests.length) return publicApiError("Guests have already replied. Edit the Plan time instead.", "CONFLICT", 409);
  if (polls.has(id)) return closed();
  const vote: TimeVote = {
    kind: "open", starts, votes: new Map(), startTime, revision,
    expires: Math.min(now + PLAN_SHORTLIST_TTL_MS, Math.max(...starts.map(Date.parse))),
  };
  polls.set(id, vote);
  return vote;
}

async function confirmTime(plan: PlanDTO, hostToken: string, current: TimeVote, chosen: string) {
  const { id } = plan;
  const { revision, startTime } = current;
  polls.set(id, { kind: "saving", revision, startTime, expires: current.expires });
  try {
    const result = await planStore().update(id, hostToken, {
      editDetails: { title: plan.title, startTime: chosen, note: plan.note },
    });
    if (!result.ok) return result.error === "forbidden" ? forbidden() : unavailable();
    polls.set(id, { kind: "confirmed", revision, startTime: Date.parse(chosen), expires: Date.parse(chosen) });
    if (Date.parse(chosen) !== startTime) deferPlanEditNotice(id);
    return jsonNoStore({ startTime: chosen, confirmed: true, poll: null });
  } finally {
    if (polls.get(id)?.kind === "saving") polls.set(id, current);
  }
}

function currentVote(id: string, revision: number, startTime: number, now: number) {
  for (const [key, vote] of polls) if (vote.expires <= now && vote.kind !== "saving") polls.delete(key);
  const cached = polls.get(id);
  if (cached && cached.kind !== "saving" && (cached.revision !== revision || cached.startTime !== startTime)) polls.delete(id);
  return polls.get(id);
}

export async function planTimeVote(request: Request, id: string): Promise<Response> {
  const access = await timeAccess(request, id);
  if (access instanceof Response) return access;
  const { writing, hostToken, voter } = access;
  const body = writing ? await request.json().catch(() => null) : null;
  const lookup = await planStateResult(id);
  if (!lookup.ok) return unavailable();
  if (!lookup.plan) return publicApiError("This invite is unavailable.", "NOT_FOUND", 404);
  const { plan, stops } = lookup.plan;
  const startTime = Date.parse(plan.startTime);
  const revision = Number(plan.routeRevision ?? 1);
  const now = Date.now();
  const current = currentVote(id, revision, startTime, now);
  if (current?.kind === "saving") return writing ? closed() : unavailable();
  const active = !isPlanTerminal(plan.status) && !lookup.plan.ending && stops.length > 0;
  const view = (vote?: TimeVote) => jsonNoStore({
    startTime: plan.startTime, confirmed: vote?.kind === "confirmed",
    poll: vote?.kind === "open" ? pollResults("When can you make it?", vote.starts, vote.votes, voter) : null,
  });
  if (!writing) return view(active ? current : undefined);
  if (!active) return closed();
  if (hostToken && body?.starts) {
    const result = await startVote(id, body.starts, now, revision, startTime);
    return result instanceof Response ? result : view(result);
  }
  if (!hostToken && body?.vote === undefined) return forbidden();
  if (current?.kind !== "open") return closed();
  const index = readPollOptionIndex(hostToken ? body?.confirm : body?.vote, current.starts.length);
  if (index === null || current.starts[index] !== body?.choice || Date.parse(current.starts[index]!) <= now) return closed();
  if (!hostToken) {
    if (!current.votes.has(voter) && current.votes.size >= RSVP_PLAN_CEILING) return closed();
    current.votes.set(voter, index);
    return view(current);
  }
  return confirmTime(plan, hostToken, current, current.starts[index]!);
}
