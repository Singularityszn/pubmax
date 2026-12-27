import { jsonNoStore } from "@/lib/apiResponses";
import { publicApiError } from "@/lib/apiError";
import { callerUserId } from "@/lib/authServer";
import { assertServerEnv } from "@/lib/serverEnv";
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
    return publicApiError("Could not read your nights.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}

export async function POST(request: Request) {
  return (await import("@/lib/hostedOutingsHttp.server")).hostedRequest(request);
}
