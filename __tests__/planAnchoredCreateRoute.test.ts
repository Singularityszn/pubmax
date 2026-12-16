import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/planStore", async (original) => (await import("./helpers/planSeatAccount")).seatsActForTheirHolder(await original<typeof import("@/lib/planStore")>()));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/planInviteRsvpAccount.server", async (original) => (await import("./helpers/inviteRsvpAccount")).signedInPlanSaves(await original<typeof import("@/lib/planInviteRsvpAccount.server")>()));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: async () => false };
});
vi.mock("@/lib/concierge/venues.server", () => ({
  loadConciergeVenues: async () => [
    { id: "venue-a", name: "Venue A" },
    { id: "venue-b", name: "Venue B" },
    { id: "venue-c", name: "Venue C" },
  ],
}));

import { composerCreatePayload } from "@/components/plan/PlanComposer";
import { POST as CREATE } from "@/app/api/plans/route";
import { PATCH } from "@/app/api/plans/[id]/route";
import {
  PLAN_GROUNDING_PROOF_TTL_MS,
  mintPlanGroundingProof,
  mintPlanGroundingProofV2,
} from "@/lib/planGrounding.server";
import { __resetMemoryPlans } from "@/lib/planStore";

const URL = "http://localhost/api/plans";
const OP = "op-anchor-lock-01";

function anchorOnlyProof(operationKey = OP): string {
  return mintPlanGroundingProofV2({
    routeVenueIds: ["venue-a"],
    allowedVenueIds: ["venue-a"],
    anchorVenueId: "venue-a",
    anchorSource: "near",
    outcome: "anchor-only",
    operationKey,
  });
}

function create(body: Record<string, unknown>, idempotencyKey = OP): Promise<Response> {
  return CREATE(new Request(URL, {
    method: "POST",
    headers: { "idempotency-key": idempotencyKey, "content-type": "application/json" },
    body: JSON.stringify({
      title: "Tonight",
      startTime: "2026-07-24T19:00:00.000Z",
      creatorName: "Host",
      ...body,
    }),
  }));
}

const ANCHOR = { venueId: "venue-a", source: "near", outcome: "anchor-only" };

