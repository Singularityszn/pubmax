// A Plan's cover photo.
//
//   GET                     -> the JPEG, for a member seat or the current invite link
//   GET ?meta=1             -> 200 { available, coverId, canEdit }
//   POST multipart { photo } -> 200 { available, coverId, canEdit }   (host)
//   DELETE                  -> 200 { available, coverId: null, canEdit } (host)

import { jsonNoStore } from "@/lib/apiResponses";
import { publicApiError } from "@/lib/apiError";
import { boundedFormData, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { isLimited } from "@/lib/pintDrops";
import { PLAN_COVER_FIELD, type PlanCoverFailure, type PlanCoverResult } from "@/lib/planCover";
import { readPlanCover, readPlanCoverBytes, removePlanCover, setPlanCover } from "@/lib/planCoverStore";
import { planSeatToken } from "@/lib/planSeatAccount.server";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";
import { UPLOAD_FIELDS_ALLOWANCE_BYTES, UPLOAD_PHOTO_MAX_BYTES, UPLOAD_PHOTO_MAX_LABEL } from "@/lib/uploadBodyLimit";
import { withPlanRequestReads } from "@/lib/planRequestReads.server";

assertServerEnv();

export const maxDuration = 15;

type Context = { params: Promise<{ id: string }> };

const STATUS: Record<PlanCoverFailure, number> = { invalid: 400, forbidden: 403, not_found: 404, unavailable: 503, error: 503 };
const MESSAGE: Record<PlanCoverFailure, string> = {
  invalid: "Choose a JPEG, PNG or WebP photo for the cover.",
  forbidden: "This Plan session cannot use that cover.",
  not_found: "This Plan has no cover photo.",
  unavailable: "Cover photos are not switched on yet.",
  error: "Cover photos are temporarily unavailable.",
};

function refuse(error: PlanCoverFailure, message?: string): Response {
  return publicApiError(message ?? MESSAGE[error], `PLAN_COVER_${error.toUpperCase()}`, STATUS[error], { retryable: error === "error" });
}

function answer(result: PlanCoverResult): Response {
  if (!result.ok) return refuse(result.error, result.message);
  const { available, coverId, canEdit } = result;
  return jsonNoStore({ available, coverId, canEdit });
}

async function limited(request: Request, id: string): Promise<boolean> {
  const key = `plan-cover:${id}:${hashIp(clientIp(request))}`;
  return isLimited(key, key);
}

export const GET = withPlanRequestReads(async (request: Request, context: Context): Promise<Response> => {
  const { id } = await context.params;
  const query = new URL(request.url).searchParams;
  const seat = await planSeatToken(request, id, undefined, { read: true });
  if ("response" in seat) return seat.response;
  const reader = { memberToken: seat.token, inviteToken: query.get("invite") };
  if (query.has("meta")) return answer(await readPlanCover(id, reader));
  const cover = await readPlanCoverBytes(id, reader);
  if (!cover.ok) return refuse(cover.error);
  const etag = `"${cover.coverId}"`;
  const headers = { "Cache-Control": "private, no-cache", ETag: etag, "X-Content-Type-Options": "nosniff" };
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(cover.bytes), { headers: { ...headers, "Content-Type": "image/jpeg" } });
});

export async function POST(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  if (await limited(request, id)) return publicApiError("Too many changes. Try again shortly.", "PLAN_COVER_RATE_LIMITED", 429, { retryable: true });
  let form: FormData;
  try {
    form = await boundedFormData(request, UPLOAD_PHOTO_MAX_BYTES + UPLOAD_FIELDS_ALLOWANCE_BYTES);
  } catch (error) {
    return error instanceof RequestBodyTooLargeError
      ? publicApiError(`Cover photo must be ${UPLOAD_PHOTO_MAX_LABEL} or smaller.`, "PLAN_COVER_TOO_LARGE", 413)
      : refuse("invalid");
  }
  const seat = await planSeatToken(request, id, form.get("memberToken"));
  if ("response" in seat) return seat.response;
  return answer(await setPlanCover(id, seat.token, form.get(PLAN_COVER_FIELD)));
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  if (await limited(request, id)) return publicApiError("Too many changes. Try again shortly.", "PLAN_COVER_RATE_LIMITED", 429, { retryable: true });
  const seat = await planSeatToken(request, id, undefined);
  if ("response" in seat) return seat.response;
  return answer(await removePlanCover(id, seat.token));
}
