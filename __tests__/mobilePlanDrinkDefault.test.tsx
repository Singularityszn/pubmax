// @vitest-environment jsdom

import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null }) }));

import { initialFilters } from "@/lib/venues";
import { MobilePlanActivation } from "@/components/plan/MobilePlanActivation";
import { filtersForGeneratedPlan, type MapPlanDrinkSelection } from "@/lib/mapPlanDrinkPresentation";
import { inferNightContext } from "@/lib/nightPlanning";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const wine: MapPlanDrinkSelection = { drinkCategory: "wine", drinkBrand: "", drinkSubtype: "" };
let container: HTMLDivElement;
let root: Root;
let requests: Array<{ query?: string; context: Record<string, unknown> }>;
let confidenceLevel: "low" | "medium" | "high";

beforeEach(() => {
  requests = [];
  confidenceLevel = "low";
  localStorage.clear();
  sessionStorage.clear();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      requests.push(body);
      return new Response(JSON.stringify({
        stops: [{ venueId: "venue-a", venueName: "The Pub" }],
        inferredContext: { ...inferNightContext(body.query ?? "").context, ...body.context },
        planningConfidence: { level: confidenceLevel, score: 0.2, routeReady: false, missingEvidence: [], warnings: [], provenance: [] },
        // A non-null amount must still never acquire a pint basis from the UI.
        budgetSummary: { basis: "selected-drink-price-unavailable", estimatedPerPersonPence: 615, totalForGroupPence: 2460, pricedStopCount: 0, unpricedStopCount: 1, budgetLimitPence: null, withinBudget: null },
        routeTotals: { stopCount: 1, straightLineWalkingKm: 0, estimatedWalkingMinutes: 0, distanceBasis: "straight-line" },
        endingRecommendations: [
          { kind: "stay", label: "Stay", reason: "One stop", preselected: true },
          { kind: "food", label: "Food", reason: "Check a menu", preselected: false },
          { kind: "home", label: "Home", reason: "Head home", preselected: false },
        ],
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(null, { status: 404 });
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

function PhonePlanner({ selection }: { selection: MapPlanDrinkSelection }) {
  const [route, setRoute] = useState({ stopIds: [] as string[], drink: selection });
  return createElement(MobilePlanActivation, {
    cityId: "london", initialNightArea: "clapham", defaultDrinkSelection: route.drink,
    currentRoute: { ...route, style: "pint" },
    onGenerated: ({ stops, context }) => setRoute({
      stopIds: stops.map((stop) => stop.venueId),
      drink: filtersForGeneratedPlan(initialFilters, context),
    }),
  });
}

async function render(selection = wine, query = "") {
  await act(async () => root.render(createElement(PhonePlanner, { selection })));
  if (query) {
    const input = container.querySelector<HTMLInputElement>("#mobile-plan-query")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, query);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
}

function button(text: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.trim() === text);
  if (!match) throw new Error(`Missing ${text} button.`);
  return match;
}

async function generate() {
  await act(async () => button("Make a plan").click());
}

describe("map drink default in the phone planner", () => {
  it("sends the selected Wine category for a request without its own drink", async () => {
    await render(wine, "Quiet in Soho");
    await generate();
    expect(requests).toHaveLength(1);
    expect(requests[0]!.context.drinkCategory).toBe("wine");
    expect(container.querySelector(".mobilePlannerConfidence")).not.toBeNull();
    expect(container.querySelector(".mobilePlannerConfidence")?.textContent).not.toContain("£6.15");
    expect(container.querySelector(".mobilePlannerConfidence")?.textContent).not.toContain("one recorded pint");
  });

  it("keeps the selected beer when the request names only a place and a mood", async () => {
    await render({ drinkCategory: "beer", drinkBrand: "guinness", drinkSubtype: "" }, "Quiet in Soho");
    await generate();
    expect(requests[0]!.context).toMatchObject({ drinkCategory: "beer", beerId: "guinness" });
    expect(container.querySelector(".mobilePlannerConfidence")).not.toBeNull();
  });

  it("lets the Alcohol-free chip override the map default", async () => {
    await render();
    await act(async () => button("Alcohol-free").click());
    await generate();
    expect(requests[0]!.context.zeroProof).toBe(true);
    expect(requests[0]!.context).not.toHaveProperty("drinkCategory");
  });

  it("refuses an unsupported brand default instead of widening it to generic Gin", async () => {
    await render({ drinkCategory: "gin", drinkBrand: "sipsmith", drinkSubtype: "" });
    await generate();
    expect(requests).toHaveLength(0);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("The planner cannot match Sipsmith yet.");
  });
});

describe("the route preview next step", () => {
  it("withdraws the old quote and transfer when the drink or request changes at the same stops", async () => {
    const showRoute = async (drink: MapPlanDrinkSelection) => {
      await act(async () => root.render(createElement(MobilePlanActivation, {
        cityId: "london", initialNightArea: "clapham", defaultDrinkSelection: drink, onGenerated: vi.fn(),
        currentRoute: { stopIds: ["venue-a"], drink, style: "pint" },
      })));
    };
    const quote = () => container.querySelector(".mobilePlannerConfidence");
    const transfer = () => container.querySelector('a[href="/plan?src=mobile-route-preview"]');
    await showRoute(wine);
    await generate();
    expect(transfer()).not.toBeNull();
    await showRoute({ ...wine, drinkCategory: "coffee" });
    expect(quote()).toBeNull();
    expect(transfer()).toBeNull();
    await generate();
    expect(transfer()).not.toBeNull();
    await act(async () => button("Step-free").click());
    expect(quote()).toBeNull();
    expect(transfer()).toBeNull();
  });
});
