import { siteOrigin } from "@/lib/siteUrl";

const PREFIX = "#link=";
const MAX_FRAGMENT_LENGTH = 8192;
const SIGN_IN_TYPES = new Set(["signup", "magiclink"]);

function single(params: URLSearchParams, name: string): string | null {
  const values = params.getAll(name);
  return values.length === 1 ? values[0] ?? null : null;
}

function isOwnCallback(value: string | null, currentUrl: string): boolean {
  if (!value) return false;
  const callback = new URL(value);
  return callback.origin === siteOrigin(currentUrl) && callback.pathname === "/auth/callback" &&
    !callback.username && !callback.password && !callback.hash;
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
    if (!/^[A-Za-z0-9_-]+$/.test(single(url.searchParams, "token") ?? "")) return null;
    if (!SIGN_IN_TYPES.has(single(url.searchParams, "type") ?? "")) return null;
    return isOwnCallback(single(url.searchParams, "redirect_to"), currentUrl) ? link : null;
  } catch { return null; }
}
