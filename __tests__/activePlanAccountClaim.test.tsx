// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const planSession = vi.hoisted(() => ({
  role: "host" as "host" | "guest" | null,
  restorePlanCapability: vi.fn(),
  memberRead: vi.fn(),
  token: "",
}));

const state = vi.hoisted(() => ({
  user: { id: "11111111-1111-4111-8111-111111111111" } as { id: string } | null,
  session: {
    access_token: "account-token",
    user: { id: "11111111-1111-4111-8111-111111111111" },
  } as { access_token: string; user: { id: string } } | null,
  identityResolved: true,
  accountBoundFetch: vi.fn(),
}));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: state.user,
    session: state.session,
    identityResolved: state.identityResolved,
    loading: false,
    getCurrentUserId: () => state.user?.id ?? null,
  }),
}));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => ({ user: state.user, accountRevision: 0 }) }));
vi.mock("@/lib/accountBoundFetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/accountBoundFetch")>()),
  accountBoundFetch: state.accountBoundFetch,
}));
vi.mock("@/lib/activePlan", () => ({
  markActivePlan: vi.fn(),
  setActivePlanRole: vi.fn(),
}));
vi.mock("@/lib/authRedirect", () => ({
  subscribeToAuthFragmentRestored: vi.fn(() => () => {}),
}));
vi.mock("@/lib/crewRealtime", () => ({
  subscribeToPlanCrew: vi.fn(() => () => {}),
}));
vi.mock("@/lib/planSessionCapability", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/planSessionCapability")>()),
  parsePlanCapabilitySnapshot: () => ({
    token: planSession.token,
    collaborationAuthorized: true,
    role: planSession.role,
  }),
  fetchPlanSeat: planSession.memberRead,
  planCapabilityEvent: (id: string) => `pubmax:plan-capability:${id}`,
  readPlanCapabilitySnapshot: () => planSession.role ? `|1|${planSession.role}` : "|0|",
  restorePlanCapability: planSession.restorePlanCapability,
  writePlanCapability: vi.fn(),
}));

import ActivePlanMarker from "@/components/plan/ActivePlanMarker";
import CompletedPlanUsualLot, { CompletedPlanNextLink } from "@/components/plan/CompletedPlanUsualLot";
import { MemberPlanProvider } from "@/components/plan/useMemberPlanForShare";
import { setProviderIdentity } from "@/lib/authProviderRevision";
import { planAccountClaimEvent } from "@/lib/planSessionCapability";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let rootUnmounted = false;

