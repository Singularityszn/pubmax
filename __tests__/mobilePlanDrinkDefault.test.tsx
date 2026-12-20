// @vitest-environment jsdom

import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null }) }));

import { generatedMapDrinkLane } from "@/lib/pubMap";
import { MobilePlanActivation } from "@/components/plan/MobilePlanActivation";
import type { MapPlanDrinkSelection } from "@/lib/mapPlanDrinkPresentation";
import { inferNightContext } from "@/lib/nightPlanning";
import { writePlannerHandoff } from "@/lib/onboardingFlow";
import { DEFAULT_NIGHT_PROFILE_INPUT } from "@/lib/nightProfile";
import { mirrorAccountNightProfileToDevice, readDeviceNightDrink, writeDeviceNightContext } from "@/lib/nightProfileClient";
import { releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";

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
      drink: { drinkCategory: generatedMapDrinkLane(context), drinkBrand: "", drinkSubtype: "" },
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
  it.each(["low", "medium", "high"] as const)("shows the budget without a %s confidence label", async (level) => {
    confidenceLevel = level;
    await render();
    await generate();
    expect(container.querySelector(".mobilePlannerConfidence strong")).toBeNull();
    expect(container.querySelector(".mobilePlannerConfidence")?.textContent).toContain("No total for this drink.");
  });
  it("keeps an onboarding pint cap separate from the night budget", async () => {
    writePlannerHandoff({ patch: null, budget: "six" });
    await render();
    await generate();
    expect(requests[0]?.context.budgetLimitPence).toBeUndefined();
    expect(requests[0]?.query).toContain("maximum £6 per pint");
  });
  it("keeps the device Wine choice after sign-out and a default-drink response", async () => {
    writeDeviceNightContext({ ...DEFAULT_NIGHT_PROFILE_INPUT.context, drinkCategory: "wine" }, "london");
    mirrorAccountNightProfileToDevice({
      ...DEFAULT_NIGHT_PROFILE_INPUT,
      createdAt: "2026-11-06T12:00:00Z",
      updatedAt: "2026-11-06T12:00:00Z",
    });
    releaseDeviceAccountOwner(localStorage, sessionStorage);
    await render({ drinkCategory: "", drinkBrand: "", drinkSubtype: "" });
    await generate();
    expect(requests).toHaveLength(1);
    expect(container.querySelector(".mobilePlannerConfidence")).not.toBeNull();
    expect(readDeviceNightDrink()?.context.drinkCategory).toBe("wine");
  });

  it("submits a decimal budget through the button and the Go keyboard action", async () => {
    await render(wine, "Quiet in Soho");
    const query = container.querySelector<HTMLInputElement>("#mobile-plan-query")!;
    expect(query.getAttribute("enterkeyhint")).toBe("go");
    const budget = container.querySelector<HTMLInputElement>('input[placeholder="£"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(budget, "22.50");
      budget.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await generate();
    await act(async () => query.form!.requestSubmit());
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(request.query).toBe("Quiet in Soho");
      expect(request.context.budgetLimitPence).toBe(2250);
      expect(request.context.budget).toBe("standard");
    }
  });

  it("sends the selected Wine category for a request without its own drink", async () => {
    await render(wine, "Quiet in Soho");
    await generate();
    expect(requests).toHaveLength(1);
    expect(requests[0]!.context.drinkCategory).toBe("wine");
    expect(container.querySelector(".mobilePlannerConfidence")).not.toBeNull();
    expect(container.querySelector(".mobilePlannerConfidence")?.textContent).not.toContain("£6.15");
    expect(container.querySelector(".mobilePlannerConfidence")?.textContent).not.toContain("one recorded pint");
  });

  it("lets an explicit Gin request override the Wine map default", async () => {
    await render(wine, "Gin in Soho");
    await generate();
    expect(requests[0]!.query).toBe("Gin in Soho");
    expect(requests[0]!.context).not.toHaveProperty("drinkCategory");
    expect(inferNightContext(requests[0]!.query).context.drinkCategory).toBe("gin");
    expect(container.querySelector(".mobilePlannerResult")).not.toBeNull();
  });

  it.each(["Soft drinks in Soho", "Coke in Soho", "Soda in Soho", "Root beer in Soho"])(
    "keeps the explicit %s category with the Alcohol-free chip",
    async (query) => {
      await render(wine, query);
      await act(async () => button("Alcohol-free").click());
      await generate();
      expect(requests).toHaveLength(1);
      expect(requests[0]!.context).toMatchObject({ zeroProof: true });
      // The server infers the lane from the query, so the phone does not repeat it.
      expect(inferNightContext(requests[0]!.query).context).toMatchObject({ drinkCategory: "soft-drink" });
    },
  );

  it("does not turn a Wine request alcoholic when the Alcohol-free chip is selected", async () => {
    await render(wine, "Wine in Soho");
    await act(async () => button("Alcohol-free").click());
    await generate();
    expect(requests[0]!.context.zeroProof).toBe(true);
    expect(requests[0]!.context).not.toHaveProperty("drinkCategory");
  });

  it.each(["Sober in Soho", "No alcohol tonight"])("keeps %s ahead of the alcoholic map default", async (query) => {
    await render(wine, query);
    await generate();
    expect(requests[0]!.context).not.toHaveProperty("drinkCategory");
    expect(inferNightContext(requests[0]!.query).context.zeroProof).toBe(true);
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

  it("refuses a Top shelf Beer default instead of widening it to generic Beer", async () => {
    await render({ drinkCategory: "beer", drinkBrand: "", drinkSubtype: "", topShelfOnly: true }, "Soho");
    await generate();
    expect(requests).toHaveLength(0);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "The planner cannot match Top shelf beer yet. Turn off Top shelf on the map, or name a different drink.",
    );
  });

  it("names every selected refinement in a Top shelf brand refusal", async () => {
    await render({ drinkCategory: "beer", drinkBrand: "guinness", drinkSubtype: "", topShelfOnly: true });
    await generate();
    expect(requests).toHaveLength(0);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "The planner cannot match Top shelf Guinness yet. Turn off the brand and Top shelf on the map, or name a different drink.",
    );
  });

  it("allows an explicit Wine request to replace a Top shelf Beer default", async () => {
    await render({ drinkCategory: "beer", drinkBrand: "", drinkSubtype: "", topShelfOnly: true }, "Wine in Soho");
    await generate();
    expect(requests).toHaveLength(1);
    expect(requests[0]!.context).not.toHaveProperty("drinkCategory");
  });

  it("lets the Alcohol-free chip replace a Top shelf Beer default", async () => {
    await render({ drinkCategory: "beer", drinkBrand: "", drinkSubtype: "", topShelfOnly: true });
    await act(async () => button("Alcohol-free").click());
    await generate();
    expect(requests).toHaveLength(1);
    expect(requests[0]!.context.zeroProof).toBe(true);
  });

  it("allows an explicit Wine request to replace an unsupported Gin brand default", async () => {
    await render({ drinkCategory: "gin", drinkBrand: "sipsmith", drinkSubtype: "" }, "Wine in Soho");
    await generate();
    expect(requests).toHaveLength(1);
    expect(requests[0]!.context).not.toHaveProperty("drinkCategory");
  });

  it("keeps the Alcohol-free map default zero-proof on the next request", async () => {
    await render({ drinkCategory: "alcohol-free", drinkBrand: "", drinkSubtype: "" }, "Soho");
    await generate();
    expect(requests).toHaveLength(1);
    expect(requests[0]!.context.zeroProof).toBe(true);
    expect(requests[0]!.context).not.toHaveProperty("drinkCategory");
  });

  it("keeps an ordinary Beer map request on the original request path", async () => {
    await render({ drinkCategory: "", drinkBrand: "", drinkSubtype: "" });
    await generate();
    expect(requests[0]!.context).not.toHaveProperty("drinkCategory");
  });
});

