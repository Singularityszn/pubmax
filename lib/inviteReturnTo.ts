import { parseAddLinkToken } from "@/lib/addLinkToken";
import type { Route } from "next";

const INVITE_ORIGIN = "https://pubmax.invalid";
const INVITE_PATH = /^\/add\/[a-z0-9_]{3,30}$/;
/** Only the auto-add flag and a bounded invite capability survive authentication. */
function validInviteSearch(params: URLSearchParams): boolean {
  for (const key of params.keys()) {
    if (key !== "auto" && key !== "t") return false;
    if (params.getAll(key).length !== 1) return false;
  }
  return (!params.has("auto") || params.get("auto") === "1") &&
    (!params.has("t") || parseAddLinkToken(params.get("t")) !== null);
}

/**
 * Keep invite continuation inside one add-link path. The value is carried in
 * the URL during account setup and is never written to device storage.
 */
export function safeInviteReturnTo(raw: string | null | undefined): Route | null {
  if (typeof raw !== "string") return null;
  const candidate = raw.trim();
  if (
    !candidate.startsWith("/") ||
    candidate.startsWith("//") ||
    candidate.includes("\\") ||
    candidate.includes("#")
  ) {
    return null;
  }
  try {
    const url = new URL(candidate, INVITE_ORIGIN);
    if (
      url.origin !== INVITE_ORIGIN ||
      url.hash ||
      !validInviteSearch(url.searchParams) ||
      !INVITE_PATH.test(url.pathname)
    ) {
      return null;
    }
    // Same-origin path, checked above.
    return `${url.pathname}${url.search}` as Route;
  } catch {
    return null;
  }
}

export function inviteReturnToFromUrl(rawUrl: string): Route | null {
  try {
    return safeInviteReturnTo(new URL(rawUrl).searchParams.get("returnTo"));
  } catch {
    return null;
  }
}
