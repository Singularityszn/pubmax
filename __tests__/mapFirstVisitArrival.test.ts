import { afterEach, describe, expect, it, vi } from "vitest";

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

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  };
}

afterEach(() => {
  vi.useRealTimers();
  setMapFirstVisitArrivalCardVisible(false);
  setFairPintSession(false);
});

describe("mapFirstVisitArrival", () => {
  it("shows only after pins reveal and only once per device", () => {
    const storage = makeMemoryStorage();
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
    const storage = makeMemoryStorage();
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
    const session = makeMemoryStorage();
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