describe("first-run handoff in the phone planner", () => {
  it("opens on the chosen patch's checked area and carries the budget", async () => {
    // The Clapham patch and a £5 pint cap are separate from a night budget.
    writePlannerHandoff({ patch: { lat: 51.462, lng: -0.138 }, budget: "five" });
    await render(wine);
    const area = container.querySelector<HTMLSelectElement>("select")!;
    expect(area.value).toBe("clapham");
    const maxEach = container.querySelector<HTMLInputElement>('input[placeholder="£"]')!;
    expect(maxEach.value).toBe("");
    await generate();
    expect(requests[0]!.context).toMatchObject({ nightArea: "clapham" });
    expect(requests[0]!.context.budgetLimitPence).toBeUndefined();
    expect(requests[0]!.query).toContain("maximum £5 per pint");
  });


  it("is read once: a second planner opens on its own defaults", async () => {
    writePlannerHandoff({ patch: { lat: 51.5136, lng: -0.1365 }, budget: "five" });
    await render(wine);
    await act(async () => root.unmount());
    root = createRoot(container);
    await render(wine);
    expect(container.querySelector<HTMLSelectElement>("select")!.value).toBe("clapham");
    expect(container.querySelector<HTMLInputElement>('input[placeholder="£"]')!.value).toBe("");
  });

  it("carries no budget for No limit", async () => {
    writePlannerHandoff({ patch: null, budget: "any" });
    await render(wine);
    expect(container.querySelector<HTMLInputElement>('input[placeholder="£"]')!.value).toBe("");
  });

  it("keeps the pint cap separate when the reader changes Stops", async () => {
    writePlannerHandoff({ patch: null, budget: "five" });
    await render(wine);
    const stops = [...container.querySelectorAll<HTMLSelectElement>("select")].find((select) => [...select.options].some((option) => option.value === "5"))!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(stops, "5");
      stops.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.querySelector<HTMLInputElement>('input[placeholder="£"]')!.value).toBe("");
    await generate();
    expect(requests[0]!.query).toContain("maximum £5 per pint");
    expect(requests[0]!.context.budgetLimitPence).toBeUndefined();
  });
});

