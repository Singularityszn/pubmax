import { AUTH_ATTEMPT_PARAM, isAuthAttemptId } from "@/lib/authRedirect";
import { siteOrigin } from "@/lib/siteUrl";

const PREFIX = "#link=";
const MAX_FRAGMENT_LENGTH = 8192;
const SIGN_IN_TYPES = new Set(["signup", "magiclink"]);

function isOwnCallback(value: string, currentUrl: string): boolean {
  const callback = new URL(value);
  const attempts = callback.searchParams.getAll(AUTH_ATTEMPT_PARAM);
  return callback.origin === siteOrigin(currentUrl) && callback.pathname === "/auth/callback" &&
    !callback.username && !callback.password && !callback.hash &&
    attempts.length === 1 && isAuthAttemptId(attempts[0]);
}

/**
 * The Supabase confirmation URL that the sign-in email put in the fragment,
 * unchanged, or null. Go's html/template percent-encodes the whole value once.
 * A mail app can undo that encoding, so the plain form is read too.
 */
export function emailSignInLink(currentUrl: string, supabaseUrl: string | undefined): string | null {
  try {
    const { hash } = new URL(currentUrl);
    if (!supabaseUrl || !hash.startsWith(PREFIX) || hash.length > MAX_FRAGMENT_LENGTH) return null;
    const value = hash.slice(PREFIX.length);
    const link = /^https?:\/\//.test(value) ? value : decodeURIComponent(value);
    const url = new URL(link);
    if (url.origin !== new URL(supabaseUrl.trim()).origin || url.pathname !== "/auth/v1/verify" ||
        url.username || url.password || url.hash) return null;
    // An extra name means a mail app decoded the link twice and split the
    // return address. Opening it would spend the token and then fail.
    if ([...url.searchParams.keys()].sort().join() !== "redirect_to,token,type") return null;
    const { token = "", type = "", redirect_to: redirect = "" } = Object.fromEntries(url.searchParams);
    return /^[A-Za-z0-9_-]+$/.test(token) && SIGN_IN_TYPES.has(type) && isOwnCallback(redirect, currentUrl) ? link : null;
  } catch { return null; }
}
