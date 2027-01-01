import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/planInviteRsvpAccount.server", async (original) => (await import("./helpers/inviteRsvpAccount")).signedInPlanSaves(await original<typeof import("@/lib/planInviteRsvpAccount.server")>()));

import { POST } from "@/app/api/plans/route";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { hostOnDatePlanBody } from "@/lib/openCrawl";
import { __resetPintDrops } from "@/lib/pintDrops";
import { canonicalPlanRoute, planStopResolver } from "@/lib/planRoute";
import { __resetMemoryPlans } from "@/lib/planStore";

const DISGUISED_MEMBERS_VENUE = { venueId: "venue-p7p18j", venueName: "The Three Tuns" };
const PUBLIC_STOPS = [
  { venueId: "venue-xjf3n0", venueName: "Arnos Arms" },
  { venueId: "venue-16pnwmm", venueName: "Prospect of Whitby" },
];

beforeEach(() => {
  __resetMemoryPlans();
  __resetPintDrops();
});

function createHostedPlan(stops: typeof PUBLIC_STOPS) {
  return POST(new Request("http://localhost/api/plans", {
    method: "POST",
    headers: { "idempotency-key": `public-stops-${crypto.randomUUID()}` },
    body: JSON.stringify(hostOnDatePlanBody({
      title: "A hosted night",
      creatorName: "Karan",
      startIso: "2026-11-19T19:00:00.000Z",
      stops,
    })),
  }));
}

describe("launch P0: strangers only visit public venues", () => {
  it("refuses a hosted story whose public-looking label hides a members-only venue ID", async () => {
    const venues = await loadConciergeVenues("london");
    expect(venues.find((venue) => venue.id === DISGUISED_MEMBERS_VENUE.venueId)).toMatchObject({
      name: "The Three Tuns - LSE Student Union",
    });

    const response = await createHostedPlan([...PUBLIC_STOPS, DISGUISED_MEMBERS_VENUE]);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Choose pubs from the map.",
      code: "PLAN_VENUES_INVALID",
      retryable: false,
    });
  });

  it.each([undefined, "london"] as const)("refuses raw and object IDs with city scope %s", async (cityId) => {
    const resolve = await planStopResolver(cityId);
    expect(resolve(DISGUISED_MEMBERS_VENUE.venueId)).toBeNull();
    expect(resolve(DISGUISED_MEMBERS_VENUE)).toBeNull();
    expect(resolve(PUBLIC_STOPS[0])).toEqual(PUBLIC_STOPS[0]);
  });

  it.each([
    ["venue-uk-w480852126", "The Belfast Empire Music Hall"],
    ["venue-ie-w294962764", "The Temple Bar"],
  ])("uses the national listing for %s on creation and replacement", async (venueId, venueName) => {
    const submitted = [{ venueId, venueName: "Untrusted name" }];
    const response = await createHostedPlan(submitted);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ plan: { stops: [{ venueId, venueName }] } });
    await expect(canonicalPlanRoute(submitted)).resolves.toEqual([{ venueId, venueName, position: 0 }]);
  });

  it("rejects a members-only pub under its map id, a bar and a missing pub", async () => {
    for (const venueId of ["venue-uk-n1962911438", "venue-uk-n3479448762", "venue-ie-n999999999999"]) {
      expect((await createHostedPlan([{ venueId, venueName: "Public Arms" }])).status).toBe(400);
      await expect(canonicalPlanRoute([venueId])).resolves.toBeNull();
    }
  });

  it("creates and replaces a public route with canonical names and the submitted order", async () => {
    const submitted = PUBLIC_STOPS.map((stop) => ({ ...stop, venueName: "Client-supplied label" }));
    const response = await createHostedPlan(submitted);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ plan: { stops: PUBLIC_STOPS } });
    await expect(canonicalPlanRoute(submitted)).resolves.toEqual(
      PUBLIC_STOPS.map((stop, position) => ({ ...stop, position })),
    );
  });
});
