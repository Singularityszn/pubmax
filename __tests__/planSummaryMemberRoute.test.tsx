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
  fetchPlanSeat: (input: string, init?: RequestInit) => fetch(input, init),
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
// PlanMapNavigation reads the same snapshot through its leaf module.
vi.mock("@/lib/planCapabilitySnapshot", async () => {
  const capabilities = await import("@/lib/planSessionCapability");
  return {
    parsePlanCapabilitySnapshot: capabilities.parsePlanCapabilitySnapshot,
    planCapabilityEvent: capabilities.planCapabilityEvent,
    readPlanCapabilitySnapshot: capabilities.readPlanCapabilitySnapshot,
    volatilePlanCapabilities: new Map(),
  };
});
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
  it.each([
    ["completed", ["The George"], false, false],
    ["ready", ["The George"], true, false],
    ["ready", ["The George", "The Swan"], true, true],
  ] as const)("shows guest actions for %s with %j", async (status, stops, canSwap, hasMystery) => {
    capability.role = "guest";
    const saved = memberState(stops, 1);
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ ...saved, plan: { ...saved.plan, status } })));

    await mountWithMemberRead(null);

    expect(renderedStops()).toEqual(stops);
    expect(container.textContent?.includes("Propose swap")).toBe(canSwap);
    expect(Boolean(container.querySelector('[aria-label="Mystery envelopes"]'))).toBe(hasMystery);
    expect(Boolean(container.querySelector('[data-testid="proposal-draft"]'))).toBe(canSwap);
  });

  it.each(["member", "preview", "failed"])("keeps Join out of a finished guest's seat check until the %s answer", async (answer) => {
    capability.role = "guest";
    capability.token = "";
    const saved = memberState(["The George"], 1);
    const finished = { ...saved, plan: { ...saved.plan, status: "completed" } };
    let resolveRead!: (value: Response) => void;
    const pending = new Promise<Response>((resolve) => { resolveRead = resolve; });
    vi.stubGlobal("fetch", vi.fn(async () => capability.token ? pending : jsonResponse(finished)));
    await mountWithMemberRead(null);
    capability.token = "recovered-seat";
    await act(async () => { window.dispatchEvent(new Event(`pubmax:plan-capability:${PLAN}`)); });
    const checking = { stops: renderedStops(), join: !!container.querySelector(".invitePreview__join"),
      status: !!container.querySelector('[role="status"]') };
    await act(async () => resolveRead(answer === "failed" ? new Response(null, { status: 503 })
      : jsonResponse(answer === "member" ? finished : preview)));
    expect(checking).toEqual({ stops: [], join: false, status: true });
    expect(renderedStops()).toEqual(answer === "member" ? ["The George"] : []);
    expect(Boolean(container.querySelector(".invitePreview__join"))).toBe(answer !== "member");
  });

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

  it.each(["completed", "abandoned"])("returns an editing host to the saved stops when a Plan becomes %s", async (status) => {
    const saved = memberState(["The George", "The Swan", "The Crown"], 1);
    let body: unknown = saved;
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(body)));
    await mountWithMemberRead(null);
    await act(async () => editControl().click());
    const remove = container.querySelector<HTMLButtonElement>('button[aria-label="Remove The Swan"]')!;
    await act(async () => remove.click());
    expect(localStorage.getItem(`${PLAN_PENDING_ROUTE_PREFIX}${PLAN}`)).not.toBeNull();

    container.querySelector<HTMLButtonElement>(".planSummary__cancel")!.focus();
    body = { ...saved, plan: { ...saved.plan, status }, stops: [...saved.stops].reverse() };
    capability.token = "rotated";
    await act(async () => { window.dispatchEvent(new Event(`pubmax:plan-capability:${PLAN}`)); });

    expect(renderedStops()).toEqual(["The George", "The Swan", "The Crown"]);
    expect(document.activeElement).toBe(container.querySelector("#plan-stops-title"));
    expect(container.querySelector(".planSummary__editor, .planSummary__edit, .planMystery")).toBeNull();
    expect(container.querySelector('[data-testid="proposal-draft"]')).toBeNull();
  });
});

