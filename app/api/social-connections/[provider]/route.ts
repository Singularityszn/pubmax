import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, requireJsonObject, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { publicApiError } from "@/lib/apiError";
import { log } from "@/lib/log";
import { callerUserId } from "@/lib/authServer";
import { socialConnectionStore } from "@/lib/socialConnectionStore";
import {
  isSocialOAuthProvider,
  isSocialProvider,
  publicSocialConnection,
  validateSocialLink,
} from "@/lib/socialConnections";
import {
  createSocialOAuthStart,
  SOCIAL_OAUTH_BROWSER_COOKIE,
  SOCIAL_OAUTH_STATE_TTL_SECONDS,
  socialProviderAvailability,
} from "@/lib/socialOAuth";
import { isLimited } from "@/lib/pintDrops";
import { assertServerEnv } from "@/lib/serverEnv";
import { siteOrigin } from "@/lib/siteUrl";
import { clientIp, hashIp } from "@/lib/supabase";
import {
  isSocialFriendsLaunchEnabled,
  SOCIAL_FRIENDS_LAUNCH_ENV,
  SOCIAL_ROLLBACK_CODE,
  SOCIAL_ROLLBACK_ERROR,
} from "@/lib/socialLaunch";

assertServerEnv();

type Context = { params: Promise<{ provider: string }> };

export async function POST(request: Request, context: Context): Promise<Response> {
  if (!isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) {
    return publicApiError(SOCIAL_ROLLBACK_ERROR, SOCIAL_ROLLBACK_CODE, 503);
  }
  const ownerId = await callerUserId(request);
  if (!ownerId) return publicApiError("Sign in to connect an account.", "AUTH_REQUIRED", 401);
  const provider = (await context.params).provider;
  if (!isSocialProvider(provider)) return publicApiError("That social service is not available.", "SOCIAL_PROVIDER_NOT_FOUND", 404);
  const addressKey = `social-connect-admission:${hashIp(clientIp(request))}`;
  if (await isLimited(addressKey, addressKey, 120, 60_000)) return publicApiError("Too many changes. Try again shortly.", "SOCIAL_CONNECTION_RATE_LIMITED", 429, { retryable: true });
  let body: Record<string, unknown> = {};
  try { body = requireJsonObject(await boundedJson(request)); }
  catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "INVALID_JSON", 400);
  }

  if (body.action === "set_discoverable") {
    const key = `social-discovery:${ownerId}:${hashIp(clientIp(request))}`;
    if (await isLimited(key, key, 30, 10 * 60_000)) {
      return publicApiError("Too many changes. Try again shortly.", "SOCIAL_CONNECTION_RATE_LIMITED", 429, { retryable: true });
    }
    if (typeof body.discoverable !== "boolean" || typeof body.username !== "string" || body.username.length > 100 || provider === "website") {
      return publicApiError("Choose whether people can find this handle.", "INVALID_REQUEST", 400);
    }
    try {
      await socialConnectionStore().setDiscoverable(ownerId, provider, body.discoverable, body.username);
      return jsonNoStore({ discoverable: body.discoverable });
    } catch {
      return publicApiError("That link is unavailable right now.", "SOCIAL_CONNECTIONS_UNAVAILABLE", 503, { retryable: true });
    }
  }

  if (body.mode === "manual") {
    if (!socialProviderAvailability()[provider].manual_link) {
      return publicApiError("Manual connection is unavailable for this provider.", "SOCIAL_PROVIDER_MODE_UNAVAILABLE", 400);
    }
    const manualKey = `social-link:${ownerId}:${hashIp(clientIp(request))}`;
    if (await isLimited(manualKey, manualKey, 30, 10 * 60_000)) {
      return publicApiError("Too many changes. Try again shortly.", "SOCIAL_CONNECTION_RATE_LIMITED", 429, { retryable: true });
    }
    // `value` takes a username or a pasted profile link; validateSocialLink
    // lands both on one canonical URL.
    const validated = validateSocialLink({
      provider,
      value: typeof body.value === "string" ? body.value : body.profileUrl,
    });
    if (!validated.ok) return publicApiError(validated.error, "INVALID_SOCIAL_PROFILE", 400);
    try {
      const row = await socialConnectionStore().saveManual(ownerId, {
        provider,
        username: validated.username,
        profileUrl: validated.profileUrl,
      });
      return jsonNoStore({ connection: publicSocialConnection(row) }, { status: 201 });
    } catch {
      return publicApiError("Connected accounts are unavailable.", "SOCIAL_CONNECTIONS_UNAVAILABLE", 503, { retryable: true });
    }
  }

  try {
    if (!isSocialOAuthProvider(provider) || !socialProviderAvailability()[provider].oauth_identity) {
      return publicApiError("That social connection is not configured.", "SOCIAL_PROVIDER_UNAVAILABLE", 503, { retryable: false });
    }
    const rateKey = `social-oauth:${ownerId}:${hashIp(clientIp(request))}`;
    if (await isLimited(rateKey, rateKey, 10, 10 * 60_000)) {
      return publicApiError("Too many connection attempts. Try again shortly.", "SOCIAL_CONNECTION_RATE_LIMITED", 429, { retryable: true });
    }
    const origin = siteOrigin(request.url);
    if (!origin) throw new Error("Site URL is invalid.");
    const { authorizeUrl, browserNonce } = await createSocialOAuthStart({ ownerId, provider, origin });
    // The state is keyed on this browser's nonce too (lib/socialOAuth.ts), so
    // a callback link sent to somebody else finds nothing to finish. Lax is
    // what lets the cookie ride the provider's top-level redirect back.
    const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
    return jsonNoStore(
      { authorizeUrl },
      {
        headers: {
          "Set-Cookie": `${SOCIAL_OAUTH_BROWSER_COOKIE}=${browserNonce}; Path=/api/social-connections; HttpOnly; SameSite=Lax; Max-Age=${SOCIAL_OAUTH_STATE_TTL_SECONDS}${secure}`,
        },
      },
    );
  } catch (error) {
    log("error", "social_oauth.start_failed", {
      provider,
      error: error instanceof Error ? error.message : String(error),
    });
    return publicApiError("OAuth is unavailable.", "SOCIAL_PROVIDER_UNAVAILABLE", 503, { retryable: true });
  }
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  if (!isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) {
    return publicApiError(SOCIAL_ROLLBACK_ERROR, SOCIAL_ROLLBACK_CODE, 503);
  }
  const ownerId = await callerUserId(request);
  if (!ownerId) return publicApiError("Sign in to disconnect an account.", "AUTH_REQUIRED", 401);
  const provider = (await context.params).provider;
  if (!isSocialProvider(provider)) return publicApiError("That social service is not available.", "SOCIAL_PROVIDER_NOT_FOUND", 404);
  const rateKey = `social-unlink:${ownerId}:${hashIp(clientIp(request))}`;
  if (await isLimited(rateKey, rateKey, 30, 10 * 60_000)) {
    return publicApiError("Too many changes. Try again shortly.", "SOCIAL_CONNECTION_RATE_LIMITED", 429, { retryable: true });
  }
  try {
    await socialConnectionStore().disconnect(ownerId, provider);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  } catch {
    return publicApiError("Connected accounts are unavailable.", "SOCIAL_CONNECTIONS_UNAVAILABLE", 503, { retryable: true });
  }
}
