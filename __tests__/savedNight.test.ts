import { afterEach, describe, expect, it } from "vitest";

import { readSavedPlanPage, type SavedPlanSummary } from "@/lib/authorCrawlList";
import type { PlanStopDTO } from "@/lib/plan";
import { memoryPlans, type MemoryPlan } from "@/lib/planMemory.server";
import {
  DEFAULT_PLAN_COMPOSER_TITLE,
  isOwnCrawlTitle,
} from "@/lib/planTitles";
import { savedNight } from "@/lib/savedNight";
import { listOwnSavedPlans } from "@/lib/savedPlans.server";

const NOW = Date.parse("2026-12-24T12:00:00Z");
const OWNER = "owner-account";
const ARNOS: PlanStopDTO = { venueId: "venue-xjf3n0", venueName: "Arnos Arms", position: 0 };

const mysterySettings = globalThis as typeof globalThis & { __pubmaxPlanPresentation?: Map<string, boolean> };

function keep(id: string, title: string, stops: PlanStopDTO[], startTime = "2026-10-26T18:00:00.000Z") {
  memoryPlans.set(id, {
    plan: { id, title, startTime, createdAt: startTime, status: "ready" },
    stops, crew: [], context: null, actions: [], ending: null, completion: null, inviteToken: id, ownerUserId: OWNER,
  } satisfies MemoryPlan);
}

/** The row with its no-break spaces shown as plain ones. */
function shown(plan: SavedPlanSummary) {
  const night = savedNight(plan, NOW);
  return { ...night, when: night.when.replaceAll("\u00a0", " ") };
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
  it("draws no route when a stop has no place", async () => {
    keep("one", DEFAULT_PLAN_COMPOSER_TITLE, [ARNOS, { venueId: "gone", venueName: "Lost Arms", position: 1 }]);
    expect(shown(await onlyRow())).toMatchObject({ name: "Arnos Arms to Lost Arms", shape: null });
  });

  it("reads a row from before stops were sent, and claims no stops", () => {
    const old = { id: "one", startTime: "2026-10-26T18:00:00.000Z" };
    const page = readSavedPlanPage({ plans: [{ ...old, title: DEFAULT_PLAN_COMPOSER_TITLE }, { ...old, title: "Mia's birthday" }], total: 2 });
    expect(page?.plans.map(shown)).toMatchObject([
      { name: "Monday 26 October", when: "18:00", route: null, shape: null, photos: [] },
      { name: "Mia's birthday", when: "Mon 26 Oct · 18:00", route: null },
    ]);
  });
});

it("reads neither default as a title the person gave their crawl", () => {
  expect(["", "Tonight, sorted", DEFAULT_PLAN_COMPOSER_TITLE, "Mia's birthday"].map(isOwnCrawlTitle)).toEqual([false, false, false, true]);
});
