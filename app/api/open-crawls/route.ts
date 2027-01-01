// GET /api/open-crawls
//
// "Crawls you can join this week" on /crawls (launch review 4.5, E1). Open
// crews that carry a plan's capacity, meeting pub and the host's line, with a
// start in the next seven days and at least one place left.
//
// It uses the same disclosure as the open plans GET /api/out lists:
// the host's handle, the night's name, when it starts and where
// to meet, plus the size and the one line. It names no member and carries no
// stop list. Verified viewers also receive admission filtering.
// Joining still goes through the crew page and its signed-in
// join-request route, and the host still says yes or no.

import { publicApiError } from "@/lib/apiError";
import { newcomerCrawlFraming, visibleOpenCrawls } from "@/lib/crawlDiscovery.server";
import { makeIpRateLimiter } from "@/lib/ipRateLimit";
import { joinableThisWeek, openCrawlJoinWindow } from "@/lib/openCrawl";
import { isSocialFriendsLaunchEnabled, SOCIAL_FRIENDS_LAUNCH_ENV } from "@/lib/socialLaunch";
import { createSocialCrewStore } from "@/lib/socialCrewStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const store = createSocialCrewStore();
const isOpenCrawlsLimited = makeIpRateLimiter("open-crawls");

export async function GET(request: Request): Promise<Response> {
  if (await isOpenCrawlsLimited(request)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }
  const headers = { "cache-control": "no-store" };
  if (!isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) {
    return Response.json({ status: "preview", crawls: [] }, { headers });
  }
  const now = Date.now();
  try {
    const rows = await store.listOpenCrawls(openCrawlJoinWindow(now));
    const visible = await visibleOpenCrawls(request, rows, store);
    return Response.json({ status: "ready", crawls: await newcomerCrawlFraming(request, joinableThisWeek(visible, now)) }, { headers });
  } catch {
    return Response.json({ status: "degraded", crawls: [] }, { headers });
  }
}
