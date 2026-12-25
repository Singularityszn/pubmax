import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/planStore", async (original) => (await import("./helpers/planSeatAccount")).seatsActForTheirHolder(await original<typeof import("@/lib/planStore")>()));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/planInviteRsvpAccount.server", async (original) => (await import("./helpers/inviteRsvpAccount")).signedInPlanSaves(await original<typeof import("@/lib/planInviteRsvpAccount.server")>()));

// Memory-backed seam (no Supabase); rate limiter and server-env guards
// neutralised the same way the sibling plan-collaboration route tests do, so the
// in-memory store/limiter paths run deterministically.
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: async () => false };
});

import { __resetPlanCollaboration, planCollaborationStore, type PlanVibeVote } from "@/lib/planCollaborationStore";
import { __resetMemoryPlans, memoryPlanStore } from "@/lib/planStore";
import { tallyVibeVotes, vibeTallyLine } from "@/lib/vibeTally";
import type { VibeChipId } from "@/lib/vibeChips";

const stops = [
  { venueId: "venue-a", venueName: "A", position: 0 },
  { venueId: "venue-b", venueName: "B", position: 1 },
  { venueId: "venue-c", venueName: "C", position: 2 },
];

beforeEach(() => {
  __resetMemoryPlans();
  __resetPlanCollaboration();
});

describe("vibe vote storage (plan-collaboration seam)", () => {

  it("admits only the host or a collaboration-authorized guest", async () => {
    const created = await memoryPlanStore.create({ title: "Auth night", startTime: "2026-07-19T19:00:00.000Z", creatorName: "Host", stops });
    if (!created.ok) throw new Error("plan setup failed");
    const legacy = await memoryPlanStore.join(created.plan.plan.id, "Legacy", { collaborationAuthorized: false });
    if (!legacy.ok) throw new Error("legacy join failed");
    const store = planCollaborationStore();
    // A read-only public-link guest cannot vote.
    expect(await store.recordVibeVote(created.plan.plan.id, legacy.memberToken, "bender", "auth-legacy")).toMatchObject({ ok: false, error: "forbidden" });
    // A token that belongs to no member cannot vote.
    expect(await store.recordVibeVote(created.plan.plan.id, "not-a-member-token", "bender", "auth-stranger")).toMatchObject({ ok: false, error: "forbidden" });
    // The host can.
    expect(await store.recordVibeVote(created.plan.plan.id, created.memberToken, "bender", "auth-host")).toMatchObject({ ok: true });
  });
});

describe("vibe tally line (share-card copy)", () => {
  const line = (votes: VibeChipId[]) => vibeTallyLine(tallyVibeVotes(votes.map((vibe) => ({ vibe }))));

  it("jabs the lone dissenter only when exactly one vote is out of step", () => {
    expect(line(["bender", "bender", "bender", "quiet"])).toBe("3 of the lot voted Big one tonight, 1 person voted Quiet pint");
  });
});

// Type-only touch so the exported vote shape stays covered by this suite.
const _shape: PlanVibeVote = { planId: "p", memberId: "m", vibe: "bender", createdAt: "2026-07-19T00:00:00.000Z" };
void _shape;
