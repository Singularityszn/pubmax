import { afterEach, describe, expect, it, vi } from "vitest";

import { memoryStorage } from "@/__tests__/helpers/memoryStorage";
import {
  MAP_FIRST_VISIT_ARRIVAL_KEY,
  dismissMapFirstVisitArrival,
  hasDismissedMapFirstVisitArrival,
  mapFirstVisitArrivalBlocksConsent,
  searchHasPlanHandoffParams,
  searchSuppressesMapFirstVisitArrival,
  setMapFirstVisitArrivalCardVisible,
  shouldShowMapFirstVisitArrival,
} from "@/lib/mapFirstVisitArrival";
import { setFairPintSession } from "@/lib/fairPint";
import {
  claimPromptBudget,
  hasPromptBudgetFor,
  locationAllowsInterruptivePrompt,
} from "@/lib/promptBudget";

afterEach(() => {
  vi.useRealTimers();
  setMapFirstVisitArrivalCardVisible(false);
  setFairPintSession(false);
});

describe("mapFirstVisitArrival", () => {

  it("shows only after pins reveal and only once per device", () => {
    const storage = memoryStorage();
    expect(
      shouldShowMapFirstVisitArrival({
        pinsRevealed: false,
        search: "",
        storage,
      }),
    ).toBe(false);
    expect(
      shouldShowMapFirstVisitArrival({
        pinsRevealed: true,
        search: "",
        storage,
      }),
    ).toBe(true);
    dismissMapFirstVisitArrival(storage);
    expect(hasDismissedMapFirstVisitArrival(storage)).toBe(true);
    expect(
      shouldShowMapFirstVisitArrival({
        pinsRevealed: true,
        search: "",
        storage,
      }),
    ).toBe(false);
    expect(storage.getItem(MAP_FIRST_VISIT_ARRIVAL_KEY)).toMatch(/^dismissed:\d+$/);
  });

  it("suppresses for planner handoff and explicit map intent", () => {
    const storage = memoryStorage();
    expect(searchHasPlanHandoffParams("?query=quiet+in+clapham")).toBe(true);
    expect(searchHasPlanHandoffParams("?occasion=date-night")).toBe(true);
    expect(searchHasPlanHandoffParams("?describe=riverside")).toBe(true);
    expect(searchSuppressesMapFirstVisitArrival("?sel=venue-1")).toBe(true);
    expect(
      shouldShowMapFirstVisitArrival({
        pinsRevealed: true,
        search: "?query=quiet+in+clapham",
        storage,
      }),
    ).toBe(false);
  });

  it("blocks install prompts while the arrival card is visible", () => {
    const session = memoryStorage();
    expect(locationAllowsInterruptivePrompt()).toBe(true);
    expect(hasPromptBudgetFor("a2hs", session)).toBe(true);
    setMapFirstVisitArrivalCardVisible(true);
    expect(mapFirstVisitArrivalBlocksConsent()).toBe(true);
    expect(locationAllowsInterruptivePrompt()).toBe(false);
    expect(hasPromptBudgetFor("a2hs", session)).toBe(
      false,
    );
    expect(claimPromptBudget("a2hs", session)).toBe(false);
    setMapFirstVisitArrivalCardVisible(false);
    expect(locationAllowsInterruptivePrompt()).toBe(true);
    expect(claimPromptBudget("a2hs", session)).toBe(true);
  });
});
