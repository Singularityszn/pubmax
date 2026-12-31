// "We're out" check-ins (Social Loop v1). POST creates a lightweight, area-level
// check-in — area is optional, so a no-area check-in is a plain "out tonight"
// presence signal; GET reads the viewer's "Your lot" check-ins (friends-only,
// mates) OR the area-public set — always through the single privacy choke
// (lib/socialFeed.ts), never straight from the store; DELETE ends the caller's
// own check-in early ("turn off"). The "Your lot" read answers only a verified
// Social reader from the Authorization bearer, as GET /api/presence does.
//
// The POST/DELETE author is the self-asserted handle (resolved to the
// JWT-linked handle when signed in), the same demo identity that authors a
// pint drop or a follow. Writes go through the service role (check_ins has no
// anon policy). Certified as a mutating surface via the durable rate limit
// boundary (isLimited).

import { publicApiError, publicApiErrorFromStatus } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { projectPublicAuthors } from "@/lib/avatarResolve";
import { validateCheckInInput, type CheckInInputRaw } from "@/lib/checkIn";
import { isCheckInLimited } from "@/lib/checkInRateLimit";
import { availabilityRequest } from "@/lib/friendAvailability.server";
import { makeIpRateLimiter } from "@/lib/ipRateLimit";
import { checkInStore } from "@/lib/checkInStore";
import { socialFreezeResponse } from "@/lib/opsFreeze";
import {
  isSocialFriendsLaunchEnabled,
  SOCIAL_FRIENDS_LAUNCH_ENV,
  SOCIAL_ROLLBACK_CODE,
  SOCIAL_ROLLBACK_ERROR,
} from "@/lib/socialLaunch";
import { requireLinkedActor, resolveMessageHandle } from "@/lib/messageAuth";
import { gateHandleAction, gateHasVerifiedActor } from "@/lib/profileOwnership";
import { profileStore } from "@/lib/profileStore";
import { assertServerEnv } from "@/lib/serverEnv";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { areaPublicCheckIns, ownCheckInsForHandle, visibleCheckInsForViewer } from "@/lib/socialFeed";
import { isSupabaseConfigured, requiresSupabaseStore } from "@/lib/supabase";
import { fulfilWantedsForHandleAtVenue } from "@/lib/wantedFulfil.server";
import { wantedFulfilledLine } from "@/lib/wanted";

assertServerEnv();
const isCheckInAddressLimited = makeIpRateLimiter("check-in-address", 120);

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

// GET /api/check-ins             → the verified reader's "Your lot" check-ins.
// GET /api/check-ins?scope=area  → the area-public check-ins (visibility 'area').
// Read-only; the privacy choke (lib/socialFeed.ts) decides what is returned.
export async function GET(request: Request): Promise<Response> {
  // GET /api/check-ins?mine=1 → the caller's own active check-in, or null.
  // Owned status is not an audience read: it skips the Social gate so "Turn
  // off" stays reachable, and a store failure is a 503, never a false null.
  if (new URL(request.url).searchParams.get("mine") === "1") return ownCheckIn(request);
  if (!isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) {
    return publicApiError(SOCIAL_ROLLBACK_ERROR, SOCIAL_ROLLBACK_CODE, 503);
  }
  const scope = readString(new URL(request.url).searchParams.get("scope") ?? undefined);

  try {
    if (scope === "availability") return await availabilityRequest(request, false);
    if (scope === "area") {
      const checkIns = await projectPublicAuthors(await areaPublicCheckIns());
      return jsonNoStore({ checkIns }, { status: 200 });
    }
    // The friends-only "Your lot" read. A cookie cannot authorise it, and a
    // reader who is not a verified Social actor gets an empty list, never a leak.
    const headers = new Headers(request.headers);
    headers.delete("cookie");
    const access = await requireVerifiedSocialActor(new Request(request.url, { headers }));
    if (!access.ok) return access.retryable ? unreadCheckIns() : jsonNoStore({ checkIns: [] }, { status: 200 });
    const checkIns = await projectPublicAuthors(await visibleCheckInsForViewer(access.actor));
    return jsonNoStore({ checkIns }, { status: 200 });
  } catch {
    return unreadCheckIns();
  }
}

