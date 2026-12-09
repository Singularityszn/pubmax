import { expect } from "vitest";

const GET_HOME = {
  ending: "get_home",
  endingSelection: { kind: "get_home", optionId: "transport:nearest-station", evidenceSnapshot: { label: "Nearest station", confidence: "unknown" } },
} as const;

/** A finished Plan with one arrival and its pending recap, its host seat claimed by `owner` when one is named. */
export async function completedPlanRecap(input: {
  title: string;
  stops: Array<{ venueId: string; venueName: string }>;
  owner?: string;
}) {
  const { planMemberIdentity, planStore } = await import("@/lib/planStore");
  const { claimPlanMembership } = await import("@/lib/planCrewIdentity");
  const { pendingPlanRecapFromCompletion } = await import("@/lib/planRecap");
  const store = planStore();
  const created = await store.create({ title: input.title, creatorName: "Alice", startTime: "2026-10-28T19:00:00.000Z", stops: input.stops });
  if (!created.ok) throw new Error("Plan fixture failed");
  const planId = created.plan.plan.id;
  if (input.owner) {
    const host = await planMemberIdentity(planId, created.memberToken);
    expect(await claimPlanMembership(planId, host!.memberId, input.owner)).toBe("claimed");
  }
  const arrival = { type: "arrived", stopPosition: 0, idempotencyKey: `recap-arrival-${planId}` } as const;
  expect((await store.addAction(planId, created.memberToken, arrival)).ok).toBe(true);
  const completed = await store.complete(planId, created.memberToken, { ...GET_HOME, expectedRouteRevision: 1 });
  if (!completed.ok) throw new Error("Completion fixture failed");
  return { planId, memberToken: created.memberToken, completion: completed.completion, recap: pendingPlanRecapFromCompletion(completed.completion, input.title) };
}
