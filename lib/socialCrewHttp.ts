import "server-only";

import { publicApiError } from "@/lib/apiError";
import { boundedJson } from "@/lib/boundedRequest.server";
import { crawlMeetingClosure } from "@/lib/crawlMeetingPlace";
import { isLimited } from "@/lib/pintDrops";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { CLASSIC_PLAN_INVITE_TOKEN_PATTERN } from "@/lib/planCrewInviteUrl";
import { SOCIAL_CREW_HOST_CAPABILITY_HEADER, type SocialCrewPreviewDTO } from "@/lib/socialCrew";
import { isCrewId } from "@/lib/socialCrewId";
import { SocialCrewStoreError } from "@/lib/socialCrewStore";
import type { SocialPostActor } from "@/lib/socialPostStore";
import { hashActor } from "@/lib/supabase";

const SOCIAL_CREW_BODY_MAX_BYTES = 8 * 1024;
const SOCIAL_CREW_WRITE_LIMIT = 30;
const SOCIAL_CREW_WRITE_WINDOW_MS = 60_000;

type SocialCrewActorResult =
  | { ok: true; actor: SocialPostActor }
  | { ok: false; response: Response };

type SocialCrewBodyResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; response: Response };

export function socialCrewPrivateJson(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "private, no-store");
  return Response.json(body, { ...init, headers });
}

/** Public preview contains only current, listed meeting data. */
export function socialCrewPublicJson(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "no-store");
  return Response.json(body, { ...init, headers });
}

export function socialCrewPublicNotFoundResponse(): Response {
  return publicApiError("Social Crew not found.", "SOCIAL_CREW_NOT_FOUND", 404, {
    headers: { "Cache-Control": "no-store" },
  });
}

export function socialCrewPublicUnavailableResponse(): Response {
  return publicApiError("Social Crew is unavailable right now.", "SOCIAL_CREW_UNAVAILABLE", 503, {
    retryable: true,
    headers: { "Cache-Control": "no-store" },
  });
}

export function socialCrewInvalidResponse(): Response {
  return publicApiError("Social Crew request is not valid.", "INVALID_SOCIAL_CREW_REQUEST", 422, { headers: { "Cache-Control": "private, no-store" } });
}

export function socialCrewHouseError(
  message: string,
  code: string,
  status: 403 | 422,
): Response {
  return publicApiError(message, code, status, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

export function socialCrewNotFoundResponse(): Response {
  return publicApiError("Social Crew not found.", "SOCIAL_CREW_NOT_FOUND", 404, { headers: { "Cache-Control": "private, no-store" } });
}

export function socialCrewUnavailableResponse(): Response {
  return publicApiError("Social Crew is unavailable right now.", "SOCIAL_CREW_UNAVAILABLE", 503, {
    retryable: true,
    headers: { "Cache-Control": "private, no-store" },
  });
}

function accessError(
  access: Exclude<Awaited<ReturnType<typeof requireVerifiedSocialActor>>, { ok: true }>,
): Response {
  return publicApiError(access.error, access.code, access.status, {
    retryable: access.retryable === true,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function socialCrewActor(
  access: Awaited<ReturnType<typeof requireVerifiedSocialActor>>,
  write = false,
): Promise<SocialCrewActorResult> {
  if (!access.ok) return { ok: false, response: accessError(access) };
  if (!write) return { ok: true, actor: access.actor };

  const key = `social-crew:${hashActor(access.actor.profileId)}`;
  try {
    if (await isLimited(
      key,
      key,
      SOCIAL_CREW_WRITE_LIMIT,
      SOCIAL_CREW_WRITE_WINDOW_MS,
    )) {
      return {
        ok: false,
        response: publicApiError("Too many Social Crew changes. Slow down.", "SOCIAL_CREW_RATE_LIMITED", 429, {
          retryable: true,
          headers: { "Cache-Control": "private, no-store" },
        }),
      };
    }
  } catch {
    return { ok: false, response: socialCrewUnavailableResponse() };
  }
  return { ok: true, actor: access.actor };
}

export async function socialCrewBody(
  request: Request,
  allowEmpty = false,
): Promise<SocialCrewBodyResult> {
  if (request.body === null) {
    return allowEmpty
      ? { ok: true, body: {} }
      : { ok: false, response: socialCrewInvalidResponse() };
  }
  try {
    const value = await boundedJson(request, SOCIAL_CREW_BODY_MAX_BYTES);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return { ok: false, response: socialCrewInvalidResponse() };
    }
    return { ok: true, body: value as Record<string, unknown> };
  } catch {
    return { ok: false, response: socialCrewInvalidResponse() };
  }
}

export function socialCrewExactKeys(
  body: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const expected = new Set(keys);
  return Object.keys(body).length === expected.size &&
    Object.keys(body).every((key) => expected.has(key));
}

export function socialCrewEmptyBody(body: Record<string, unknown>): boolean {
  return Object.keys(body).length === 0;
}

export function socialCrewIdempotencyKey(request: Request): string | null {
  const value = request.headers.get("idempotency-key")?.trim();
  return value && value.length >= 16 && value.length <= 128 ? value : null;
}

export function socialCrewHostCapability(request: Request): string | null {
  const capability = request.headers.get(SOCIAL_CREW_HOST_CAPABILITY_HEADER)?.trim();
  return capability && capability.length <= 512 && !/\s/.test(capability) ? capability : null;
}

export const isSocialCrewId = isCrewId;

export function crawlAccessFromUrl(request: Request) {
  const params = new URL(request.url).searchParams;
  const share = params.get("share");
  const invitationId = params.get("invitation");
  return {
    ...(share && CLASSIC_PLAN_INVITE_TOKEN_PATTERN.test(share) ? { share } : {}),
    ...(isSocialCrewId(invitationId) ? { invitationId } : {}),
  };
}

export function crawlAdmissionPreview(admission: Omit<SocialCrewPreviewDTO, "kind" | "nightArea">): SocialCrewPreviewDTO {
  // A link holder is not in the crew yet and is told the pub's name, never its id.
  const closure = crawlMeetingClosure(admission.stopVenueId, admission.startsAt);
  return {
    kind: "preview", nightArea: null, title: admission.title, hostHandle: admission.hostHandle,
    phase: admission.phase, startsAt: admission.startsAt, joinRequestState: admission.joinRequestState,
    acceptsRequests: admission.acceptsRequests, stopVenueName: admission.stopVenueName,
    ...(closure ? { meetingPubClosure: closure } : {}),
  };
}

export function socialCrewErrorResponse(error: unknown): Response {
  if (error instanceof SocialCrewStoreError) {
    if (error.code === "INVALID") return socialCrewInvalidResponse();
    if (error.code === "NOT_FOUND") return socialCrewNotFoundResponse();
    if (error.code === "CONFLICT") {
      const message = error.reason === "requests_closed" ? "Requests are closed."
        : error.reason === "full" ? "This crawl is full."
          : error.reason === "too_many_going" ? error.message : "Social Crew changed before this request.";
      return publicApiError(message, "SOCIAL_CREW_CONFLICT", 409, {
        headers: { "Cache-Control": "private, no-store" },
        ...(error.reason ? { details: { reason: error.reason } } : {}),
      });
    }
  }
  return socialCrewUnavailableResponse();
}

export async function socialCrewMutation(
  operation: () => Promise<unknown>,
  status = 200,
): Promise<Response> {
  try {
    return socialCrewPrivateJson(await operation(), { status });
  } catch (error) {
    return socialCrewErrorResponse(error);
  }
}
