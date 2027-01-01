// Create a Round (GH #26, PRD § The Spill — The Round is the group crawl that
// builds itself live).
//   POST { title?, handle } → 201 { round, members, stops }   (RoundState)
//
// Identity: prefer a verified Supabase Auth JWT when present — if the auth user
// has a linked profile, that handle is the actor (body handle is not trusted
// alone). When auth is absent / unconfigured / unlinked, the self-asserted
// handle still works (demo path), same as messages. The creator is the first
// member of their own Round. Store choice is the usual seam: Supabase when
// configured, process-memory otherwise. Writes are rate-limited per handle +
// hashed IP, like the app's other write routes.

import { publicApiError, publicApiErrorFromStatus } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { clientRequestRowId } from "@/lib/clientRequestKey.server";
import { resolveMessageHandle } from "@/lib/messageAuth";
import { isLimited } from "@/lib/pintDrops";
import { gateHandleAction } from "@/lib/profileOwnership";
import { roundsStore } from "@/lib/roundsStore";
import { projectRoundView } from "@/lib/roundView.server";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";
import { readString } from "@/lib/textClean";
import { isTrustedSigningKeyUnavailableError } from "@/lib/trustedSigningKey.server";

assertServerEnv();

export async function POST(request: Request): Promise<Response> {
  const addressKey = `round-create-ip:${hashIp(clientIp(request))}`;
  if (await isLimited(addressKey, addressKey, 120, 60_000)) return publicApiError("Too many rounds. Wait a minute.", "RATE_LIMITED", 429, { retryable: true });
  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const handle = await resolveMessageHandle(request, readString(body.handle) ?? "");
  if (!handle) return publicApiError("Add a handle to start a round.", "INVALID_REQUEST", 400);

  const ownership = await gateHandleAction(request, handle);
  if (!ownership.allowed) {
    return publicApiErrorFromStatus(ownership.error, ownership.status);
  }

  const key = `round-create:${handle}:${hashIp(clientIp(request))}`;
  if (await isLimited(key, key)) {
    return publicApiError("Too many rounds. Wait a minute.", "RATE_LIMITED", 429, { retryable: true });
  }

  // A retried start resends its first key, so a lost answer and a second tap
  // reach the Round the first tap started instead of minting another.
  let id: string | undefined;
  try {
    id = clientRequestRowId("round", handle, body.clientRequestId) ?? undefined;
  } catch (err) {
    if (!isTrustedSigningKeyUnavailableError(err)) throw err;
    return publicApiErrorFromStatus("Couldn't start the round. Try again.", 503);
  }
  const result = await roundsStore().create({ title: body.title, createdByHandle: handle, id });
  if (!result.ok) {
    if (result.error === "conflict") {
      return publicApiError("You already started that round with other details.", "IDEMPOTENCY_CONFLICT", 409);
    }
    // A store failure is a degraded dependency (503, fail-soft), not a bug (500)
    // — the house contract every other write route uses (see pint-drops).
    const status = result.error === "invalid" ? 400 : 503;
    return publicApiErrorFromStatus("Couldn't start the round.", status);
  }
  return jsonNoStore(await projectRoundView(request, result.state), {
    status: result.created ? 201 : 200,
  });
}
