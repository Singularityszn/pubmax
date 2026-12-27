import "server-only";

// Server-side password facts. Never import this from a browser module: it
// resolves an account's auth email and speaks to GoTrue with the service role.
//
// The password itself is Supabase auth's to keep. Nothing here stores or logs
// one. Password mutation is owned by `lib/accountPasswordChange.server.ts`,
// which binds a one-use database proof to the verified account and session.

import { isGoTrueUserBannedError } from "@/lib/authAccountBan";
import { MIN_PASSWORD_LENGTH } from "@/lib/passwordPolicy";
import { normalizeHandle } from "@/lib/profiles";
import { profileStore } from "@/lib/profileStore";
import { getSupabaseAdmin, isSupabaseConfigured } from "@/lib/supabase";

export type HandlePasswordSession = {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
  expires_at?: number;
  token_type?: string;
};

export type PasswordUpdateResult =
  | { ok: true }
  | { ok: false; error: { code?: string | null; message?: string | null } };

function supabaseAuthConfig(): { url: string; key: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  return url && key ? { url, key } : null;
}

/** Resolve the auth email for a linked handle. Never expose this to browsers. */
export async function resolveAuthEmailForHandle(handle: string): Promise<string | null> {
  const normalized = normalizeHandle(handle);
  if (!normalized) return null;

  const profile = await profileStore().getByHandle(normalized);
  const userId = profile?.userId;
  if (!userId) return null;

  if (!isSupabaseConfigured()) return null;

  const admin = getSupabaseAdmin();
  if (!admin) return null;

  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error || !data.user?.email) return null;
  return data.user.email;
}

/**
 * Does this account already have a password?
 *
 * TRI-STATE, for the reason every identity read here is: `null` means we could
 * not tell. `auth.users.encrypted_password` is not reachable over PostgREST, so
 * the answer comes from `public.account_has_password` (migration 0099), which
 * returns a BOOLEAN and never the hash it looked at. Since 0173 it answers true
 * only for a password the owner set: an email-link sign-up after 0173 carries a
 * random hash GoTrue wrote, and that one does not count. Until the captain
 * applies 0099 the RPC is missing and this answers `null`, and a surface that
 * has not been told may never say "you have no password yet" - it says nothing
 * about which.
 */
export async function accountHasPassword(
  userId: string,
): Promise<boolean | null> {
  if (!userId || !isSupabaseConfigured()) return null;

  const admin = getSupabaseAdmin();
  if (!admin) return null;

  try {
    const { data, error } = await admin.rpc("account_has_password", {
      p_user_id: userId,
    });
    if (error) return null;
    return typeof data === "boolean" ? data : null;
  } catch {
    return null;
  }
}

/**
 * GoTrue reports `user_banned` BEFORE it checks the password. The route must
 * answer that the same way it answers a wrong password. Returning the ban here
 * would tell anybody who can name the handle that the account is banned.
 * `invalid_credentials` is GoTrue's own answer to a wrong password, so it is the
 * only refusal that proves the password was wrong.
 */
async function refusalKind(response: Response): Promise<"banned" | "invalid" | null> {
  try {
    const body = (await response.json()) as Record<string, unknown>;
    if (
      isGoTrueUserBannedError({
        code: body.error_code,
        message: body.msg ?? body.message ?? body.error_description,
        status: response.status,
      })
    ) {
      return "banned";
    }
    return body.error_code === "invalid_credentials" || body.error === "invalid_grant"
      ? "invalid"
      : null;
  } catch {
    return null;
  }
}

/**
 * Server-side password grant. Returns `"banned"` when GoTrue refuses the
 * account before checking the password, `"invalid"` when GoTrue refuses the
 * password itself, and null on any other failure: no config, a timeout, an
 * upstream error.
 */
export async function signInWithEmailPassword(
  email: string,
  password: string,
): Promise<HandlePasswordSession | "banned" | "invalid" | null> {
  const config = supabaseAuthConfig();
  if (!config) return null;
  if (!password || password.length < MIN_PASSWORD_LENGTH) return null;

  let response: Response;
  try {
    response = await fetch(
      new URL("/auth/v1/token?grant_type=password", config.url),
      {
        method: "POST",
        headers: {
          apikey: config.key,
          "content-type": "application/json",
        },
        body: JSON.stringify({ email, password }),
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      },
    );
  } catch {
    return null;
  }

  if (!response.ok) {
    return refusalKind(response);
  }

  let body: Record<string, unknown>;
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    return null;
  }

  const accessToken = body.access_token;
  const refreshToken = body.refresh_token;
  if (typeof accessToken !== "string" || typeof refreshToken !== "string") {
    return null;
  }

  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    ...(typeof body.expires_in === "number" ? { expires_in: body.expires_in } : {}),
    ...(typeof body.expires_at === "number" ? { expires_at: body.expires_at } : {}),
    ...(typeof body.token_type === "string" ? { token_type: body.token_type } : {}),
  };
}

/** Revoke every session except the fresh password or recovery grant. */
export async function signOutOtherPasswordSessions(
  accessToken: string,
): Promise<boolean> {
  const config = supabaseAuthConfig();
  if (!config || !accessToken) return false;
  try {
    const response = await fetch(
      new URL("/auth/v1/logout?scope=others", config.url),
      {
        method: "POST",
        headers: {
          apikey: config.key,
          authorization: `Bearer ${accessToken}`,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      },
    );
    return response.ok;
  } catch {
    return false;
  }
}

/** Update the bearer owner's password and carry the private trigger marker. */
export async function updatePasswordWithProof(
  accessToken: string,
  password: string,
  marker: Record<string, unknown>,
): Promise<PasswordUpdateResult | null> {
  const config = supabaseAuthConfig();
  if (!config || !accessToken) return null;
  try {
    const response = await fetch(new URL("/auth/v1/user", config.url), {
      method: "PUT",
      headers: {
        apikey: config.key,
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        password,
        data: { pubmax_password_change: marker },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const body: unknown = await response.json().catch(() => null);
    if (response.ok) return { ok: true };
    const error = body && typeof body === "object"
      ? body as Record<string, unknown>
      : {};
    return {
      ok: false,
      error: {
        code: typeof error.error_code === "string"
          ? error.error_code
          : typeof error.code === "string" ? error.code : null,
        message: typeof error.msg === "string"
          ? error.msg
          : typeof error.message === "string" ? error.message : null,
      },
    };
  } catch {
    return null;
  }
}
