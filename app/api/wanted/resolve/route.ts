// POST /api/wanted/resolve — paste a name or URL → venue candidates.
// Public search. Never fetches Instagram/TikTok. Rate-limited.

import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { publicApiError } from "@/lib/apiError";
import { log } from "@/lib/log";
import { isLimited } from "@/lib/pintDrops";
import { clientIp, hashIp } from "@/lib/supabase";
import { readString } from "@/lib/textClean";
import { resolveWantedPaste } from "@/lib/wantedResolve.server";

export const runtime = "nodejs";

const RATE_LIMIT = 40;
const RATE_WINDOW_MS = 60_000;

export async function POST(request: Request): Promise<Response> {
  const limiterKey = `wanted-resolve:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, RATE_LIMIT, RATE_WINDOW_MS)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }
  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const paste = readString(body.paste) || readString(body.q) || readString(body.query);
  if (!paste || paste.trim().length < 2) {
    return publicApiError("Paste a pub name or a link.", "INVALID_REQUEST", 400);
  }

  try {
    const result = await resolveWantedPaste(paste, 8);
    return jsonNoStore(result, { status: 200 });
  } catch (err) {
    log("error", "wanteds.resolve_failed", {
      route: "POST /api/wanted/resolve",
      error: err instanceof Error ? err.message : String(err),
    });
    return publicApiError("Search isn't working right now. Try again.", "SEARCH_UNAVAILABLE", 503, {
      retryable: true,
    });
  }
}
