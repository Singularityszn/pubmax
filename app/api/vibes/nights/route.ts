import { jsonNoStore } from "@/lib/apiResponses";
import { publicApiError } from "@/lib/apiError";
import { callerUserId } from "@/lib/authServer";
import { assertServerEnv } from "@/lib/serverEnv";
import { readVibesNights } from "@/lib/vibesNights.server";

assertServerEnv();

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  const userId = await callerUserId(request);
  if (!userId) return publicApiError("Sign in to see your nights.", "UNAUTHENTICATED", 401);
  try {
    const nights = await readVibesNights(userId, new URL(request.url).searchParams.get("period") === "past", Date.now());
    return jsonNoStore({ nights }, { headers: { "cache-control": "private, no-store" } });
  } catch {
    return publicApiError("Could not read your nights.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
