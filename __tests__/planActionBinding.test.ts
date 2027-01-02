import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/planSeatAccount.server", async (original) => (await import("./helpers/planSeatAccount")).seatsDoEverything(await original<typeof import("@/lib/planSeatAccount.server")>()));
vi.mock("@/lib/pintDrops", () => ({ isLimited: async () => false }));
vi.mock("@/lib/contributionIdentity.server", () => ({ resolveContributionIdentity: async () => ({ ok: false }) }));

import { POST } from "@/app/api/plans/[id]/actions/route";
import { __resetMemoryPlans, __setMemoryPlanOwnerUserId, memoryPlanStore } from "@/lib/planStore";
import { readPlanActivityDates } from "@/lib/planPoints.server";
import { planVisitedRevealPositions } from "@/lib/planPresentation";
import { planBeaconLocation } from "@/lib/planBeacon";

const stops = ["a", "b", "c"].map((venueId, position) => ({ venueId, venueName: `Pub ${venueId}`, position }));
beforeEach(() => __resetMemoryPlans());
afterEach(() => vi.unstubAllEnvs());
async function night() {
  const created = await memoryPlanStore.create({ title: "Tonight", startTime: new Date().toISOString(), creatorName: "Host", stops });
  if (!created.ok) throw new Error("Cannot create Plan");
  const id = created.plan.plan.id;
  const guest = await memoryPlanStore.join(id, "Guest", { collaborationAuthorized: true });
  if (!guest.ok) throw new Error("Cannot join Plan");
  const submit = (body: object, key = "queued-action") => POST(new Request(`http://localhost/api/plans/${id}/actions`, {
    method: "POST", headers: { authorization: `Bearer ${guest.memberToken}`, "content-type": "application/json", "idempotency-key": key },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) });
  return { id, host: created.memberToken, guest: guest.memberToken, submit };
}

it("dates a hosted Plan apart from joined Plans, and only once the Plan gets going", async () => {
  async function plan(status: "active" | "abandoned" | null, owner: string | null = "host-user") {
    const created = await memoryPlanStore.create({ title: "Tonight", startTime: new Date().toISOString(), creatorName: "Host", stops });
    if (!created.ok) throw new Error("Cannot create Plan");
    const id = created.plan.plan.id;
    if (owner) expect(__setMemoryPlanOwnerUserId(id, owner)).toBe(true);
    expect((await memoryPlanStore.join(id, "Guest", { userId: "guest-user" })).ok).toBe(true);
    if (status) {
      expect((await memoryPlanStore.update(id, created.memberToken, { status: "ready" })).ok).toBe(true);
      expect((await memoryPlanStore.update(id, created.memberToken, { status })).ok).toBe(true);
    }
  }
  await plan(null);
  await plan("abandoned");
  expect(await readPlanActivityDates("host-user")).toEqual({ hosted: [], joined: [] });
  await plan("active");
  const host = await readPlanActivityDates("host-user");
  const guest = await readPlanActivityDates("guest-user");
  expect([host.hosted.length, host.joined.length, guest.hosted.length, guest.joined.length]).toEqual([1, 0, 0, 1]);
  for (const scope of ["mutual", "other"] as const) {
    expect(await readPlanActivityDates("host-user", scope)).toEqual({ hosted: [], joined: [] });
    expect(await readPlanActivityDates("guest-user", scope)).toEqual({ hosted: [], joined: [] });
  }
  expect(await readPlanActivityDates("other-user")).toEqual({ hosted: [], joined: [] });
  // A Plan that no account took earns nobody anything, even once it gets going.
  await plan("active", null);
  expect((await readPlanActivityDates("guest-user")).joined).toHaveLength(1);
});

it.each(["arrived", "skipped"] as const)("refuses a queued %s for a pub replaced before delivery without changing state", async (type) => {
  const n = await night();
  expect((await memoryPlanStore.update(n.id, n.host, { expectedRouteRevision: 1, stops: [stops[0]!, { venueId: "d", venueName: "Pub d", position: 1 }, stops[2]!] })).ok).toBe(true);
  const before = await memoryPlanStore.get(n.id);
  expect((await n.submit({ type, stopPosition: 1, expectedRouteRevision: 1, venueId: "b" })).status).toBe(409);
  expect(await memoryPlanStore.get(n.id)).toEqual(before);
  expect((await n.submit({ type, stopPosition: 1, expectedRouteRevision: 2, venueId: "b" })).status).toBe(409);
  expect((await n.submit({ type, stopPosition: 1, expectedRouteRevision: 1, venueId: "d" })).status).toBe(409);
  expect((await n.submit({ type, stopPosition: 1, expectedRouteRevision: 2, venueId: "d" })).status).toBe(201);
  const state = (await memoryPlanStore.get(n.id))!;
  expect(state.actions).toHaveLength(1);
  expect(state.actions![0]).toMatchObject({ type, routeRevision: 2, venueId: "d" });
  expect(planVisitedRevealPositions(state)).toEqual([1]);
});

it("replays an accepted arrival after a safe revision and rejects a different binding with the same key", async () => {
  const n = await night();
  const body = { type: "arrived", stopPosition: 1, expectedRouteRevision: 1, venueId: "b" };
  expect((await n.submit(body)).status).toBe(201);
  expect((await memoryPlanStore.update(n.id, n.host, { expectedRouteRevision: 1, stops: [stops[0]!, stops[1]!, { venueId: "d", venueName: "Pub d", position: 2 }] })).ok).toBe(true);
  expect((await n.submit(body)).status).toBe(201);
  expect((await n.submit({ ...body, expectedRouteRevision: 2 })).status).toBe(409);
  const state = (await memoryPlanStore.get(n.id))!;
  expect(state.actions).toHaveLength(1);
  expect(state.actions![0]).toMatchObject({ routeRevision: 1, venueId: "b" });
  expect(planVisitedRevealPositions(state)).toEqual([1]);
  expect(planBeaconLocation(state, new Date()).current).toBeNull();
});

it("keeps one arrival when the same person taps again at a pub, and still adds a friend's", async () => {
  const n = await night();
  const last = { type: "arrived", stopPosition: 2, expectedRouteRevision: 1, venueId: "c" };
  expect((await n.submit(last, "first-tap")).status).toBe(201);
  expect((await n.submit(last, "second-tap")).status).toBe(201);
  expect((await memoryPlanStore.get(n.id))!.actions).toHaveLength(1);
  expect((await memoryPlanStore.addAction(n.id, n.host, { ...last, type: "arrived", idempotencyKey: "host-tap" })).ok).toBe(true);
  expect((await memoryPlanStore.get(n.id))!.actions).toHaveLength(2);
});

it("keeps legacy action retries compatible without treating them as bound venue evidence", async () => {
  const n = await night();
  const body = { type: "arrived", stopPosition: 1 };
  expect((await n.submit(body)).status).toBe(201);
  expect((await n.submit(body)).status).toBe(201);
  const state = (await memoryPlanStore.get(n.id))!;
  expect(state.actions).toHaveLength(1);
  const action = state.actions?.[0];
  if (!action) throw new Error("Expected a legacy arrival action");
  expect(action.routeRevision).toBeUndefined();
  expect(action.venueId).toBeUndefined();
  expect(planVisitedRevealPositions(state)).toEqual([]);
  expect(planBeaconLocation(state, new Date()).current).toBeNull();
});
