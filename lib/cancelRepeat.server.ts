import "server-only";

import { z } from "zod";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { hasMemoryPlanCard } from "@/lib/messagesStore";
import { isClassicPlanInviteToken } from "@/lib/planCrewInviteUrl";
import { hasMemoryInviteReplies } from "@/lib/planInviteRsvpStore";
import { planSeatToken } from "@/lib/planSeatAccount.server";
import { readPlanShortlist } from "@/lib/planShortlistStore";
import { hashPlanMemberToken, memoryPlanHostUserId, planInviteToken, planStateResult, planStore } from "@/lib/planStore";
import { hasMemoryTimePoll } from "@/lib/planTimeVote.server";
import { matchesRepeat } from "@/lib/repeatPlanCheck";
import { selectStore } from "@/lib/storeBackend";
import { requireSupabaseAdmin } from "@/lib/supabase";

const input = z.strictObject({
  cancelRepeat: z.strictObject({
    title: z.string().min(1).max(200),
    startTime: z.iso.datetime({ offset: true }),
    venueIds: z.array(z.string().min(1).max(200)).min(1).max(32),
    inviteToken: z.string().refine(isClassicPlanInviteToken),
  }),
});

type Cancel = {
  id: string;
  member: string;
  token: string;
  expected: z.infer<typeof input>["cancelRepeat"];
};

async function memoryCancel({ id, token, expected }: Cancel) {
  const [shortlist, invite, state] = await Promise.all([readPlanShortlist(id), planInviteToken(id), planStateResult(id)]);
  if (!invite.ok || !state.ok || shortlist.status === "unavailable") throw new Error("Plan unavailable");
  const current = state.plan;
  if (!current || !memoryPlanHostUserId(id)) return "forbidden";
  if (current.plan.status === "abandoned") return "ok";
  if (shortlist.status !== "missing" || hasMemoryTimePoll(id) || hasMemoryInviteReplies(id) || hasMemoryPlanCard(id)
    || current.crew.length !== 1 || current.plan.title !== expected.title || invite.inviteToken !== expected.inviteToken
    || !matchesRepeat(current, id, expected)) return "conflict";
  return (await planStore().update(id, token, { status: "abandoned" })).ok ? "ok" : "conflict";
}

async function durableCancel({ id, member, token, expected }: Cancel) {
  const { data, error } = await requireSupabaseAdmin().rpc("cancel_repeat_plan", {
    p_plan_id: id, p_host_id: member, p_token_hash: hashPlanMemberToken(token.trim()),
    p_title: expected.title, p_start: expected.startTime, p_venues: expected.venueIds, p_invite_token: expected.inviteToken,
  });
  if (error) throw error;
  return data;
}

export async function cancelRepeat(request: Request, id: string, body: unknown) {
  const parsed = input.safeParse(body);
  if (!parsed.success) return publicApiError("Check this Plan before cancelling.", "INVALID_REQUEST", 400);
  const seat = await planSeatToken(request, id, null);
  if ("response" in seat) return seat.response;
  const refused = () => publicApiError("Only the host can cancel this Plan.", "FORBIDDEN", 403);
  if (!seat.token || seat.identity?.role !== "host") return refused();
  try {
    const result = await selectStore(memoryCancel, durableCancel)({
      id, member: seat.identity.memberId, token: seat.token, expected: parsed.data.cancelRepeat,
    });
    if (result === "forbidden") return refused();
    if (result === "ok") return jsonNoStore({ cancelled: true });
    return publicApiError("This Plan has changed or has guests. Open the Plan to manage it.", "CONFLICT", 409);
  } catch {
    return publicApiError("We couldn't check this plan. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
}
