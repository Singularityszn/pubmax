import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { resolveClassicInvitePlan } from "@/lib/planInviteResolve";
import { shortlistMutationResponse, shortlistWriteGate } from "@/lib/planShortlistHttp.server";
import { mutatePlanShortlist, readPlanShortlist } from "@/lib/planShortlistStore";
import { inviteRsvpAccount } from "@/lib/planInviteRsvpAccount.server";

type Context = { params: Promise<{ token: string }> };

export async function GET(request: Request, { params }: Context): Promise<Response> {
  const token = (await params).token.toLowerCase();
  const invite = await resolveClassicInvitePlan(token);
  if ("response" in invite) return invite.response;
  const caller = await inviteRsvpAccount(request);
  if ("response" in caller) return caller.response;
  const result = await readPlanShortlist(invite.planId, token, caller.account.submitterHash);
  if (result.status !== "found") return shortlistMutationResponse({ status: result.status });
  if (result.expired) return shortlistMutationResponse({ status: "expired" });
  return jsonNoStore({ shortlist: result.view });
}

export async function POST(request: Request, { params }: Context): Promise<Response> {
  const refusal = await shortlistWriteGate(request, "vote");
  if (refusal) return refusal;
  const token = (await params).token.toLowerCase();
  const invite = await resolveClassicInvitePlan(token);
  if ("response" in invite) return invite.response;
  const caller = await inviteRsvpAccount(request);
  if ("response" in caller) return caller.response;
  if (invite.over) return publicApiError("This night is over, so replies are closed.", "PLAN_CLOSED", 409, { retryable: false });
  const body = await request.json().catch(() => null);
  if (typeof body?.venueId !== "string" || body.venueId.length > 120) {
    return publicApiError("Choose one of the shortlisted pubs.", "INVALID_REQUEST", 400);
  }
  return shortlistMutationResponse(await mutatePlanShortlist(invite.planId, {
    kind: "vote", venueId: body.venueId, voterHash: caller.account.submitterHash, token,
  }));
}
