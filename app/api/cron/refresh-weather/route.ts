// The six-hour cron updates current observations and weekly forecasts independently.
// This GET writes data and must authenticate before contacting the provider.
import { jsonNoStore } from "@/lib/apiResponses";
import { publicApiError } from "@/lib/apiError";
import { assertCronRequest } from "@/lib/cronAuth";
import { refreshWeather } from "@/lib/refreshWeather.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  const denied = assertCronRequest(request);
  if (denied) return denied;

  const result = await refreshWeather();
  switch (result.status) {
    case "unavailable":
      return publicApiError("Weather provider unavailable.", "PROVIDER_UNAVAILABLE", 502, { retryable: true });
    case "empty":
      return publicApiError("No valid weather observations.", "PROVIDER_EMPTY", 502, {
        retryable: true, details: { skipped: result.skipped },
      });
    case "failed":
      return publicApiError("Weather store unavailable.", "STORE_UNAVAILABLE", 503, { retryable: true });
    case "ok":
      return jsonNoStore({ ok: true, feed: "weather", ...result.summary });
  }
}
