// GET /api/out?city=london&day=today|tomorrow|weekend|YYYY-MM-DD
//
// A date is a London service date, from tonight to seven nights ahead.
//
// Public Out listing. Events half is L2 (buildOutResponse: bundled file plus
// Ticketmaster). Open plans come from list_open_social_crews with
// city and time window in the RPC. A failed plans read is degraded, never an
// empty market.

import { publicApiError } from "@/lib/apiError";
import { hasCrawlDiscoveryIdentity, visibleOpenCrawls } from "@/lib/crawlDiscovery.server";
import {
  boundOutOpenPlans,
  outPlansWindow,
  OUT_OPEN_PLAN_LIMIT,
} from "@/lib/out";
import { attachOpenPlanMeetingPoints } from "@/lib/openSocialCrew.server";
import { buildOutResponse, parseOutQuery, type OutResponse } from "@/lib/out/loadOut";
import { outCacheControl } from "@/lib/out/outStatus";
import { isOutLimited } from "@/lib/outRateLimit";
import { withRouteTiming } from "@/lib/routeObservability";
import {
  isSocialFriendsLaunchEnabled,
  SOCIAL_FRIENDS_LAUNCH_ENV,
} from "@/lib/socialLaunch";
import { createSocialCrewStore } from "@/lib/socialCrewStore";

export const runtime = "nodejs";
export const maxDuration = 15;

const store = createSocialCrewStore();

/** Clients abort at 8 s, so a slow plans read must not take the events down with it. */
const OPEN_PLANS_DEADLINE_MS = 3_000;

export const GET = withRouteTiming("out", getHandler);

function withinPlansDeadline<T>(read: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("open plans read timed out")), OPEN_PLANS_DEADLINE_MS);
  });
  const bounded = Promise.race([read, deadline]).finally(() => clearTimeout(timer));
  // The caller awaits this only after the listings settle.
  bounded.catch(() => {});
  return bounded;
}

async function getHandler(request: Request): Promise<Response> {
  if (await isOutLimited(request)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, {
      retryable: true,
    });
  }

  const { searchParams } = new URL(request.url);
  const now = Date.now();
  const query = parseOutQuery(searchParams, now);
  if (!query) {
    return publicApiError("Unknown city or day.", "INVALID_REQUEST", 400);
  }

  // Tonight reads crawls separately. Older Vibes requests still include plans.
  const only = searchParams.getAll("only");
  const eventsOnly =
    query.audience === "vibes" && searchParams.getAll("audience").length === 1 &&
    only.length === 1 && only[0] === "events";
  const socialEnabled = isSocialFriendsLaunchEnabled(
    process.env[SOCIAL_FRIENDS_LAUNCH_ENV],
  );
  const plansRead = socialEnabled && !eventsOnly
    ? withinPlansDeadline((async () => {
        const window = outPlansWindow(query.day, now);
        const listed = await store.listOpen({
          from: window.from,
          until: window.until,
          city: query.city,
          limit: OUT_OPEN_PLAN_LIMIT,
        });
        const visible = await visibleOpenCrawls(request, listed, store);
        return attachOpenPlanMeetingPoints(visible);
      })())
    : null;
  const body = await buildOutResponse(query, { now });
  const respond = (answer: OutResponse) => Response.json(answer, {
    headers: socialEnabled ? {
      "cache-control": hasCrawlDiscoveryIdentity(request)
        ? "private, no-store"
        : outCacheControl(answer.status, answer.venueMatch),
      vary: "Authorization, Cookie",
    } : { "cache-control": "no-store" },
  });
  if (eventsOnly) return respond({ ...body, openPlans: null });
  if (!plansRead) return respond({ ...body, openPlans: null, openPlansStatus: "preview" });

  let status = body.status;
  let openPlans = body.openPlans;
  let openPlansStatus: "ready" | "degraded" = "ready";

  try {
    const attached = await plansRead;
    if (attached.status === "degraded") {
      openPlansStatus = "degraded";
      if (status !== "degraded") status = "degraded";
    }
    openPlans = boundOutOpenPlans(attached.plans);
  } catch {
    openPlansStatus = "degraded";
    if (status === "ready") status = "degraded";
    openPlans = [];
  }

  return respond({ ...body, status, openPlans, openPlansStatus });
}
