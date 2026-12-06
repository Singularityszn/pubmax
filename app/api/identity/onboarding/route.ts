import { requireJsonObject } from "@/lib/boundedRequest.server";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { callerUserId } from "@/lib/authServer";
import { isHandleClaimLimited } from "@/lib/identityHandleClaimRateLimit";
import { isLimited } from "@/lib/pintDrops";
import { isValidBirthDate } from "@/lib/privateIdentity";
import { privateIdentityStore } from "@/lib/privateIdentityStore";
import { profileStore } from "@/lib/profileStore";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";

assertServerEnv();

/** A details save is a few taps on a settings form; a loop of them is not. */
const DETAILS_LIMIT = 20;
const DETAILS_WINDOW_MS = 60_000;

// Owner-only payload: this route requires the caller's verified JWT, so the
// private fields (gender, sex, full name) may appear here and
// nowhere public. Public profile payloads must never carry them —
// __tests__/profilesRoutePrivacy.test.ts pins that.
type PrivateIdentityView = {
  dateOfBirth?: string;
  fullName?: string;
  sex?: string;
  gender?: string;
  genderSelfDescribed?: string;
};

function privateDetails(
  privateIdentity: PrivateIdentityView | null,
): Record<string, string> {
  if (!privateIdentity) return {};
  return {
    ...(privateIdentity.dateOfBirth ? { dateOfBirth: privateIdentity.dateOfBirth } : {}),
    ...(privateIdentity.fullName ? { fullName: privateIdentity.fullName } : {}),
    ...(privateIdentity.sex ? { sex: privateIdentity.sex } : {}),
    ...(privateIdentity.gender ? { gender: privateIdentity.gender } : {}),
    ...(privateIdentity.genderSelfDescribed
      ? { genderSelfDescribed: privateIdentity.genderSelfDescribed }
      : {}),
  };
}

export async function GET(request: Request): Promise<Response> {
  const userId = await callerUserId(request);
  if (!userId) {
    return publicApiError("Sign in to finish setting up your account.", "UNAUTHENTICATED", 401);
  }
  try {
    const [profile, privateIdentity] = await Promise.all([
      profileStore().getByUserId(userId),
      privateIdentityStore().read(userId),
    ]);
    if (!profile) return jsonNoStore({ complete: false });
    return jsonNoStore({
      complete: Boolean(profile.handle),
      handle: profile.handle,
      ...privateDetails(privateIdentity),
    });
  } catch {
    return publicApiError("Account details are unavailable right now.", "UNAVAILABLE", 503, { retryable: true });
  }
}

export async function POST(request: Request): Promise<Response> {
  const userId = await callerUserId(request);
  if (!userId) {
    return publicApiError("Sign in to finish setting up your account.", "UNAUTHENTICATED", 401);
  }
  if (await isHandleClaimLimited(request, userId)) {
    return publicApiError("Too many handle attempts. Try again shortly.", "RATE_LIMITED", 429, { retryable: true });
  }
  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await request.json());
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const result = await privateIdentityStore().completeOnboarding({
    userId,
    handle: typeof body.handle === "string" ? body.handle : "",
  });
  if (!result.ok) {
    const status =
      result.code === "storage"
        ? 503
        : result.code === "taken" || result.code === "already_has_handle"
          ? 409
          : 400;
    return publicApiError(result.error, result.code, status, {
      retryable: status >= 500,
    });
  }
  return jsonNoStore(
    {
      complete: true,
      handle: result.handle,
      // Public status, returned here so the claim surface can mark the moment
      // once rather than re-reading its own account to find out.
      ...(result.foundingMemberNumber === undefined
        ? {}
        : { foundingMemberNumber: result.foundingMemberNumber }),
    },
    { status: 201 },
  );
}

export async function PATCH(request: Request): Promise<Response> {
  const userId = await callerUserId(request);
  if (!userId) {
    return publicApiError("Sign in to update your account details.", "UNAUTHENTICATED", 401);
  }
  const detailsKey = `identity-details:${userId}:${hashIp(clientIp(request))}`;
  if (await isLimited(detailsKey, detailsKey, DETAILS_LIMIT, DETAILS_WINDOW_MS)) {
    return publicApiError("Too many changes. Try again shortly.", "RATE_LIMITED", 429, { retryable: true });
  }
  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await request.json());
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  if ("dateOfBirth" in body && body.dateOfBirth !== "" && !isValidBirthDate(body.dateOfBirth)) {
    return publicApiError("Enter a valid date of birth.", "INVALID", 400);
  }
  try {
    const [profile, privateIdentity] = await Promise.all([
      profileStore().getByUserId(userId),
      privateIdentityStore().updateDetails(userId, {
        ...("dateOfBirth" in body ? { dateOfBirth: body.dateOfBirth as string || null } : {}),
        ...("fullName" in body ? { fullName: body.fullName } : {}),
        ...("sex" in body ? { sex: body.sex } : {}),
        ...("gender" in body
          ? {
              gender: body.gender,
              genderSelfDescribed: body.genderSelfDescribed,
            }
          : {}),
      }),
    ]);
    // Onboarding status does not block private detail saves. A first save
    // needs a profile to attach to.
    if (!profile || !privateIdentity) {
      return publicApiError("Claim your handle before saving private details.", "CONFLICT", 409);
    }
    return jsonNoStore({
      complete: true,
      handle: profile.handle,
      ...privateDetails(privateIdentity),
    });
  } catch {
    return publicApiError("Account details could not be saved.", "UNAVAILABLE", 503, { retryable: true });
  }
}
