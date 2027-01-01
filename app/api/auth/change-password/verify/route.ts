import {
  boundedJson,
  requireJsonObject,
  RequestBodyTooLargeError,
} from "@/lib/boundedRequest.server";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import {
  bearerToken,
  callerAuthIdentity,
} from "@/lib/authServer";
import { changeAccountPassword } from "@/lib/accountPasswordChange.server";
import {
  accountHasPassword,
  signInWithEmailPassword,
  type HandlePasswordSession,
} from "@/lib/handlePasswordSignIn";
import { messageNotificationSessionFromToken } from "@/lib/messageNotificationSession";
import {
  CURRENT_PASSWORD_WRONG_CODE,
  MIN_PASSWORD_LENGTH,
  PASSWORD_CHANGE_GENERIC_ERROR,
  PASSWORD_CURRENT_WRONG_ERROR,
  checkPassword,
  passwordUpdateErrorMessage,
} from "@/lib/passwordPolicy";
import { redeemPasswordRecoveryToken } from "@/lib/passwordRecovery.server";
import { openRecoveryRetry, sealRecoveryRetry } from "@/lib/passwordRecoveryRetry.server";
import { isLimited } from "@/lib/pintDrops";
import { assertServerEnv } from "@/lib/serverEnv";
import { isCrossSiteRequest } from "@/lib/crossSiteRequest";
import { clientIp, hashIp } from "@/lib/supabase";

assertServerEnv();

const VERIFY_RATE_LIMIT = 8;
const VERIFY_RATE_WINDOW_MS = 15 * 60 * 1000;

function invalidPassword(): Response {
  return publicApiError(
    PASSWORD_CHANGE_GENERIC_ERROR,
    "INVALID_CREDENTIALS",
    401,
  );
}

function unavailable(passwordSaved = false): Response {
  return publicApiError(
    passwordSaved
      ? "Your password is saved. Sign in with it to continue."
      : PASSWORD_CHANGE_GENERIC_ERROR,
    "PASSWORD_CHANGE_UNAVAILABLE",
    503,
    {
      retryable: !passwordSaved,
      ...(passwordSaved ? { details: { passwordSaved: true } } : {}),
    },
  );
}

function sessionBody(session: HandlePasswordSession, user?: unknown) {
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    ...(typeof session.expires_in === "number"
      ? { expires_in: session.expires_in }
      : {}),
    ...(typeof session.expires_at === "number"
      ? { expires_at: session.expires_at }
      : {}),
    ...(typeof session.token_type === "string"
      ? { token_type: session.token_type }
      : {}),
    ...(user && typeof user === "object" ? { user } : {}),
  };
}

function mutationFailure(
  result: Exclude<Awaited<ReturnType<typeof changeAccountPassword>>, { status: "saved" }>,
  recoveryRetry?: string,
): Response {
  if (result.status === "unavailable") {
    return unavailable(result.passwordSaved);
  }
  const message = passwordUpdateErrorMessage(result.error);
  return publicApiError(
    message,
    "PASSWORD_UPDATE_REFUSED",
    message === PASSWORD_CHANGE_GENERIC_ERROR ? 503 : 400,
    {
      retryable: message === PASSWORD_CHANGE_GENERIC_ERROR,
      ...(recoveryRetry ? { details: { recoveryRetry } } : {}),
    },
  );
}