describe("saved route start time", () => {
  it.each([
    [{ drinkCategory: "wine" }, "First stop · 18:30"],
    [{ drinkCategory: "cocktail" }, "First stop · 18:30"],
    [{ drinkCategory: "whisky" }, "First stop · 18:30"],
    [{ zeroProof: true }, "First stop · 18:30"],
    [{ drinkCategory: "beer" }, "First pint · 18:30"],
    [{}, "First pint · 18:30"],
  ])("shows %j as %s", async (drinkPreference, expected) => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(memberState(
      ["The George", "The Swan", "The Crown"], 1, drinkPreference,
    )))));

    await mountWithMemberRead(null);

    expect(container.querySelector(".planPage__eyebrow")?.textContent).toBe(expected);
  });
});

describe("member selected drink prices", () => {
  it("passes saved wine evidence into the guest proposal draft", async () => {
    capability.role = "guest";
    const state = memberState(["The George", "The Swan", "The Crown"], 1, { drinkCategory: "wine" });
    const evidence = { category: "wine", pence: 550, serving: null, source: "community", reportedAt: "2026-09-25T12:00:00.000Z" };
    state.stops[0] = { ...state.stops[0], selectedDrinkPriceEvidence: evidence } as typeof state.stops[number];
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(state))));

    await mountWithMemberRead(null);

    const draft = JSON.parse(container.querySelector('[data-testid="proposal-draft"]')?.textContent ?? "[]") as Array<{ selectedDrinkPriceEvidence?: unknown }>;
    expect(draft[0]?.selectedDrinkPriceEvidence).toEqual(evidence);
  });

  it("passes saved wine evidence from member read to route display", async () => {
    const state = memberState(["The George", "The Swan", "The Crown"], 1, { drinkCategory: "wine" });
    state.stops[0] = { ...state.stops[0], selectedDrinkPriceEvidence: {
      category: "wine", pence: 550, serving: null, source: "community", reportedAt: "2026-09-25T12:00:00.000Z",
    } } as typeof state.stops[number];
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(state))));

    await mountWithMemberRead(null);

    expect(container.querySelector('[data-testid="saved-drink-price"]')?.textContent).toBe("wine:550");
  });
});

