import { beforeEach, describe, expect, it, vi } from "vitest";

import { NIGHT_AREAS } from "@/lib/nightAreas";
import type { PlanState } from "@/lib/plan";
import type { PlanReadResult } from "@/lib/planStore";
import { defined } from "@/__tests__/helpers/defined";

// Astra F09 (6 Sep 2026): /plan carried no metadata of its own beyond a title,
// so every share of the planner unfurled as the homepage (og:url
// https://pubmaxxing.com, the site-wide title and description), and the blank
// composer was indexable.

const AREA = defined(NIGHT_AREAS[0]);
const PLAN_ID = "11111111-1111-4111-8111-111111111111";

const planRead = vi.fn<(id: string) => Promise<PlanReadResult>>();
const vibeTally = vi.fn();

vi.mock("@/lib/planStore", () => ({
  readMemoryPlanShortlist: () => null,
  planStore: () => ({ read: planRead }),
}));
vi.mock("@/lib/planCollaborationStore", () => ({
  planCollaborationStore: () => ({ vibeTally }),
}));

function planState(overrides: Partial<PlanState> = {}): PlanState {
  return {
    plan: {
      id: PLAN_ID,
      title: "Dave's stag do, SECRET ROUTE",
      startTime: "2026-07-24T19:00:00.000Z",
      createdAt: "2026-07-24T12:00:00.000Z",
      status: "ready",
      outcome: "route",
      routeReadyAt: "2026-07-24T12:00:00.000Z",
    },
    stops: [
      { venueId: "venue-the-dove", venueName: "The Dove", position: 0 },
      { venueId: "venue-the-anchor", venueName: "The Anchor", position: 1 },
    ],
    crew: [
      { id: "c1", name: "Dave" },
      { id: "c2", name: "Priya" },
    ] as PlanState["crew"],
    context: { nightArea: AREA.slug } as PlanState["context"],
    actions: [],
    ending: null,
    ...overrides,
  };
}

describe("/plan/[id], the public invitation card", () => {
  beforeEach(() => {
    planRead.mockReset();
    vibeTally.mockReset();
    vibeTally.mockResolvedValue({ ok: false });
  });

  async function metadataFor(state: PlanState | null) {
    planRead.mockResolvedValue(state ? { status: "found", state } : { status: "absent" });
    const { generateMetadata } = await import("@/app/plan/[id]/page");
    return generateMetadata({
      params: Promise.resolve({ id: PLAN_ID }),
      searchParams: Promise.resolve({}),
    });
  }

  it("never carries the user's title, the crew or a venue", async () => {
    const metadata = await metadataFor(planState());
    const serialized = JSON.stringify(metadata);
    expect(serialized).not.toContain("SECRET ROUTE");
    expect(serialized).not.toContain("Dave");
    expect(serialized).not.toContain("Priya");
    expect(serialized).not.toContain("The Dove");
    expect(serialized).not.toContain("The Anchor");
  });

  it("renders only the safe fallback for a plan with no area and no route", async () => {
    const metadata = await metadataFor(
      planState({ context: null, stops: [], crew: [] }),
    );
    expect(String(metadata.openGraph?.title)).toBe("Your night out");
    expect(JSON.stringify(metadata)).not.toContain("SECRET ROUTE");
  });

  it("answers a plan that is gone without describing one", async () => {
    const metadata = await metadataFor(null);
    expect(String(metadata.title)).toContain("Plan not found");
    expect(metadata.openGraph).toBeUndefined();
    expect(metadata.robots).toMatchObject({ index: false });
  });

  it("is noindex and follow: one crew's night is not a search result", async () => {
    const metadata = await metadataFor(planState());
    expect(metadata.robots).toMatchObject({ index: false, follow: true });
  });
});
