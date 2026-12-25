import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { PlanAnchorMetadata, PlanStopDTO } from "@/lib/plan";
import { planRouteReady } from "@/lib/plan";
import { __resetMemoryPlans, memoryPlanStore, recoverMemoryPlanMembership } from "@/lib/planStore";
import { defined } from "@/__tests__/helpers/defined";

const ANCHOR_ONLY: PlanAnchorMetadata = { venueId: "venue-a", source: "near", outcome: "anchor-only" };

function createInput(stops: Array<{ venueId: string; venueName: string }>) {
  return { title: "Tonight", startTime: "2026-07-24T19:00:00.000Z", creatorName: "Host", stops };
}

function routeStops(): PlanStopDTO[] {
  return [
    { venueId: "venue-a", venueName: "Venue A", position: 0 },
    { venueId: "venue-b", venueName: "Venue B", position: 1 },
    { venueId: "venue-c", venueName: "Venue C", position: 2 },
  ];
}

async function createAnchorOnly() {
  const result = await memoryPlanStore.create(
    createInput([{ venueId: "venue-a", venueName: "Venue A" }]),
    { idempotencyKey: "op-lifecycle-1", anchor: ANCHOR_ONLY },
  );
  if (!result.ok) throw new Error(result.error);
  return result;
}

describe("grounded one-Stop Plan lifecycle", () => {
  beforeEach(() => __resetMemoryPlans());
  afterEach(() => __resetMemoryPlans());

  it("upgrades the same Plan identity one-to-three, keeping crew and date", async () => {
    const created = await createAnchorOnly();
    const planId = created.plan.plan.id;
    const startTime = created.plan.plan.startTime;
    const crewCount = created.plan.crew.length;

    const upgraded = await memoryPlanStore.update(planId, created.memberToken, {
      stops: routeStops(),
      expectedRouteRevision: 1,
      groundedUpgrade: true,
    });
    if (!upgraded.ok) throw new Error(upgraded.error);
    expect(upgraded.plan.plan.id).toBe(planId);
    expect(upgraded.plan.plan.startTime).toBe(startTime);
    expect(upgraded.plan.crew).toHaveLength(crewCount);
    expect(upgraded.plan.stops).toHaveLength(3);
    expect(defined(upgraded.plan.stops[0]).venueId).toBe("venue-a");
    expect(upgraded.plan.plan.outcome).toBe("route");
    expect(upgraded.plan.plan.routeReadyAt).toEqual(expect.any(String));
    expect(planRouteReady(upgraded.plan.plan, upgraded.plan.stops.length)).toBe(true);
  });

  it("replays an identical anchored create and conflicts on a changed anchor", async () => {
    const first = await createAnchorOnly();
    const replay = await memoryPlanStore.create(
      createInput([{ venueId: "venue-a", venueName: "Venue A" }]),
      { idempotencyKey: "op-lifecycle-1", anchor: ANCHOR_ONLY },
    );
    if (!replay.ok) throw new Error(replay.error);
    expect(replay.created).toBe(false);
    expect(replay.plan.plan.id).toBe(first.plan.plan.id);

    const changed = await memoryPlanStore.create(
      createInput([{ venueId: "venue-z", venueName: "Venue Z" }]),
      { idempotencyKey: "op-lifecycle-1", anchor: { venueId: "venue-z", source: "pal", outcome: "anchor-only" } },
    );
    expect(changed).toEqual({ ok: false, error: "conflict" });
  });
});

describe("characterisation: memory store lifecycle", () => {
  beforeEach(() => __resetMemoryPlans());
  afterEach(() => __resetMemoryPlans());

  it("refuses crew status from a rotated-out token and accepts the replacement", async () => {
    const created = await createAnchorOnly();
    const id = created.plan.plan.id;
    const guest = await memoryPlanStore.join(id, "Guest", { collaborationAuthorized: true, idempotencyKey: "join-rotate-1", userId: "guest-account" });
    if (!guest.ok) throw new Error(guest.error);
    expect(recoverMemoryPlanMembership(id, "guest-account", "replacement-token")).not.toBeNull();
    expect(await memoryPlanStore.updatePresence(id, guest.memberToken, "running_late")).toEqual({ ok: false, error: "forbidden" });
    const late = await memoryPlanStore.updatePresence(id, "replacement-token", "running_late");
    if (!late.ok) throw new Error(late.error);
    expect(late.plan.crew.find((member) => member.name === "Guest")?.status).toBe("running_late");
  });
});