describe("the route preview ask", () => {
  it("restores the saved route when another tab clears the draft", async () => {
    const state = memberState(["The George", "The Swan", "The Crown"], 1);
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(state));
    vi.stubGlobal("fetch", fetchMock);
    await mountWithMemberRead(state);
    await act(async () => editControl().click());
    await vi.waitFor(() => expect(container.querySelector('button[aria-label="Remove The Swan"]')).not.toBeNull());
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Remove The Swan"]')!.click());
    expect([...container.querySelectorAll(".planStop__name")].map((stop) => stop.textContent)).toEqual(["The George", "The Crown"]);

    const key = `${PLAN_PENDING_ROUTE_PREFIX}${PLAN}`;
    const oldValue = localStorage.getItem(key);
    await act(async () => {
      localStorage.removeItem(key);
      window.dispatchEvent(new StorageEvent("storage", { key, oldValue, newValue: null, storageArea: localStorage }));
    });
    expect([...container.querySelectorAll(".planStop__name")].map((stop) => stop.textContent)).toEqual(["The George", "The Swan", "The Crown"]);
    const save = [...container.querySelectorAll("button")].find((button) => button.textContent === "Save route changes");
    if (save && !save.disabled) await act(async () => save.click());
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
  });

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

  it("reads the member route after a save conflict", async () => {
    const initial = memberState(["The George", "The Swan", "The Crown"], 1);
    const saved = memberState(["The George", "The Lamb", "The Crown"], 2);
    let conflict = false;
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (_input, init) => {
      if (init?.method === "PATCH") {
        conflict = true;
        return { ...jsonResponse({}), ok: false, status: 409 } as Response;
      }
      return jsonResponse(!conflict ? initial : new Headers(init?.headers).get("authorization") === "Bearer member-token" ? saved : preview);
    }));
    await mountWithMemberRead(initial);
    await act(async () => editControl().click());
    await vi.waitFor(() => expect(container.querySelector('button[aria-label="Remove The Swan"]')).not.toBeNull());
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Remove The Swan"]')!.click());
    const save = [...container.querySelectorAll("button")].find((button) => button.textContent === "Save route changes")!;
    await act(async () => save.click());
    expect(renderedStops()).toEqual(["The George", "The Lamb", "The Crown"]);
    expect(editControl().disabled).toBe(false);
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

  it("keeps a draft for the saved revision while a refresh is pending", async () => {
    const initial = memberState(["The George", "The Swan", "The Crown"], 1);
    const saved = memberState(["The George", "The Lamb", "The Crown"], 2);
    let resolveRefresh!: (response: Response) => void;
    const refresh = new Promise<Response>((resolve) => { resolveRefresh = resolve; });
    let refreshing = false;
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => refreshing ? refresh : jsonResponse(initial)));
    await mountWithMemberRead(initial);
    await act(async () => editControl().click());
    await vi.waitFor(() => expect(container.querySelector('button[aria-label="Remove The Swan"]')).not.toBeNull());
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Remove The Swan"]')!.click());
    const key = `${PLAN_PENDING_ROUTE_PREFIX}${PLAN}`;
    const oldValue = localStorage.getItem(key)!;
    const newValue = JSON.stringify({ ...JSON.parse(oldValue), expectedRouteRevision: 2 });
    refreshing = true;
    await act(async () => {
      localStorage.removeItem(key);
      window.dispatchEvent(new StorageEvent("storage", { key, oldValue, newValue: null, storageArea: localStorage }));
    });
    await act(async () => {
      localStorage.setItem(key, newValue);
      window.dispatchEvent(new StorageEvent("storage", { key, oldValue: null, newValue, storageArea: localStorage }));
    });
    expect(localStorage.getItem(key)).toBe(newValue);
    await act(async () => resolveRefresh(jsonResponse(saved)));
    expect(localStorage.getItem(key)).toBe(newValue);
    expect([...container.querySelectorAll(".planStop__name")].map((stop) => stop.textContent)).toEqual(["The George", "The Crown"]);
  });

  it("unblocks editing when a member read replaces a pending refresh", async () => {
    const initial = memberState(["The George", "The Swan", "The Crown"], 1);
    const saved = memberState(["The George", "The Lamb", "The Crown"], 2);
    let resolveRefresh!: (response: Response) => void;
    const refresh = new Promise<Response>((resolve) => { resolveRefresh = resolve; });
    let nextRead: Promise<Response> = Promise.resolve(jsonResponse(initial));
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => nextRead));
    await mountWithMemberRead(initial);
    nextRead = refresh;
    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: `${PLAN_PENDING_ROUTE_PREFIX}${PLAN}`, newValue: null, storageArea: localStorage }));
    });
    expect(editControl().disabled).toBe(true);
    nextRead = Promise.resolve(jsonResponse(saved));
    capability.token = "member-token-rotated";
    await act(async () => window.dispatchEvent(new Event(`pubmax:plan-capability:${PLAN}`)));
    expect(renderedStops()).toEqual(["The George", "The Lamb", "The Crown"]);
    expect(editControl().disabled).toBe(false);
    await act(async () => resolveRefresh(jsonResponse(initial)));
    expect(renderedStops()).toEqual(["The George", "The Lamb", "The Crown"]);
    expect(editControl().disabled).toBe(false);
  });

  it("unblocks editing when a save finishes before a cross-tab refresh", async () => {
    const initial = memberState(["The George", "The Swan", "The Crown"], 1);
    const saved = memberState(["The George", "The Crown"], 2);
    let resolveRefresh!: (response: Response) => void;
    let resolveSave!: (response: Response) => void;
    const refresh = new Promise<Response>((resolve) => { resolveRefresh = resolve; });
    const saveResponse = new Promise<Response>((resolve) => { resolveSave = resolve; });
    let refreshing = false;
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (_input, init) => {
      if (init?.method === "PATCH") return saveResponse;
      return refreshing ? refresh : jsonResponse(initial);
    }));
    await mountWithMemberRead(initial);
    await act(async () => editControl().click());
    await vi.waitFor(() => expect(container.querySelector('button[aria-label="Remove The Swan"]')).not.toBeNull());
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Remove The Swan"]')!.click());
    const save = [...container.querySelectorAll("button")].find((button) => button.textContent === "Save route changes")!;
    await act(async () => save.click());
    const key = `${PLAN_PENDING_ROUTE_PREFIX}${PLAN}`;
    const oldValue = localStorage.getItem(key);
    refreshing = true;
    await act(async () => {
      localStorage.removeItem(key);
      window.dispatchEvent(new StorageEvent("storage", { key, oldValue, newValue: null, storageArea: localStorage }));
    });
    await act(async () => resolveSave(jsonResponse(saved)));
    expect(editControl().disabled).toBe(false);
    await act(async () => resolveRefresh(jsonResponse(initial)));
    expect(renderedStops()).toEqual(["The George", "The Crown"]);
    expect(editControl().disabled).toBe(false);
    await act(async () => editControl().click());
    expect(container.querySelector('button[aria-label="Remove The Crown"]')).not.toBeNull();
  });

  it("warns and keeps editing blocked when the route refresh fails", async () => {
    const initial = memberState(["The George", "The Swan", "The Crown"], 1);
    let fail = false;
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => {
      if (fail) throw new Error("offline");
      return jsonResponse(initial);
    }));
    await mountWithMemberRead(initial);
    fail = true;
    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: `${PLAN_PENDING_ROUTE_PREFIX}${PLAN}`, newValue: null, storageArea: localStorage }));
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not refresh the saved route");
    expect(editControl().disabled).toBe(true);
  });

  it("uses the saved stop count when suggesting swaps after a route edit", async () => {
    const initial = memberState(["The George", "The Swan", "The Crown"], 1);
    const saved = { ...memberState(["The George", "The Crown"], 2), context: { nightArea: "soho", stopCount: 2 } };
    const generate = vi.fn().mockResolvedValue(jsonResponse({ stops: [], alternatives: [] }));
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/api/plans/generate")) return generate(input, init);
      return Promise.resolve(jsonResponse(init?.method === "PATCH" ? saved : initial));
    }));
    await mountWithMemberRead(initial);
    await act(async () => editControl().click());
    await vi.waitFor(() => expect(container.querySelector('button[aria-label="Remove The Swan"]')).not.toBeNull());
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Remove The Swan"]')!.click());
    const save = [...container.querySelectorAll("button")].find((button) => button.textContent === "Save route changes");
    expect(save).toBeDefined();
    await act(async () => save!.click());
    expect(renderedStops()).toEqual(["The George", "The Crown"]);
    await act(async () => editControl().click());
    const suggest = [...container.querySelectorAll("button")].find((button) => button.textContent === "Suggest swaps");
    expect(suggest).toBeDefined();
    await act(async () => suggest!.click());
    expect(generate).toHaveBeenCalledTimes(1);
    expect(JSON.parse(generate.mock.calls[0]![1].body)).toMatchObject({ context: { stopCount: 2 } });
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

  it("keeps saved anchored stops until the host chooses a swap", async () => {
    const initial = memberState(["The George", "The Swan", "The Crown"], 1);
    const state = { ...initial, plan: { ...initial.plan, anchorVenueId: "v-the-george", anchorSource: "near", outcome: "route" } };
    const saved = { ...state, plan: { ...state.plan, routeRevision: 2 }, stops: [state.stops[0], { venueId: "v-the-bell", venueName: "The Bell", position: 2 }, state.stops[2]] };
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input).includes("/api/plans/generate")) return jsonResponse({ stops: [state.stops[0], saved.stops[1], { venueId: "v-the-lamb", venueName: "The Lamb" }] });
      return jsonResponse(init?.method === "PATCH" ? saved : state);
    });
    vi.stubGlobal("fetch", fetchMock);
    await mountWithMemberRead(state);
    await act(async () => editControl().click());
    await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Suggest swaps")!.click());
    expect([...container.querySelectorAll(".planSummary__editStops strong")].map((node) => node.textContent)).toEqual(["The George", "The Swan", "The Crown"]);
    expect(container.querySelector('button[aria-label^="Swap stop 1"]')).toBeNull();
    expect(container.querySelector<HTMLButtonElement>("button.planSummary__save")?.disabled).toBe(true);
    expect(localStorage.getItem(`${PLAN_PENDING_ROUTE_PREFIX}${PLAN}`)).toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Swap stop 2, currently The Swan"]')!.click());
    await act(async () => container.querySelector<HTMLButtonElement>("button.planSummary__save")!.click());
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body)).stops.map((stop: { venueId: string }) => stop.venueId)).toEqual(["v-the-george", "v-the-bell", "v-the-crown"]);
    expect(renderedStops()).toEqual(["The George", "The Bell", "The Crown"]);
  });

  it("lets the host change a saved crawl without generating a new route", async () => {
    const state = memberState(["The George", "The Swan", "The Crown"], 1);
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(state));
    vi.stubGlobal("fetch", fetchMock);
    await mountWithMemberRead(state);
    await act(async () => editControl().click());
    await vi.waitFor(() => expect(container.querySelector('button[aria-label="Remove The Swan"]')).not.toBeNull());

    const remove = container.querySelector<HTMLButtonElement>('button[aria-label="Remove The Swan"]');
    expect(remove).not.toBeNull();
    await act(async () => remove!.click());
    expect([...container.querySelectorAll(".planStop__name")].map((stop) => stop.textContent))
      .toEqual(["The George", "The Crown"]);
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/plans/generate"))).toBe(false);
  });

  it("asks for swaps after a hand edit returns to the saved route", async () => {
    const state = memberState(["The George", "The Swan", "The Crown"], 1);
    const generate = vi.fn().mockResolvedValue(jsonResponse({ stops: [], alternatives: [] }));
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/plans/generate")) return generate(url);
      return Promise.resolve(jsonResponse(state));
    }));
    await mountWithMemberRead(state);
    await act(async () => editControl().click());
    await vi.waitFor(() => expect(container.querySelectorAll(".planStop__open").length).toBe(3));
    const names = () => [...container.querySelectorAll(".planStop__name")].map((stop) => stop.textContent);
    const move = async (index: number, key: "ArrowUp" | "ArrowDown") => {
      const handle = container.querySelectorAll<HTMLElement>(".planStop__open")[index];
      await act(async () => handle!.dispatchEvent(new KeyboardEvent("keydown", { key, altKey: true, bubbles: true })));
    };

    await move(0, "ArrowDown");
    expect(names()).toEqual(["The Swan", "The George", "The Crown"]);
    await move(1, "ArrowUp");
    expect(names()).toEqual(["The George", "The Swan", "The Crown"]);

    const suggest = [...container.querySelectorAll("button")].find((button) => button.textContent === "Suggest swaps");
    expect(suggest).toBeDefined();
    await act(async () => suggest!.click());
    expect(generate).toHaveBeenCalledTimes(1);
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

