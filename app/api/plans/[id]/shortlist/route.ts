import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { isPlanId } from "@/lib/plan";
import { deferPlanEditNotice } from "@/lib/planCrewAlerts.server";
import { planSeatToken } from "@/lib/planSeatAccount.server";
import { shortlistMutationResponse, shortlistWriteGate } from "@/lib/planShortlistHttp.server";
import { mutatePlanShortlist, readPlanShortlist } from "@/lib/planShortlistStore";
import { planTimeVote } from "@/lib/planTimeVote.server";
import { planStateResult } from "@/lib/planStore";

type Context = { params: Promise<{ id: string }> };

async function requireOrganiser(request: Request, { params }: Context, read: boolean) {
  const { id } = await params;
  if (!isPlanId(id)) return { response: shortlistMutationResponse({ status: "missing" }) };
  const member = await planSeatToken(request, id, null, { read });
  if ("response" in member) return { response: member.response };
  if (member.identity?.role !== "host") return { response: shortlistMutationResponse({ status: "forbidden" }) };
  return { id, hostId: member.identity.memberId };
}

export async function GET(request: Request, context: Context): Promise<Response> {
  if (new URL(request.url).searchParams.get("times") === "1") return planTimeVote(request, (await context.params).id);
  const organiser = await requireOrganiser(request, context, true);
  if (organiser.response) return organiser.response;
  const [result, plan] = await Promise.all([readPlanShortlist(organiser.id), planStateResult(organiser.id)]);
  if (!plan.ok) return shortlistMutationResponse({ status: "unavailable" });
  if (result.status === "found" && result.organiserId !== organiser.hostId) {
    return shortlistMutationResponse({ status: "forbidden" });
  }
  return result.status === "found"
    ? jsonNoStore({
      shortlist: result.view,
      token: result.inviteToken,
      title: plan.plan?.plan.title,
      budgetLimitPence: plan.plan?.context?.budgetLimitPence ?? null,
      expired: result.expired,
    })
    : shortlistMutationResponse({ status: result.status });
}

export async function POST(request: Request, context: Context): Promise<Response> {
  const times = new URL(request.url).searchParams.get("times") === "1";
  const refusal = await shortlistWriteGate(request, times && request.headers.has("x-plan-invite") ? "vote" : "confirm");
  if (refusal) return refusal;
  if (times) return planTimeVote(request, (await context.params).id);
  const organiser = await requireOrganiser(request, context, false);
  if (organiser.response) return organiser.response;
  const body = await request.json().catch(() => null);
  const start = typeof body?.startTime === "string" ? Date.parse(body.startTime) : NaN;
  if (typeof body?.venueId !== "string" || body.venueId.length > 120 || !Number.isFinite(start)) {
    return publicApiError("Choose a shortlisted pub and a future time.", "INVALID_REQUEST", 400);
  }
  const before = await planStateResult(organiser.id);
  if (!before.ok) return shortlistMutationResponse({ status: "unavailable" });
  const result = await mutatePlanShortlist(organiser.id, {
    kind: "confirm", venueId: body.venueId, startTime: new Date(start).toISOString(), hostId: organiser.hostId,
  });
  if (result.status === "saved" && before.plan &&
    (before.plan.stops[0]?.venueId !== body.venueId || Date.parse(before.plan.plan.startTime) !== start)) {
    deferPlanEditNotice(organiser.id);
  }
  return shortlistMutationResponse(result);
}