beforeEach(() => {
  planSession.role = "host";
  planSession.token = "";
  planSession.memberRead.mockReset();
  planSession.restorePlanCapability.mockReset().mockResolvedValue({ role: "host" });
  state.user = { id: "11111111-1111-4111-8111-111111111111" };
  state.session = {
    access_token: "account-token",
    user: { id: "11111111-1111-4111-8111-111111111111" },
  };
  state.identityResolved = true;
  state.accountBoundFetch.mockReset().mockResolvedValue(
    new Response(JSON.stringify({ claimed: true, role: "host" })),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  rootUnmounted = false;
});

afterEach(async () => {
  if (!rootUnmounted) await act(async () => root.unmount());
  setProviderIdentity("clerk", null);
  setProviderIdentity("supabase", null);
  container.remove();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("active Plan account claim", () => {
  it("claims the restored guest Plan after account identity resolves", async () => {
    await act(async () => {
      root.render(createElement(ActivePlanMarker, {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        startTime: "2026-08-27T19:00:00.000Z",
      }));
      await Promise.resolve();
    });

    expect(state.accountBoundFetch).toHaveBeenCalledWith(
      {
        userId: "11111111-1111-4111-8111-111111111111",
        accessToken: "account-token",
      },
      "/api/plans/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/session",
      { method: "PUT", signal: expect.any(AbortSignal) },
    );
  });
});

describe("the claim lifecycle across retries, interruptions and resume", () => {
  const USER_A = "11111111-1111-4111-8111-111111111111";
  const USER_B = "22222222-2222-4222-8222-222222222222";
  const PLAN_ID = "13131313-1313-4131-8131-131313131313";
  const busy = () => Promise.resolve(new Response(null, { status: 503 }));
  let announced: number;
  const announce = () => { announced += 1; };
  const sent = () => state.accountBoundFetch.mock.calls.length;
  const sentToken = (index: number) =>
    (state.accountBoundFetch.mock.calls[index]?.[0] as { accessToken: string } | undefined)?.accessToken;
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const mount = async () => {
    await act(async () => {
      root.render(createElement(ActivePlanMarker, { id: PLAN_ID, startTime: "2026-11-14T19:00:00.000Z" }));
    });
    await advance(0);
  };
  const resume = async () => {
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await advance(150);
  };
  const exhaust = async () => {
    await mount();
    await advance(250);
    await advance(1_000);
    expect(sent()).toBe(3);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    announced = 0;
    setProviderIdentity("supabase", USER_A);
    window.addEventListener(planAccountClaimEvent(PLAN_ID), announce);
  });

  afterEach(() => {
    window.removeEventListener(planAccountClaimEvent(PLAN_ID), announce);
  });

  it.each([
    ["another account", USER_B, "waiting"],
    ["another account", USER_B, "exhausted"],
    ["sign-out", null, "waiting"],
    ["sign-out", null, "exhausted"],
  ] as const)("never claims again for the departed account after %s while %s", async (_name, next, phase) => {
    state.accountBoundFetch.mockImplementation(busy);
    if (phase === "exhausted") await exhaust();
    else await mount();
    const before = sent();
    await act(async () => { setProviderIdentity("supabase", next); });
    await advance(60_000);
    await resume();
    expect(sent()).toBe(before);
    expect(announced).toBe(0);
  });

  it("claims only for the new account after an account switch", async () => {
    state.accountBoundFetch.mockImplementationOnce(busy).mockResolvedValue(new Response(null, { status: 200 }));
    await mount();
    await act(async () => { setProviderIdentity("supabase", USER_B); });
    state.user = { id: USER_B };
    state.session = { access_token: "account-b-token", user: { id: USER_B } };
    await mount();
    await advance(60_000);
    await resume();
    expect(sent()).toBe(2);
    expect(sentToken(0)).toBe("account-token");
    expect(sentToken(1)).toBe("account-b-token");
    expect(announced).toBe(1);
  });
});

it.each([
  { ids: ["venue-lds-1igp0ra", "venue-lds-1igp0ra"], href: "/plan?build=1&via=repeat&add=venue-lds-1igp0ra&addCity=leeds" },
  { ids: ["venue-uk-w788175806"], href: null },
  { ids: ["venue-xjf3n0"], href: "/plan?build=1&via=repeat&add=venue-xjf3n0&addCity=london" },
  { ids: ["venue-lds-abc", "venue-lds-def", "venue-lds-abc"], href: "/plan?shortlist=1&comparison=venue-lds-abc%2Cvenue-lds-def" },
])("lets a signed-in member repeat a single pub and a guest start a vote after a completed member read ($ids)", async ({ ids, href }) => {
  const planId = "previous-private-id";
  planSession.role = "guest";
  planSession.token = "private-token";
  const plan = { id: planId, title: "Private party", status: "completed", note: "Private note" };
  const stops = ids.map((venueId, position) =>
    ({ venueId, position, venueName: `Public pub ${position}` }));
  planSession.memberRead.mockResolvedValueOnce(Response.json({ plan, stops }));
  const show = async () => { await act(async () => {
    root.render(createElement(MemberPlanProvider, { planId },
      createElement(CompletedPlanNextLink), createElement(CompletedPlanUsualLot)));
  }); };
  await show();
  if (href === null) {
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/plan");
    expect(container.textContent).not.toContain("Public pub");
    return;
  }
  expect(container.textContent).toContain(new Set(ids).size === 1 ? "Plan a night at Public pub 0" : "Public pub 0 and Public pub 1");
  expect(container.textContent).not.toMatch(/Private party|Private note/);
  expect(container.querySelector("a[href*='?']")?.getAttribute("href")).toBe(href);
  planSession.role = "host";
  await show();
  if (new Set(ids).size === 1) {
    expect(container.querySelector("a[href*='?']")?.getAttribute("href")).toBe(`/plan/${planId}?again=1`);
    expect(container.textContent).toContain("Same time next week?");
  } else {
    expect(container.textContent).not.toContain("Public pub");
    expect(container.querySelector("a[href*='shortlist']")).toBeNull();
  }
  planSession.role = "guest";
  state.user = null;
  planSession.memberRead.mockResolvedValueOnce(Response.json({ visibility: "preview" }));
  await show();
  expect(container.querySelector("a[href*='?']")).toBeNull();
  expect(container.textContent).not.toContain("Public pub");
});