describe("POST /api/plans — anchored lock", () => {
  beforeEach(() => { __resetMemoryPlans(); });
  afterEach(() => { __resetMemoryPlans(); });

  it("persists a one-Stop draft and emits plan_draft_saved, never plan_accepted", async () => {
    const context = {
      nightArea: "piccadilly-soho", daypart: "evening", partyType: "friends", groupSize: 2,
      stopCount: 3, budget: "value", budgetLimitPence: null, zeroProof: false,
      drinkCategory: null,
      wetherspoonsPreferred: false, atmosphere: [], foodNeeds: [], accessibility: [], transportConstraints: [],
    };
    const response = await create({
      stops: [{ venueId: "venue-a", venueName: "A" }],
      groundingProof: anchorOnlyProof(),
      anchor: ANCHOR,
      context,
    });
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.plan.plan).toMatchObject({ outcome: "anchor-only", routeReadyAt: null });
    expect(body.plan.stops).toHaveLength(1);
    expect(body.plan.context).toEqual(context);
    expect(body.eventTokens.planDraftSaved).toEqual(expect.any(String));
    expect(body.eventTokens.planDraftSaved.length).toBeGreaterThan(0);
    expect(body.eventTokens.planAccepted).toBe("");
    expect(body.grounded).toBe(true);
  });

  it("maps each proof failure to an explicit 422", async () => {
    const [encoded, signature] = anchorOnlyProof().split(".");

    const tampered = await create({
      stops: [{ venueId: "venue-a", venueName: "A" }],
      groundingProof: `${encoded}.${signature}x`,
      anchor: ANCHOR,
    });
    expect(tampered.status).toBe(422);
    expect((await tampered.json()).code).toBe("PLAN_ANCHOR_PROOF_INVALID");

    // A proof minted for a different operation key cannot lock this Plan.
    const wrongOp = await create({
      stops: [{ venueId: "venue-a", venueName: "A" }],
      groundingProof: anchorOnlyProof("op-other-99"),
      anchor: ANCHOR,
    });
    expect(wrongOp.status).toBe(422);
    expect((await wrongOp.json()).code).toBe("PLAN_ANCHOR_PROOF_OPERATION_MISMATCH");


  });

  it("persists an edited anchor and enforces it on later route updates", async () => {
    const anchor = { venueId: "venue-a", source: "near", outcome: "route" };
    const response = await create({
      stops: [{ venueId: "venue-a" }, { venueId: "venue-b" }],
      anchor,
    });
    expect(response.status).toBe(201);
    const created = await response.json();
    expect(created.grounded).toBe(false);
    expect(created.plan.plan.anchorVenueId).toBe("venue-a");
    expect(created.plan.stops.map((stop: { venueId: string }) => stop.venueId)).toEqual(["venue-a", "venue-b"]);
    expect(created.eventTokens).toMatchObject({ planDraftSaved: "", planAccepted: "", meaningfulCoreAction: "" });
    const planId = created.plan.plan.id;
    const update = (stops: { venueId: string }[], revision: number) => PATCH(new Request(`${URL}/${planId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ memberToken: created.memberToken, stops, expectedRouteRevision: revision }),
    }), { params: Promise.resolve({ id: planId }) });
    const accepted = await update([{ venueId: "venue-a" }, { venueId: "venue-c" }], 1);
    expect(accepted.status).toBe(200);
    const saved = await accepted.json();
    expect(saved.plan.anchorVenueId).toBe("venue-a");
    expect(saved.stops.map((stop: { venueId: string }) => stop.venueId)).toEqual(["venue-a", "venue-c"]);
    expect((await update([{ venueId: "venue-b" }, { venueId: "venue-c" }], 2)).status).toBe(403);
    expect((await create({ stops: [{ venueId: "venue-b" }], anchor }, "op-wrong-anchor")).status).toBe(422);
  });

  it("does not issue grounded draft telemetry without a proof", async () => {
    const response = await create({ stops: [{ venueId: "venue-a" }], anchor: ANCHOR });
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.grounded).toBe(false);
    expect(body.plan.plan.anchorVenueId).toBe("venue-a");
    expect(body.eventTokens).toMatchObject({ planDraftSaved: "", planAccepted: "", meaningfulCoreAction: "" });
  });

  it("accepts an edited route with an earlier proof without claiming grounding", async () => {
    const response = await create({
      stops: [{ venueId: "venue-a" }, { venueId: "venue-b" }],
      groundingProof: anchorOnlyProof(),
      anchor: { venueId: "venue-a", source: "near", outcome: "route" },
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ grounded: false, plan: { plan: { anchorVenueId: "venue-a" } } });
  });

  it("rejects malformed submitted anchor metadata instead of creating a generic Plan", async () => {
    const response = await create({
      stops: [{ venueId: "venue-a", venueName: "A" }],
      groundingProof: anchorOnlyProof(),
      anchor: { venueId: "venue-a", source: "near" },
    });

    expect(response.status).toBe(422);
    expect((await response.json()).code).toBe("PLAN_ANCHOR_INVALID");
  });

  it("rejects a signed V2 proof when anchor metadata is missing", async () => {
    const response = await create({
      stops: [{ venueId: "venue-a", venueName: "A" }],
      groundingProof: anchorOnlyProof(),
    });

    expect(response.status).toBe(422);
    expect((await response.json()).code).toBe("PLAN_ANCHOR_REQUIRED");
  });

  it("locks a released night as an ordinary plan, keeping every stop", async () => {
    // Releasing a held pub drops the anchor AND its V2 proof, because the pair
    // is validated as one unit here: a kept proof with no anchor is refused,
    // which would leave a released night unlockable.
    const stops = [
      { venueId: "venue-a", venueName: "Venue A" },
      { venueId: "venue-b", venueName: "Venue B" },
      { venueId: "venue-c", venueName: "Venue C" },
    ];
    const released = composerCreatePayload({
      title: "Tonight",
      creatorName: "Host",
      startTime: "2026-07-24T19:00:00.000Z",
      stops,
      groundingProof: null,
      planAnchor: null,
    });
    expect(released).not.toHaveProperty("anchor");
    expect(released).not.toHaveProperty("groundingProof");

    const response = await create(released, "op-released-01");
    expect(response.status).toBe(201);
    expect((await response.json()).plan.stops).toHaveLength(3);

    const keptProof = await create(composerCreatePayload({
      title: "Tonight",
      creatorName: "Host",
      startTime: "2026-07-24T19:00:00.000Z",
      stops,
      groundingProof: anchorOnlyProof("op-released-02"),
      planAnchor: null,
    }), "op-released-02");
    expect(keptProof.status).toBe(422);
    expect((await keptProof.json()).code).toBe("PLAN_ANCHOR_REQUIRED");
  });

  it("rejects a submitted anchor Venue that differs from the signed proof", async () => {
    const response = await create({
      stops: [{ venueId: "venue-a", venueName: "A" }],
      groundingProof: anchorOnlyProof(),
      anchor: { venueId: "venue-b", source: "near", outcome: "anchor-only" },
    });

    expect(response.status).toBe(422);
    expect((await response.json()).code).toBe("PLAN_ANCHOR_VENUE_MISMATCH");
  });

  it("rejects a submitted anchor source that differs from the signed proof", async () => {
    const response = await create({
      stops: [{ venueId: "venue-a", venueName: "A" }],
      groundingProof: anchorOnlyProof(),
      anchor: { venueId: "venue-a", source: "tonight", outcome: "anchor-only" },
    });

    expect(response.status).toBe(422);
    expect((await response.json()).code).toBe("PLAN_ANCHOR_SOURCE_MISMATCH");
  });

  it("conflicts (409) when the same operation key relocks with a changed anchor", async () => {
    const first = await create({ stops: [{ venueId: "venue-a", venueName: "A" }], groundingProof: anchorOnlyProof(), anchor: ANCHOR });
    expect(first.status).toBe(201);
    // Same idempotency key, different anchor/proof → the store's request hash conflicts.
    const relock = await create({
      stops: [{ venueId: "venue-b", venueName: "B" }],
      groundingProof: mintPlanGroundingProofV2({
        routeVenueIds: ["venue-b"], allowedVenueIds: ["venue-b"], anchorVenueId: "venue-b",
        anchorSource: "near", outcome: "anchor-only", operationKey: OP,
      }),
      anchor: { venueId: "venue-b", source: "near", outcome: "anchor-only" },
    });
    expect(relock.status).toBe(409);
  });

  async function createDraft(): Promise<{ planId: string; memberToken: string }> {
    const response = await create({ stops: [{ venueId: "venue-a", venueName: "A" }], groundingProof: anchorOnlyProof(), anchor: ANCHOR });
    const body = await response.json();
    return { planId: body.plan.plan.id, memberToken: body.memberToken };
  }

  function routeProof(operationKey: string): string {
    return mintPlanGroundingProofV2({
      routeVenueIds: ["venue-a", "venue-b", "venue-c"],
      allowedVenueIds: ["venue-a", "venue-b", "venue-c"],
      anchorVenueId: "venue-a",
      anchorSource: "near",
      outcome: "route",
      operationKey,
    });
  }

  function patchUpgrade(planId: string, body: Record<string, unknown>): Promise<Response> {
    return PATCH(new Request(`http://localhost/api/plans/${planId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }), { params: Promise.resolve({ id: planId }) });
  }

  it("upgrades a one-Stop draft to a grounded route and emits plan_accepted once", async () => {
    const { planId, memberToken } = await createDraft();
    const upgraded = await patchUpgrade(planId, {
      memberToken,
      stops: [{ venueId: "venue-a", venueName: "A" }, { venueId: "venue-b", venueName: "B" }, { venueId: "venue-c", venueName: "C" }],
      expectedRouteRevision: 1,
      groundingProof: routeProof("op-upgrade-01"),
      operationKey: "op-upgrade-01",
    });
    expect(upgraded.status).toBe(200);
    const body = await upgraded.json();
    expect(body.plan.id).toBe(planId);
    expect(body.plan.outcome).toBe("route");
    expect(body.plan.routeReadyAt).toEqual(expect.any(String));
    expect(body.stops).toHaveLength(3);
    expect(body.eventTokens.planAccepted.length).toBeGreaterThan(0);
    expect(body.eventTokens.meaningfulCoreAction.length).toBeGreaterThan(0);
  });

  it("saves a manual route with its anchor and rejects changes to the anchor", async () => {
    const { planId, memberToken } = await createDraft();
    const stops = [{ venueId: "venue-a", venueName: "A" }, { venueId: "venue-b", venueName: "B" }, { venueId: "venue-c", venueName: "C" }];

    const wrongAnchor = await patchUpgrade(planId, { memberToken, stops: stops.slice(1), expectedRouteRevision: 1 });
    expect(wrongAnchor.status).toBe(403);
    const noProof = await patchUpgrade(planId, { memberToken, stops, expectedRouteRevision: 1 });
    expect(noProof.status).toBe(200);
    const saved = await noProof.json();
    expect(saved.plan).toMatchObject({ anchorVenueId: "venue-a", outcome: "route", routeRevision: 2 });
    expect(saved.plan.routeReadyAt).toEqual(expect.any(String));
    expect(saved.stops.map((stop: { venueId: string }) => stop.venueId)).toEqual(["venue-a", "venue-b", "venue-c"]);
    expect((await patchUpgrade(planId, { memberToken, stops: stops.slice(1), expectedRouteRevision: 2 })).status).toBe(403);
  });

  it("maps invalid upgrade proofs to 422", async () => {
    const { planId, memberToken } = await createDraft();
    const stops = [{ venueId: "venue-a", venueName: "A" }, { venueId: "venue-b", venueName: "B" }, { venueId: "venue-c", venueName: "C" }];

    // A proof for a different operation is a 422.
    const wrongOp = await patchUpgrade(planId, {
      memberToken, stops, expectedRouteRevision: 1,
      groundingProof: routeProof("op-upgrade-real"), operationKey: "op-upgrade-other",
    });
    expect(wrongOp.status).toBe(422);
    expect(await wrongOp.json()).toMatchObject({
      code: "PLAN_ANCHOR_PROOF_OPERATION_MISMATCH",
      error: "This route was drafted for a different save. Draft it again and save.",
    });
  });

  it("treats a legacy V1 creation proof as no upgrade claim, not a malformed one", async () => {
    // V1 was only ever minted for unanchored creation. Once the anchored gate
    // lost its rollout flag, a caller replaying its own create proof onto a
    // route replacement started meeting the V2 "malformed proof" 422 for a
    // claim it never made, refusing a save that used to go through.
    const { planId, memberToken } = await createDraft();
    const stops = [
      { venueId: "venue-a", venueName: "A" },
      { venueId: "venue-b", venueName: "B" },
      { venueId: "venue-c", venueName: "C" },
    ];
    const legacy = await patchUpgrade(planId, {
      memberToken,
      stops,
      expectedRouteRevision: 1,
      groundingProof: mintPlanGroundingProof(
        stops.map((stop) => stop.venueId),
        "op-legacy-v1-create",
      ),
      operationKey: "op-legacy-v1-create",
    });

    expect(legacy.status).toBe(200);
    expect((await legacy.json()).plan.outcome).toBe("route");
  });

  it("classifies an expired signed V1 proof as a legacy creation proof", async () => {
    const { planId, memberToken } = await createDraft();
    const stops = [
      { venueId: "venue-a", venueName: "A" },
      { venueId: "venue-b", venueName: "B" },
      { venueId: "venue-c", venueName: "C" },
    ];
    const operationKey = "op-expired-v1-create";
    const response = await patchUpgrade(planId, {
      memberToken,
      stops,
      expectedRouteRevision: 1,
      groundingProof: mintPlanGroundingProof(
        stops.map((stop) => stop.venueId),
        operationKey,
        Date.now() - PLAN_GROUNDING_PROOF_TTL_MS - 1,
      ),
      operationKey,
    });

    expect(response.status).toBe(200);
    expect((await response.json()).plan.outcome).toBe("route");
  });

  it("still refuses a forged proof that is neither a real V1 nor a real V2", async () => {
    const { planId, memberToken } = await createDraft();
    const stops = [
      { venueId: "venue-a", venueName: "A" },
      { venueId: "venue-b", venueName: "B" },
      { venueId: "venue-c", venueName: "C" },
    ];
    const forged = await patchUpgrade(planId, {
      memberToken,
      stops,
      expectedRouteRevision: 1,
      groundingProof: `${routeProof("op-upgrade-forge")}x`,
      operationKey: "op-upgrade-forge",
    });

    expect(forged.status).toBe(422);
  });

  it("accepts an anchor by default and preserves generic creation without one", async () => {
    const response = await create({
      stops: [{ venueId: "venue-a", venueName: "A" }],
      groundingProof: anchorOnlyProof(),
      anchor: ANCHOR,
    });
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.plan.plan).toMatchObject({
      anchorVenueId: "venue-a",
      anchorSource: "near",
      outcome: "anchor-only",
    });
    expect(body.plan.plan.routeReadyAt).toBeNull();
    expect(body.eventTokens.planDraftSaved).toEqual(expect.any(String));

    const generic = await create({
      stops: [{ venueId: "venue-a", venueName: "A" }],
    }, "op-generic-plan-01");
    expect(generic.status).toBe(201);
    const genericBody = await generic.json();
    expect(genericBody.plan.plan).toMatchObject({
      anchorVenueId: null,
      anchorSource: null,
      outcome: null,
    });
    expect(genericBody.eventTokens).toEqual({ planDraftSaved: "", planAccepted: "", meaningfulCoreAction: "" });
  });
});