async function recoverPassword(body: Record<string, unknown>, password: string): Promise<Response> {
  const resuming = Object.hasOwn(body, "recoveryRetry");
  const retry = resuming ? await openRecoveryRetry(body.recoveryRetry) : null;
  const recovered = resuming
    ? retry?.session ?? "invalid"
    : await redeemPasswordRecoveryToken(body.recoveryTokenHash);
  if (recovered === "invalid") {
    return publicApiError(
      "This reset link has expired or was already used.",
      "RECOVERY_PROOF_INVALID",
      401,
    );
  }
  if (!recovered) return unavailable();
  const sessionId = messageNotificationSessionFromToken(
    recovered.access_token,
    recovered.user.id,
  );
  if (!sessionId) return unavailable();
  // Start the clock before issuing the one-minute database proof. A correction never renews it.
  const expiresAt = Date.now() + 60_000;
  const result = await changeAccountPassword(
    recovered.user.id,
    sessionId,
    recovered,
    password,
    "recovery",
    retry?.marker,
  );
  if (result.status === "refused" && passwordUpdateErrorMessage(result.error) !== PASSWORD_CHANGE_GENERIC_ERROR) {
    if (retry && typeof body.recoveryRetry === "string") return mutationFailure(result, body.recoveryRetry);
    const { access_token, refresh_token, expires_at, expires_in, token_type, user } = recovered;
    try {
      const recoveryRetry = await sealRecoveryRetry({
        session: {
          access_token, refresh_token, expires_at, expires_in, token_type,
          user: { id: user.id, email: user.email },
        },
        marker: result.marker,
        expiresAt,
      });
      return mutationFailure(result, recoveryRetry);
    } catch {
      return unavailable();
    }
  }
  if (result.status !== "saved") {
    return mutationFailure(result);
  }
  return jsonNoStore({
    saved: true,
    session: sessionBody(result.session, recovered.user),
  });
}

export async function POST(request: Request): Promise<Response> {
  if (isCrossSiteRequest(request)) {
    return publicApiError("Cross-site requests are not accepted.", "FORBIDDEN", 403);
  }

  const limitKey = `auth-change-password:${hashIp(clientIp(request))}`;
  if (
    await isLimited(limitKey, limitKey, VERIFY_RATE_LIMIT, VERIFY_RATE_WINDOW_MS, {
      failClosed: true,
    })
  ) {
    return publicApiError(
      "We can't check your password right now. Try again later.",
      "RATE_LIMITED",
      429,
      { retryable: true },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return publicApiError(
        "Request body is too large.",
        "PAYLOAD_TOO_LARGE",
        413,
      );
    }
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const password = typeof body.password === "string" ? body.password : "";
  const check = checkPassword(password);
  if (!check.ok) {
    return publicApiError(check.message, "INVALID_PASSWORD", 400);
  }

  if (Object.hasOwn(body, "recoveryRetry") || Object.hasOwn(body, "recoveryTokenHash")) {
    return recoverPassword(body, password);
  }

  const identity = await callerAuthIdentity(request);
  if (!identity?.email) return invalidPassword();

  const hasPassword = await accountHasPassword(identity.id);
  if (hasPassword === null) return unavailable();

  let retainedSession: HandlePasswordSession;
  let retainedSessionId: string | null;
  if (hasPassword) {
    const currentPassword =
      typeof body.currentPassword === "string" ? body.currentPassword : "";
    if (currentPassword.length < MIN_PASSWORD_LENGTH) return invalidPassword();
    const verified = await signInWithEmailPassword(
      identity.email,
      currentPassword,
    );
    if (verified === "invalid") {
      return publicApiError(
        PASSWORD_CURRENT_WRONG_ERROR,
        CURRENT_PASSWORD_WRONG_CODE,
        401,
      );
    }
    if (verified === "banned" || !verified) return invalidPassword();
    retainedSession = verified;
    retainedSessionId = messageNotificationSessionFromToken(
      verified.access_token,
      identity.id,
    );
  } else {
    const accessToken = bearerToken(request);
    if (!accessToken) return invalidPassword();
    retainedSession = { access_token: accessToken, refresh_token: "" };
    retainedSessionId = messageNotificationSessionFromToken(
      accessToken,
      identity.id,
    );
  }

  if (!retainedSessionId) return invalidPassword();
  const result = await changeAccountPassword(
    identity.id,
    retainedSessionId,
    retainedSession,
    password,
    "account",
  );
  if (result.status !== "saved") {
    return mutationFailure(result);
  }
  return jsonNoStore({
    saved: true,
    ...(hasPassword ? { session: sessionBody(result.session) } : {}),
  });
}
