import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { socialFreezeResponse } from "@/lib/opsFreeze";
import { isLimited } from "@/lib/pintDrops";
import { inviteRsvpAccount } from "@/lib/planInviteRsvpAccount.server";
import { resolveClassicInvitePlan } from "@/lib/planInviteResolve";
import { UnknownPlanError, reactionStore } from "@/lib/planInviteRsvpStore";
import { isReactionKey } from "@/lib/reactions";
import { clientIp, hashActor, hashIp } from "@/lib/supabase";

const REACTION_LIMIT = 40;
const REACTION_WINDOW_MS = 60_000;
const REACTION_IP_LIMIT = 60;
const REACTION_TOKEN_LIMIT = REACTION_LIMIT * 4;
const REACTION_READ_IP_LIMIT = 120;

function tooMany(): Response {
  return publicApiError("Too many reactions, slow down.", "RATE_LIMITED", 429, { retryable: true });
}

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const readKey = `invite-reaction-read:${hashIp(clientIp(request))}`;
  if (await isLimited(readKey, readKey, REACTION_READ_IP_LIMIT, REACTION_WINDOW_MS, { read: true })) return tooMany();

  const { token } = await params;
  const resolved = await resolveClassicInvitePlan(token);
  if ("response" in resolved) return resolved.response;

  const caller = await inviteRsvpAccount(request);
  if ("response" in caller) return caller.response;

  try {
    const summary = await reactionStore().summarize(resolved.planId, caller.account.submitterHash);
    return jsonNoStore({ summary }, { status: 200 });
  } catch (err) {
    console.error("[invite-reactions] GET failed:", err instanceof Error ? err.stack || err.message : err);
    return publicApiError("Reactions are unavailable.", "UNAVAILABLE", 503, { retryable: true });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const frozen = socialFreezeResponse();
  if (frozen) return frozen;

  const ipKey = `invite-reaction-ip:${hashIp(clientIp(request))}`;
  if (await isLimited(ipKey, ipKey, REACTION_IP_LIMIT, REACTION_WINDOW_MS)) return tooMany();

  const { token } = await params;
  const resolved = await resolveClassicInvitePlan(token);
  if ("response" in resolved) return resolved.response;

  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const reaction = body.reaction;
  if (!isReactionKey(reaction)) return publicApiError("Unknown reaction.", "INVALID_REQUEST", 400);

  const caller = await inviteRsvpAccount(request);
  if ("response" in caller) return caller.response;
  const submitterHash = caller.account.submitterHash;
  const tokenHash = hashActor(token);
  if (
    (await isLimited(`invite-reaction:${submitterHash}`, `invite-reaction:${submitterHash}`, REACTION_LIMIT, REACTION_WINDOW_MS)) ||
    (await isLimited(`invite-reaction-token:${tokenHash}`, `invite-reaction-token:${tokenHash}`, REACTION_TOKEN_LIMIT, REACTION_WINDOW_MS))
  ) {
    return tooMany();
  }

  try {
    const summary = await reactionStore().toggle(resolved.planId, submitterHash, reaction);
    return jsonNoStore({ summary }, { status: 200 });
  } catch (err) {
    if (err instanceof UnknownPlanError) {
      return publicApiError("This invite link isn't valid.", "NOT_FOUND", 404);
    }
    console.error("[invite-reactions] POST failed:", err instanceof Error ? err.stack || err.message : err);
    return publicApiError("Reactions are unavailable.", "UNAVAILABLE", 503, { retryable: true });
  }
}
