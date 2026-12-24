import { afterEach, describe, expect, it } from "vitest";

import type { SavedPlanSummary } from "@/lib/authorCrawlList";
import { DEFAULT_PLAN_COMPOSER_TITLE, type PlanStopDTO } from "@/lib/plan";
import { memoryPlans, type MemoryPlan } from "@/lib/planMemory.server";
import { savedNight } from "@/lib/savedNight";
import { listOwnSavedPlans } from "@/lib/savedPlans.server";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const OWNER = "owner-account";
const ARNOS: PlanStopDTO = { venueId: "venue-xjf3n0", venueName: "Arnos Arms", position: 0 };
const ELEPHANT: PlanStopDTO = { venueId: "venue-3h52h", venueName: "The Elephant Inn", position: 1 };

const mysterySettings = globalThis as typeof globalThis & { __pubmaxPlanPresentation?: Map<string, boolean> };

function keep(id: string, title: string, stops: PlanStopDTO[], startTime = "2026-10-26T18:00:00.000Z") {
  memoryPlans.set(id, {
    plan: { id, title, startTime, createdAt: startTime, status: "ready" },
    stops, crew: [], context: null, actions: [], ending: null, completion: null, inviteToken: id, ownerUserId: OWNER,
  } satisfies MemoryPlan);
}

async function onlyRow(): Promise<SavedPlanSummary> {
  const page = await listOwnSavedPlans(OWNER, 0);
  expect(page?.total).toBe(1);
  return page!.plans[0]!;
}

afterEach(() => {
  memoryPlans.clear();
  mysterySettings.__pubmaxPlanPresentation?.clear();
});

describe("a saved crawl on its owner's profile", () => {
  it("names a crawl the app titled by its route, in stop order", async () => {
    keep("one", DEFAULT_PLAN_COMPOSER_TITLE, [ELEPHANT, ARNOS]);
    const night = savedNight(await onlyRow(), NOW);
    expect(night).toMatchObject({ name: "Arnos Arms to The Elephant Inn", when: "Mon 26 Oct · 18:00 · 2 stops" });
    expect(night.shape).toHaveLength(2);
  });

  it("keeps a title the person wrote", async () => {
    keep("one", "Mia's birthday", [ARNOS]);
    expect(savedNight(await onlyRow(), NOW)).toMatchObject({ name: "Mia's birthday", route: "Arnos Arms", when: "Mon 26 Oct · 18:00 · 1 stop", shape: null });
  });

  it("keeps later stops in their mystery envelopes", async () => {
    keep("one", DEFAULT_PLAN_COMPOSER_TITLE, [ARNOS, ELEPHANT]);
    mysterySettings.__pubmaxPlanPresentation!.set("one", true);
    const row = await onlyRow();
    expect(JSON.stringify(row)).not.toContain("Elephant");
    expect(savedNight(row, NOW)).toMatchObject({ name: "Arnos Arms", when: "Mon 26 Oct · 18:00 · 2 stops", shape: null });
  });

  it("draws no route when a stop has no place", async () => {
    keep("one", DEFAULT_PLAN_COMPOSER_TITLE, [ARNOS, { venueId: "gone", venueName: "Lost Arms", position: 1 }]);
    expect(savedNight(await onlyRow(), NOW)).toMatchObject({ name: "Arnos Arms to Lost Arms", shape: null });
  });

  it("falls back to the date, with the year when it is another year", async () => {
    keep("one", DEFAULT_PLAN_COMPOSER_TITLE, [], "2027-01-02T19:30:00.000Z");
    expect(savedNight(await onlyRow(), NOW)).toMatchObject({ name: "Saturday 2 January 2027", when: "19:30", route: null });
  });
});
