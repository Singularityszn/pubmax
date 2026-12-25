import { describe, expect, it } from "vitest";

import {
  isDrinkShapeArrival,
  shouldOpenPlanningInitially,
} from "@/lib/mapArrival";

describe("drink plan arrivals", () => {
  it.each(["coffee", "wine", "alcohol-free", "beer"])("keeps one or more %s stops in the plan", (drink) => {
    expect(isDrinkShapeArrival(`?mode=build&pubs=venue-a&drink=${drink}`)).toBe(false);
    expect(isDrinkShapeArrival(`?mode=build&pubs=venue-a,venue-a&drink=${drink}`)).toBe(false);
  });
});

describe("shouldOpenPlanningInitially", () => {
  it("opens for the explicit primary planning intent", () => {
    expect(shouldOpenPlanningInitially("suggest", "?plan=1")).toBe(true);
    expect(shouldOpenPlanningInitially("suggest", "?drink=beer&plan=1")).toBe(true);
    expect(shouldOpenPlanningInitially("suggest", "?style=heritage&max=6&plan=1")).toBe(true);
  });
});
