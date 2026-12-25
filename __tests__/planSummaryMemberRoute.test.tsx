// @vitest-environment jsdom

// Two rules about the route a member is looking at.
//
// F-32 THE PREVIEW ASK IS LATCHED. `loadingPreview` is rendered state, so it
// lags the click that set it, and two taps in one task both POSTed
// /api/plans/generate; on an anchored plan both then reached
// `writePendingRoute`. This is the shape M03 already fixed on the save path.
//
// F-30 A FRESHER CANONICAL IS ADOPTED. `PlanSummaryMember` seeded its route
// from props once, so the second member read #1521 was written to add - the one
// the capability landing fires - was dropped on the floor: a route another
// device had just saved arrived in `state` and never reached the screen, and
// the editor then PATCHed with a stale `expectedRouteRevision`.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const capability = vi.hoisted(() => ({ token: "member-token", role: "host" as "host" | "guest" }));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "host" }, session: null, identityResolved: true }),
}));
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({ user: { id: "host" }, session: null, identityResolved: true }),
}));
vi.mock("@/lib/activePlan", () => ({
  markActivePlan: vi.fn(),
  setActivePlanRole: vi.fn(),
}));
vi.mock("@/lib/planSessionCapability", () => ({
  fetchPlanSeat: (input: string, init?: RequestInit, options?: { seat?: string }) => fetch(input, options?.seat ? { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), authorization: `Bearer ${options.seat}` } } : init),
  parsePlanCapabilitySnapshot: () => ({
    token: capability.token,
    collaborationAuthorized: true,
    role: capability.role,
  }),
  planCapabilityEvent: (id: string) => `pubmax:plan-capability:${id}`,
  readPlanCapabilitySnapshot: () => `${capability.token}|1|${capability.role}`,
  restorePlanCapability: vi.fn().mockResolvedValue(null),
  writePlanCapability: vi.fn(),
}));
// The children are not what these two rules are about; the route list is.
vi.mock("@/components/plan/PlanRoute", () => ({
  default: ({ stops }: { stops: ReadonlyArray<{ venueId: string; venueName: string; selectedDrinkPriceEvidence?: { category: string; pence: number } }> }) =>
    createElement(
      "ol",
      { "data-testid": "plan-route" },
      stops.map((stop) => createElement("li", { key: stop.venueId },
        stop.venueName,
        stop.selectedDrinkPriceEvidence
          ? createElement("span", { "data-testid": "saved-drink-price" }, `${stop.selectedDrinkPriceEvidence.category}:${stop.selectedDrinkPriceEvidence.pence}`)
          : null)),
    ),
}));
vi.mock("@/components/plan/PlanCollaborationPanel", () => ({ default: ({ draftStops }: { draftStops: unknown[] }) => createElement("pre", { "data-testid": "proposal-draft" }, JSON.stringify(draftStops)) }));
vi.mock("@/components/round/RoundStarter", () => ({ default: () => null }));

import PlanSummary from "@/components/plan/PlanSummary";
import { PLAN_PENDING_ROUTE_PREFIX } from "@/components/plan/PlanSummary";
import type { PlanPrivacyPreviewDTO } from "@/lib/planPrivacy";

const PLAN = "6ab5ca40-836b-4970-9477-d1779fdd31ab";

const preview: PlanPrivacyPreviewDTO = {
  hostDisplayName: "Sam",
  areaName: "Soho",
  startLabel: "18:30",
  stopCount: 3,
  vibeLabel: null,
  accessibilitySummary: null,
  routeReady: true,
  visibility: "preview",
};

function memberState(
  stopNames: readonly string[],
  routeRevision: number,
  drinkPreference: { drinkCategory?: string | null; zeroProof?: boolean } = {},
) {
  return {
    plan: {
      id: PLAN,
      title: "Thursday, sorted",
      startTime: "2026-07-16T17:30:00.000Z",
      createdAt: "2026-07-11T12:00:00.000Z",
      routeRevision,
    },
    stops: stopNames.map((venueName, index) => ({
      venueId: `v-${venueName.toLowerCase().replace(/\W+/g, "-")}`,
      venueName,
      position: index + 1,
    })),
    crew: [],
    context: { nightArea: "soho", stopCount: 3, ...drinkPreference },
  };
}

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
    body: null,
  } as unknown as Response;
}

function renderedStops(): string[] {
  return Array.from(container.querySelectorAll('[data-testid="plan-route"] li'))
    .map((row) => row.textContent ?? "");
}

