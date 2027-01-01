import { jsonNoStore } from "@/lib/apiResponses";
import { publicApiError } from "@/lib/apiError";
import { callerUserId } from "@/lib/authServer";
import { isCrossSiteRequest } from "@/lib/crossSiteRequest";
import { canRunHostedOutings } from "@/lib/hostedAvailability.server";
import { isLimited } from "@/lib/pintDrops";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp, isSupabaseConfigured } from "@/lib/supabase";
import { readVibesNights } from "@/lib/vibesNights.server";

assertServerEnv();

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  const search = new URL(request.url).searchParams;
  const club = search.get("calendar");
  if (club !== null) return (await import("@/lib/hostedOutingsHttp.server")).publicHostFeed(club, search.get("subscription"));
  const userId = await callerUserId(request);
  if (!userId) return publicApiError("Sign in to see your nights.", "UNAUTHENTICATED", 401);
  try {
    const nights = await readVibesNights(userId, new URL(request.url).searchParams.get("period") === "past", Date.now());
    return jsonNoStore({ nights }, { headers: { "cache-control": "private, no-store" } });
  } catch {
    return publicApiError("We couldn't load your nights. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}

export async function POST(request: Request) {
  const unsubscribe = new URL(request.url).searchParams.get("unsubscribe") === "1";
  if (!(unsubscribe ? isSupabaseConfigured() : canRunHostedOutings())) {
    return publicApiError("This invite doesn't work. Ask the host for a new link.", "NOT_FOUND", 404);
  }
  if (isCrossSiteRequest(request) || !request.headers.get("content-type")?.startsWith("application/json")) {
    return publicApiError("Request origin is not allowed.", "FORBIDDEN", 403);
  }
  try {
    const key = (unsubscribe ? "newsletter-stop:" : "hosted-night:") + hashIp(clientIp(request));
    if (await isLimited(key, key, 120, 60_000, { failClosed: isSupabaseConfigured() })) {
      return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429);
    }
  } catch {
    return publicApiError("We couldn't load this night. Try again.", "SERVICE_UNAVAILABLE", 503, { retryable: true });
  }
  if (unsubscribe) return (await import("@/lib/organiserAudience.server")).unsubscribeRequest(request);
  return (await import("@/lib/hostedOutingsHttp.server")).hostedRequest(request);
}