describe("phone planner with no crawl-ready area", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("preselects nothing, even for the chosen patch, and asks the reader to pick", async () => {
    // Every seeded area's review has lapsed, so none is crawl-ready.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-02-01T12:00:00.000Z"));
    writePlannerHandoff({ patch: { lat: 51.5136, lng: -0.1365 }, budget: "five" });
    await act(async () => root.render(createElement(MobilePlanActivation, {
      cityId: "london", initialNightArea: null, defaultDrinkSelection: wine, onGenerated: vi.fn(),
      currentRoute: { stopIds: [], style: "pint", drink: wine },
    })));

    const area = container.querySelector<HTMLSelectElement>("select")!;
    expect(area.value).toBe("");
    await generate();
    expect(requests).toHaveLength(0);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Pick an area first.");

    await act(async () => {
      area.value = "piccadilly-soho";
      area.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await generate();
    expect(requests[0]!.context).toMatchObject({ nightArea: "piccadilly-soho" });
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

  it("offers one Plan transfer and keeps all three endings available on request", async () => {
    await render(wine, "Quiet in Soho");
    await generate();
    const preview = container.querySelector(".mobilePlannerResult")!;
    const links = preview.querySelectorAll('a[href="/plan?src=mobile-route-preview"]');
    expect(links).toHaveLength(1);
    expect(links[0]?.textContent).toBe("Open in Plan");
    expect(preview.textContent).toContain("Only on this device.");
    const endings = preview.querySelector("details")!;
    expect(endings.open).toBe(false);
    await act(async () => endings.querySelector("summary")!.click());
    expect(endings.open).toBe(true);
    expect(endings.querySelectorAll(".mobilePlannerEndings > div")).toHaveLength(3);
  });
});