function editControl(): HTMLButtonElement {
  const control = container.querySelector<HTMLButtonElement>("button.planSummary__edit");
  if (!control) throw new Error("the route edit control did not render");
  return control;
}

beforeEach(() => {
  capability.token = "member-token";
  capability.role = "host";
  window.localStorage.removeItem(`${PLAN_PENDING_ROUTE_PREFIX}${PLAN}`);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function mountWithMemberRead(state: unknown): Promise<void> {
  await act(async () => {
    root.render(createElement(PlanSummary, { planId: PLAN, initialPreview: preview }));
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(renderedStops().length).toBeGreaterThan(0);
  void state;
}

describe("finished Plan routes", () => {

  it("hides a finished route when a guest loses their seat before the next read resolves", async () => {
    capability.role = "guest";
    const saved = memberState(["The George", "The Swan"], 1);
    let resolveRead!: (value: Response) => void;
    const pending = new Promise<Response>((resolve) => { resolveRead = resolve; });
    vi.stubGlobal("fetch", vi.fn(async () => capability.token ? jsonResponse({ ...saved, ending: "get_home" }) : pending));
    await mountWithMemberRead(null);
    expect(container.querySelector(".planMystery, .planSummary__edit")).toBeNull();

    capability.token = "";
    await act(async () => { window.dispatchEvent(new Event(`pubmax:plan-capability:${PLAN}`)); });
    expect(renderedStops()).toEqual([]);
    await act(async () => resolveRead(jsonResponse(preview)));
    expect(renderedStops()).toEqual([]);
  });
});

describe("the route preview ask", () => {

  it("lets the host skip a packed first pub only after reviewing the new meeting place", async () => {
    const initial = memberState(["The George", "The Swan"], 4);
    const saved = memberState(["The Swan"], 5);
    const write = vi.fn();
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (_input, init) => {
      if (init?.method !== "PATCH") return jsonResponse(initial);
      write(JSON.parse(String(init.body)));
      return jsonResponse(saved);
    }));
    await mountWithMemberRead(initial);
    const press = async (label: string) => {
      const button = [...container.querySelectorAll("button")].find((node) => node.textContent === label);
      expect(button, label).toBeDefined();
      await act(async () => button!.click());
    };
    await press("First pub packed? Skip to stop 2");
    expect(container.textContent).toContain("Meet at The Swan instead.");
    await press("Discard changes");
    expect(renderedStops()).toEqual(["The George", "The Swan"]);
    expect(write).not.toHaveBeenCalled();
    await press("First pub packed? Skip to stop 2");
    await press("Save route changes");
    expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      expectedRouteRevision: 4,
      stops: [expect.objectContaining({ venueId: "v-the-swan" })],
    }));
    expect(renderedStops()).toEqual(["The Swan"]);
  });

  it("adopts another tab's saved route and revision before the next edit", async () => {
    const initial = memberState(["The George", "The Swan", "The Crown"], 1);
    const saved = memberState(["The George", "The Lamb", "The Crown"], 2);
    let server = initial;
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) => jsonResponse(init?.method === "PATCH" ? saved : server === initial || new Headers(init?.headers).get("authorization") === "Bearer member-token" ? server : preview));
    vi.stubGlobal("fetch", fetchMock);
    await mountWithMemberRead(initial);
    await act(async () => editControl().click());
    await vi.waitFor(() => expect(container.querySelector('button[aria-label="Remove The Swan"]')).not.toBeNull());
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Remove The Swan"]')!.click());

    const key = `${PLAN_PENDING_ROUTE_PREFIX}${PLAN}`;
    const oldValue = localStorage.getItem(key);
    server = saved;
    await act(async () => {
      localStorage.removeItem(key);
      window.dispatchEvent(new StorageEvent("storage", { key, oldValue, newValue: null, storageArea: localStorage }));
    });
    expect([...container.querySelectorAll(".planStop__name")].map((stop) => stop.textContent)).toEqual(["The George", "The Lamb", "The Crown"]);
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Remove The Lamb"]')!.click());
    const save = [...container.querySelectorAll("button")].find((button) => button.textContent === "Save route changes");
    await act(async () => save!.click());
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({ expectedRouteRevision: 2 });
  });

  it("keeps editing blocked when a refresh returns a public preview", async () => {
    const initial = memberState(["The George", "The Swan", "The Crown"], 1);
    let publicRead = false;
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => jsonResponse(publicRead ? preview : initial)));
    await mountWithMemberRead(initial);
    publicRead = true;
    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: `${PLAN_PENDING_ROUTE_PREFIX}${PLAN}`, newValue: null, storageArea: localStorage }));
    });
    expect(renderedStops()).toEqual(["The George", "The Swan", "The Crown"]);
    expect(editControl().disabled).toBe(true);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not refresh the saved route");
  });

  it("discards a stale draft created during refresh without overwriting the saved route", async () => {
    const initial = memberState(["The George", "The Swan", "The Crown"], 1);
    const saved = memberState(["The George", "The Lamb", "The Crown"], 2);
    let resolveRefresh!: (response: Response) => void;
    const refresh = new Promise<Response>((resolve) => { resolveRefresh = resolve; });
    let refreshing = false;
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
      if (init?.method === "PATCH") return jsonResponse(saved);
      return refreshing ? refresh : jsonResponse(initial);
    });
    vi.stubGlobal("fetch", fetchMock);
    await mountWithMemberRead(initial);
    await act(async () => editControl().click());
    await vi.waitFor(() => expect(container.querySelector('button[aria-label="Remove The Swan"]')).not.toBeNull());
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Remove The Swan"]')!.click());
    const key = `${PLAN_PENDING_ROUTE_PREFIX}${PLAN}`;
    const oldValue = localStorage.getItem(key)!;
    refreshing = true;
    await act(async () => {
      localStorage.removeItem(key);
      window.dispatchEvent(new StorageEvent("storage", { key, oldValue, newValue: null, storageArea: localStorage }));
    });
    expect(container.querySelector('button[aria-label="Remove The Swan"]')?.matches(":disabled")).toBe(true);
    await act(async () => {
      localStorage.setItem(key, oldValue);
      window.dispatchEvent(new StorageEvent("storage", { key, oldValue: null, newValue: oldValue, storageArea: localStorage }));
      resolveRefresh(jsonResponse(saved));
    });
    expect([...container.querySelectorAll(".planStop__name")].map((stop) => stop.textContent)).toEqual(["The George", "The Lamb", "The Crown"]);
    const save = [...container.querySelectorAll("button")].find((button) => button.textContent === "Save route changes");
    if (save && !save.disabled) await act(async () => save.click());
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("keeps the chosen first pub while saving a hand edit", async () => {
    const initial = memberState(["The George", "The Swan", "The Crown"], 1);
    const state = { ...initial, plan: { ...initial.plan, anchorVenueId: "v-the-george", anchorSource: "near", outcome: "route" } };
    const saved = { ...state, plan: { ...state.plan, routeRevision: 2 }, stops: [state.stops[0], state.stops[2]] };
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) => jsonResponse(init?.method === "PATCH" ? saved : state));
    vi.stubGlobal("fetch", fetchMock);
    await mountWithMemberRead(state);
    await act(async () => editControl().click());
    await vi.waitFor(() => expect(container.querySelector('button[aria-label="Remove The Swan"]')).not.toBeNull());
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="Remove The George"]')?.disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="Swap The George"]')?.disabled).toBe(true);
    const second = container.querySelectorAll<HTMLElement>(".planStop__open")[1]!;
    await act(async () => second.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true })));
    expect([...container.querySelectorAll(".planStop__name")].map((node) => node.textContent)).toEqual(["The George", "The Swan", "The Crown"]);
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Remove The Swan"]')!.click());
    const save = [...container.querySelectorAll("button")].find((button) => button.textContent === "Save route changes")!;
    await act(async () => save.click());
    expect(renderedStops()).toEqual(["The George", "The Crown"]);
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body)).stops.map((stop: { venueId: string }) => stop.venueId)).toEqual(["v-the-george", "v-the-crown"]);
  });

  it("spends one generate request when the control is tapped twice in one task", async () => {
    capability.role = "guest";
    const generate = vi.fn().mockResolvedValue(jsonResponse({ stops: [], alternatives: [] }));
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/plans/generate")) return generate(url);
      return Promise.resolve(jsonResponse(memberState(["The George", "The Swan", "The Crown"], 1)));
    });
    vi.stubGlobal("fetch", fetchMock);

    await mountWithMemberRead(null);

    const control = editControl();
    await act(async () => {
      control.click();
      control.click();
      await Promise.resolve();
    });

    expect(generate).toHaveBeenCalledTimes(1);
  });
});