describe("a fresher canonical route", () => {
  it("replaces the seeded stops when a later member read carries a newer revision", async () => {
    let planBody: unknown = memberState(["The George", "The Swan", "The Crown"], 1);
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(planBody))));

    await mountWithMemberRead(null);
    expect(renderedStops()).toEqual(["The George", "The Swan", "The Crown"]);

    // The capability lands, which is what fires read 2 (#1521), and the route
    // another device saved in between comes back with a newer revision.
    planBody = memberState(["The George", "The Lamb", "The Crown"], 2);
    capability.token = "member-token-rotated";
    await act(async () => {
      window.dispatchEvent(new Event(`pubmax:plan-capability:${PLAN}`));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(renderedStops()).toEqual(["The George", "The Lamb", "The Crown"]);
  });

  it("leaves an open editor's draft alone while a later read lands", async () => {
    let planBody: unknown = memberState(["The George", "The Swan", "The Crown"], 1);
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/plans/generate")) {
        return Promise.resolve(jsonResponse({
          stops: [
            { venueId: "v-the-george", venueName: "The George" },
            { venueId: "v-the-swan", venueName: "The Swan" },
            { venueId: "v-the-crown", venueName: "The Crown" },
          ],
          alternatives: [[], [{ venueId: "v-the-bell", venueName: "The Bell" }], []],
        }));
      }
      return Promise.resolve(jsonResponse(planBody));
    });
    vi.stubGlobal("fetch", fetchMock);

    await mountWithMemberRead(null);
    await act(async () => {
      editControl().click();
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.querySelector(".planSummary__editor")).not.toBeNull();

    planBody = memberState(["The George", "The Lamb", "The Crown"], 2);
    capability.token = "member-token-rotated";
    await act(async () => {
      window.dispatchEvent(new Event(`pubmax:plan-capability:${PLAN}`));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // The editor is still the reader's own working copy.
    expect(container.querySelector(".planSummary__editor")).not.toBeNull();
  });
});
