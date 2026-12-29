import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { jsonNoStore } from "@/lib/apiResponses";
import { publicApiError } from "@/lib/apiError";
import { isPlanId } from "@/lib/plan";
import { planSeatToken } from "@/lib/planSeatAccount.server";
import { planPresentationStore } from "@/lib/planPresentationStore";
import type { PlanPresentationResult } from "@/lib/planPresentation";
import { isLimited } from "@/lib/pintDrops";
import { clientIp, hashIp } from "@/lib/supabase";

type Context = { params: Promise<{ id: string }> };

function answer(result: PlanPresentationResult): Response {
  if (result.ok) return jsonNoStore(result);
  const status = { invalid: 400, forbidden: 403, conflict: 409, error: 503 }[result.error];
  const message = {
    invalid: "Choose a valid mystery setting.", forbidden: "This Plan session cannot use that setting.",
    conflict: "The route changed. Refresh the Plan before changing its setting.", error: "Mystery settings are temporarily unavailable.",
  }[result.error];
  return publicApiError(message, `PLAN_PRESENTATION_${result.error.toUpperCase()}`, status, { retryable: result.error === "error" || result.error === "conflict" });
}

export async function GET(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  const seat = await planSeatToken(request, id, undefined, { read: true, accountless: "presentation-read" });
  if ("response" in seat) return seat.response;
  return answer(await planPresentationStore.read(id, seat.token));
}

export async function PUT(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  if (!isPlanId(id)) return answer({ ok: false, error: "invalid" });
  const limiterKey = `plan-presentation:${id}:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey)) return publicApiError("Too many changes. Try again shortly.", "PLAN_PRESENTATION_RATE_LIMITED", 429, { retryable: true });
  let row: Record<string, unknown>;
  try {
    row = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return answer({ ok: false, error: "invalid" });
  }
  if (typeof row.mysteryEnabled !== "boolean" || typeof row.expectedRouteRevision !== "number") return answer({ ok: false, error: "invalid" });
  const seat = await planSeatToken(request, id, row.memberToken);
  if ("response" in seat) return seat.response;
  return answer(await planPresentationStore.set(id, seat.token, {
    mysteryEnabled: row.mysteryEnabled, expectedRouteRevision: row.expectedRouteRevision,
  }));
}
