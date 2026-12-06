// Crowd occupancy for one venue (master plan R-011).
//
// GET is public and fail-soft: a broken read is `degraded`, never "no reports".
// POST is signed-in, rate-limited, and idempotent per account per pub per
// 15 minutes. Trust is derived on read. The browser never touches the table.

import { isModerator } from "@/lib/adminAuth";
import { publicApiError, publicApiErrorFromStatus } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { callerUserId } from "@/lib/authServer";
import { occupancyNowFromReports, parseOccupancyLevel } from "@/lib/occupancy";
import { occupancyStore } from "@/lib/occupancyStore";
import { isLimited } from "@/lib/pintDrops";
import { makeIpRateLimiter } from "@/lib/ipRateLimit";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashActor, hashIp } from "@/lib/supabase";
import { readString } from "@/lib/textClean";
import { resolveCanonicalVenueId } from "@/lib/venueAliases";
import { resolveWritableVenueId } from "@/lib/venueWriteTarget.server";

/** A moderator clears a queue a tap at a time, so this is per minute and wide. */
const MODERATION_WRITE_LIMIT = 60;
const isActivityLimited = makeIpRateLimiter("tonight-public-activity");

assertServerEnv();

type RouteContext = { params: Promise<{ id: string }> };

function venueIdFrom(raw: string): string {
  return raw.trim().slice(0, 64);
}

export async function GET(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const { id: rawId } = await context.params;
  const venueId = venueIdFrom(rawId);
  if (!venueId) {
    return publicApiError("Choose a venue.", "INVALID_REQUEST", 400);
  }
  if (new URL(request.url).searchParams.get("view") === "public-activity") {
    if (await isActivityLimited(request)) return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429);
    const { readTonightPubActivity } = await import("@/lib/tonightPubActivity.server");
    return jsonNoStore(await readTonightPubActivity(venueId));
  }
  try {
    const canonicalId = await resolveCanonicalVenueId(venueId);
    const reading = await occupancyStore().readNow(canonicalId);
    return jsonNoStore({
      now: reading.now,
      ageMinutes: reading.ageMinutes,
      reportersLast90: reading.reportersLast90,
      degraded: reading.degraded,
      state: reading.state,
      id: reading.id,
    });
  } catch {
    const failed = occupancyNowFromReports([], Date.now(), { degraded: true });
    return jsonNoStore({
      now: failed.now,
      ageMinutes: failed.ageMinutes,
      reportersLast90: failed.reportersLast90,
      degraded: true,
      state: "degraded",
      id: failed.id,
    });
  }
}

export async function POST(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const { id: rawId } = await context.params;
  const venueId = venueIdFrom(rawId);
  if (!venueId) {
    return publicApiError("Choose a venue.", "INVALID_REQUEST", 400);
  }

  const addressKey = `occupancy-admission:${hashIp(clientIp(request))}`;
  if (await isLimited(addressKey, addressKey, 120, 60_000)) return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const action = readString(body.action);
  if (action === "report") {
    const id = readString(body.id);
    if (!id) return publicApiError("Crowd reading not found.", "NOT_FOUND", 404);
    const actorHash = hashActor(`occupancy:${hashIp(clientIp(request))}`);
    // The reporter's own key first: a refused reporter must not spend the
    // reading's shared budget and lock out everyone else who reports it.
    if (
      (await isLimited(
        `occupancy-report:${id}:${actorHash}`,
        `occupancy-report:${id}:${actorHash}`,
        1,
      )) ||
      (await isLimited(`occupancy-report:${id}`, `occupancy-report:${id}`))
    ) {
      return publicApiError("Too many reports, slow down.", "RATE_LIMITED", 429, {
        retryable: true,
      });
    }
    try {
      const done = await occupancyStore().flag(id, readString(body.reason), actorHash);
      return done
        ? jsonNoStore({ ok: true }, { status: 200 })
        : publicApiError("Crowd reading not found.", "NOT_FOUND", 404);
    } catch {
      return publicApiError(
        "We could not save that just now. Try again.",
        "UNAVAILABLE",
        503,
        { retryable: true },
      );
    }
  }

  if (action === "hide" || action === "restore") {
    if (!isModerator(request)) {
      return publicApiError("Not authorised.", "FORBIDDEN", 403);
    }
    const moderatorKey = `occupancy-moderate:${hashIp(clientIp(request))}`;
    if (await isLimited(moderatorKey, moderatorKey, MODERATION_WRITE_LIMIT)) {
      return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
    }
    const id = readString(body.id);
    if (!id) return publicApiError("Crowd reading not found.", "NOT_FOUND", 404);
    try {
      const done = await occupancyStore().moderate(id, action === "hide");
      return done
        ? jsonNoStore({ ok: true }, { status: 200 })
        : publicApiError("Crowd reading not found.", "NOT_FOUND", 404);
    } catch {
      return publicApiError(
        "We could not save that just now. Try again.",
        "UNAVAILABLE",
        503,
        { retryable: true },
      );
    }
  }

  const userId = await callerUserId(request);
  if (!userId) {
    return publicApiError("Sign in to report how busy it is.", "UNAUTHENTICATED", 401);
  }

  const key = `venue-occupancy:${userId}`;
  if (await isLimited(key, key)) {
    return publicApiError("Too many reports, slow down.", "RATE_LIMITED", 429, {
      retryable: true,
    });
  }

  const level = parseOccupancyLevel(body.level);
  if (!level) {
    return publicApiError(
      "Choose empty, some seats, or full.",
      "INVALID_REQUEST",
      400,
    );
  }

  // A report is stored under the venue's canonical id, or it is stored under a
  // key no reader ever asks about.
  const target = await resolveWritableVenueId(venueId);
  if (!target.ok) {
    return publicApiErrorFromStatus(target.error, target.status);
  }

  try {
    const stored = await occupancyStore().report({
      venueId: target.venueId,
      level,
      reporterUserId: userId,
    });
    const reading = await occupancyStore().readNow(target.venueId);
    return jsonNoStore({
      now: reading.now,
      ageMinutes: reading.ageMinutes,
      reportersLast90: reading.reportersLast90,
      degraded: reading.degraded,
      state: reading.state,
      id: reading.id ?? stored.id,
      level: stored.level,
    });
  } catch {
    return publicApiError(
      "We could not save that just now. Try again.",
      "UNAVAILABLE",
      503,
      { retryable: true },
    );
  }
}
