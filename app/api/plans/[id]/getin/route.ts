// GET /api/plans/[id]/getin gives Plan members per-stop entry estimates.
// Other viewers receive a preview marker without venue data. The report uses
// Plan state and venue details, but cannot guarantee entry.
//
// This read must not send notifications. Plan targeting restrictions belong
// to docs/WEB_PUSH.md#plan-alerts.

import { jsonNoStore } from "@/lib/apiResponses";
import { publicApiError } from "@/lib/apiError";
import { planGetInReport } from "@/lib/planGetIn";
import { isPlanId } from "@/lib/plan";
import { resolvePlanProjection } from "@/lib/planPrivacyBoundary.server";
import { planStateResult } from "@/lib/planStore";
import { assertServerEnv } from "@/lib/serverEnv";
import { getVenueDetail } from "@/lib/venueDetailIndex";
import { withPlanRequestReads } from "@/lib/planRequestReads.server";

assertServerEnv();

export const GET = withPlanRequestReads(async (request: Request, context: RouteContext<"/api/plans/[id]/getin">): Promise<Response> => {
  const { id } = await context.params;
  if (!isPlanId(id)) return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  const lookup = await planStateResult(id);
  if (!lookup.ok) return publicApiError("Plans aren't working right now. Try again.", "PLAN_STORE_UNAVAILABLE", 503, { retryable: true });
  if (!lookup.plan) return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  // The get-in report names every Venue on the route, so it is member-only.
  // Uninvited viewers get a preview marker, never the per-stop venue data.
  const projection = await resolvePlanProjection({ request, planId: id, state: lookup.plan, accountless: "getin-read" });
  if ("response" in projection) return projection.response;
  if (projection.visibility !== "member") {
    return jsonNoStore({ visibility: "preview" }, { status: 200 });
  }
  const report = await planGetInReport(lookup.plan, getVenueDetail);
  return jsonNoStore(report, { status: 200 });
});