/** An empty list says that nobody is out, so a read that failed never answers with one. */
function unreadCheckIns(): Response {
  return publicApiError("Could not check who is out. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
}

async function ownCheckIn(request: Request): Promise<Response> {
  try {
    const headers = new Headers(request.headers);
    headers.delete("cookie");
    const readRequest = new Request(request.url, { headers });
    const actor = await requireLinkedActor(readRequest, null);
    if (!actor.ok) return publicApiErrorFromStatus(actor.error, actor.status);
    const ownership = await gateHandleAction(readRequest, actor.handle, actor.userId, { requireAccountOwner: true });
    if (!ownership.allowed) return publicApiErrorFromStatus(ownership.error, ownership.status);
    const mine = (await ownCheckInsForHandle(ownership.handle))[0] ?? null;
    return jsonNoStore({ mine }, { status: 200, headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return publicApiError("Could not check your check-in. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}

// A distinct verb keeps a private choice from becoming a regular check-in on an older server.
export async function PUT(request: Request): Promise<Response> {
  if (!isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) {
    return publicApiError(SOCIAL_ROLLBACK_ERROR, SOCIAL_ROLLBACK_CODE, 503);
  }
  if (new URL(request.url).searchParams.get("scope") !== "availability") return wrongScope();
  if (await isCheckInAddressLimited(request)) return publicApiError("Too many changes. Try again shortly.", "RATE_LIMITED", 429, { retryable: true });
  return availabilityRequest(request, true);
}

function wrongScope() {
  return publicApiError("Check the request.", "INVALID_REQUEST", 400);
}

export async function POST(request: Request): Promise<Response> {
  if (new URL(request.url).searchParams.get("scope") === "availability") return wrongScope();
  if (!isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) {
    return publicApiError(SOCIAL_ROLLBACK_ERROR, SOCIAL_ROLLBACK_CODE, 503);
  }
  // Solo-operator emergency freeze (U15): posting a check-in is a social write.
  const frozen = socialFreezeResponse();
  if (frozen) return frozen;
  if (await isCheckInAddressLimited(request)) return publicApiError("Too many check-ins, slow down.", "RATE_LIMITED", 429, { retryable: true });

  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  // JWT-linked handle wins over a self-asserted body.handle when signed in.
  const handle = await resolveMessageHandle(request, readString(body.handle));
  if (!handle) {
    return publicApiError(
      "Choose a handle in your account first.",
      "HANDLE_REQUIRED",
      400,
    );
  }

  const ownership = await gateHandleAction(request, handle);
  if (!ownership.allowed) {
    // A 5xx from the ownership store is a transient dependency (retryable); a
    // 4xx is a correction the caller must make (auth/pick another handle).
    const retryable = ownership.status >= 500;
    return publicApiError(
      ownership.error,
      retryable ? "STORE_UNAVAILABLE" : "HANDLE_FORBIDDEN",
      ownership.status,
      { retryable },
    );
  }
  // Rate-limit per handle + hashed IP so check-ins can't be spammed (raw IP is
  // never keyed). The shared factory keys the in-memory and durable axes on the
  // SAME `check-in:<handle>:<ipHash>` key. This is also the route's
  // certification boundary (rate_limit).
  if (await isCheckInLimited(request, ownership.handle)) {
    return publicApiError("Too many check-ins, slow down.", "RATE_LIMITED", 429, {
      retryable: true,
    });
  }

  if (requiresSupabaseStore() && !isSupabaseConfigured()) {
    return publicApiError("Check-in storage is not configured.", "STORE_UNAVAILABLE", 503, {
      retryable: true,
    });
  }

  // Validate against the resolved handle (never the raw body handle).
  const raw: CheckInInputRaw = { ...body, handle: ownership.handle };
  const validation = validateCheckInInput(raw);
  if (!validation.ok) {
    return publicApiError(validation.error, "INVALID_REQUEST", 400);
  }

  try {
    // A check-in hangs off its author's profile row. A signed-in author's row
    // was created, owned, by the gate. An anonymous check-in may only use a row
    // that already exists: minting one would leave it unowned, and an unowned
    // row is frozen against the account that later claims the handle.
    if (
      !gateHasVerifiedActor(ownership) &&
      !(await profileStore().getByHandle(ownership.handle))
    ) {
      return publicApiError("Sign in to check in.", "UNAUTHENTICATED", 401);
    }
    const checkIn = await checkInStore().create(validation.value);
    let wantedNote: string | undefined;
    let wantedFulfilled = 0;
    if (validation.value.venueId) {
      const fulfilled = await fulfilWantedsForHandleAtVenue(
        ownership.handle,
        validation.value.venueId,
      );
      wantedFulfilled = fulfilled.length;
      if (fulfilled[0]) wantedNote = wantedFulfilledLine(fulfilled[0].venueName);
    }
    return jsonNoStore(
      {
        checkIn,
        ...(wantedFulfilled > 0 ? { wantedFulfilled, wantedNote } : {}),
      },
      { status: 201 },
    );
  } catch {
    return publicApiError("Check-in storage is unavailable.", "STORE_UNAVAILABLE", 503, {
      retryable: true,
    });
  }
}

// DELETE /api/check-ins → ends a check-in early ("turn off"). Deliberately
// skips socialFreezeResponse: turning off is safety-reducing, so it must never
// be blocked by a solo-operator emergency freeze of social writes. Hard-deletes
// every check-in the caller authored — a check-in is single-purpose (one
// "we're out" state per handle) and short-lived by design (2h TTL), so
// deleteForHandle needs no extra scoping to stay correct.
export async function DELETE(request: Request): Promise<Response> {
  if (new URL(request.url).searchParams.get("scope") === "availability") return wrongScope();
  if (!isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) {
    return publicApiError(SOCIAL_ROLLBACK_ERROR, SOCIAL_ROLLBACK_CODE, 503);
  }
  if (await isCheckInAddressLimited(request)) return publicApiError("Too many check-ins, slow down.", "RATE_LIMITED", 429, { retryable: true });
  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const handle = await resolveMessageHandle(request, readString(body.handle));
  if (!handle) {
    return publicApiError(
      "Choose a handle in your account first.",
      "HANDLE_REQUIRED",
      400,
    );
  }

  const ownership = await gateHandleAction(request, handle);
  if (!ownership.allowed) {
    const retryable = ownership.status >= 500;
    return publicApiError(
      ownership.error,
      retryable ? "STORE_UNAVAILABLE" : "HANDLE_FORBIDDEN",
      ownership.status,
      { retryable },
    );
  }

  if (await isCheckInLimited(request, ownership.handle)) {
    return publicApiError("Too many check-ins, slow down.", "RATE_LIMITED", 429, {
      retryable: true,
    });
  }

  if (requiresSupabaseStore() && !isSupabaseConfigured()) {
    return publicApiError("Check-in storage is not configured.", "STORE_UNAVAILABLE", 503, {
      retryable: true,
    });
  }

  try {
    await checkInStore().deleteForHandle(ownership.handle);
    return jsonNoStore({ ok: true }, { status: 200 });
  } catch {
    return publicApiError("Check-in storage is unavailable.", "STORE_UNAVAILABLE", 503, {
      retryable: true,
    });
  }
}
