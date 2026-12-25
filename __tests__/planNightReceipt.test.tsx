// @vitest-environment jsdom

import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PLAN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCOUNT_A = { id: "11111111-1111-4111-8111-111111111111", token: "token-a" };
const ACCOUNT_B = { id: "22222222-2222-4222-8222-222222222222", token: "token-b" };

const planSession = vi.hoisted(() => ({ role: "host" as "host" | "guest" | null }));
const auth = vi.hoisted(() => ({
  account: null as { id: string; token: string } | null,
  identityResolved: true,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/authServer", () => ({
  verifyCallerAuth: async (request: Request) => {
    const bearer = request.headers.get("authorization");
    const account = [ACCOUNT_A, ACCOUNT_B].find(candidate => bearer === `Bearer ${candidate.token}`);
    return account
      ? { status: "verified", identity: { id: account.id, email: null, createdAt: null } }
      : { status: "invalid" };
  },
}));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: auth.account ? { id: auth.account.id } : null,
    session: auth.account
      ? { access_token: auth.account.token, user: { id: auth.account.id } }
      : null,
    identityResolved: auth.identityResolved,
    loading: false,
    getCurrentUserId: () => auth.account?.id ?? null,
  }),
}));
vi.mock("@/lib/planSessionCapability", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/planSessionCapability")>()),
  readPlanCapabilitySnapshot: () => (planSession.role ? `|1|${planSession.role}` : "|0|"),
}));

import ActivePlanMarker from "@/components/plan/ActivePlanMarker";
import PlanNightReceipt from "@/components/plan/PlanNightReceipt";
import { GET as readPlan } from "@/app/api/plans/[id]/route";
import { PUT as claimPlan } from "@/app/api/plans/[id]/session/route";
import { planMemberCookieName } from "@/lib/planMemberCapability";
import { setProviderIdentity } from "@/lib/authProviderRevision";
import { __resetMemoryPlans, planStore } from "@/lib/planStore";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

const RECEIPT = {
  title: "Receipt night",
  plannedFor: null,
  stops: [{ position: 0, venueName: "The First Pub", price: null }],
  ending: "get_home",
  paid: "not_recorded",
};

// The capability-gated Plan read answers whoever holds the host cookie, so it
// knows nothing about which account is signed in on the device.
const COMPLETED_PLAN = {
  plan: { id: PLAN_ID, title: "Receipt night", startTime: "2026-11-14T19:00:00.000Z", createdAt: "2026-11-10T12:00:00.000Z", status: "completed" },
  stops: [{ venueId: "venue-a", venueName: "The First Pub", position: 0 }],
  crew: [{ id: "m-host", name: "Sam Host", status: "here", joinedAt: "2026-11-10T12:00:00.000Z", updatedAt: "2026-11-14T19:05:00.000Z" }],
  actions: [],
  ending: "get_home",
};

type Call = { url: string; bearer: string | null; signal: AbortSignal | undefined };
type Answer = (call: Call) => Promise<Response>;

let calls: Call[];
let receiptAnswer: Answer;
let claimAnswer: Answer;
let root: Root;
let container: HTMLDivElement;
let bodyRead: Promise<unknown>;

const json = (body: unknown, status = 200) => {
  const response = new Response(JSON.stringify(body), { status });
  const decode = response.json.bind(response);
  response.json = () => {
    const consumed = decode();
    bodyRead = consumed;
    return consumed;
  };
  return response;
};
const refused = () => json({ error: "That receipt is private.", code: "PLAN_RECEIPT_FORBIDDEN", retryable: false }, 403);
const ownerOnly: Answer = async ({ bearer }) => (bearer === `Bearer ${ACCOUNT_A.token}` ? json({ receipt: RECEIPT }) : refused());

function receiptOnScreen() {
  return container.querySelector("[data-testid='plan-night-receipt']");
}

function receiptReads() {
  return calls.filter((call) => call.url === `/api/plans/${PLAN_ID}?view=receipt`);
}

async function show() {
  await act(async () => {
    root.render(createElement(PlanNightReceipt, { planId: PLAN_ID }));
  });
  await settle();
}

async function settle() {
  await act(async () => { await bodyRead; });
}

beforeEach(() => {
  setProviderIdentity("clerk", null);
  setProviderIdentity("supabase", null);
  calls = [];
  bodyRead = Promise.resolve();
  receiptAnswer = ownerOnly;
  claimAnswer = async () => refused();
  planSession.role = "host";
  auth.account = ACCOUNT_A;
  auth.identityResolved = true;
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const call = { url, bearer: new Headers(init.headers).get("authorization"), signal: init.signal ?? undefined };
    calls.push(call);
    if (url === `/api/plans/${PLAN_ID}`) return Promise.resolve(json(COMPLETED_PLAN));
    if (url === `/api/plans/${PLAN_ID}?view=receipt`) return receiptAnswer(call);
    if (url === `/api/plans/${PLAN_ID}/session`) return claimAnswer(call);
    return Promise.resolve(json({}, 404));
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  setProviderIdentity("clerk", null);
  setProviderIdentity("supabase", null);
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the private Night Receipt on the Plan page", () => {
  it("shows the saved drink and price without a serving caveat", async () => {
    receiptAnswer = async () => json({ receipt: { ...RECEIPT, stops: [{
      position: 0, venueName: "The First Pub", price: {
        drink: "White wine", pence: 550, source: "community", reportedAt: "2026-11-14T19:00:00.000Z",
      },
    }] } });
    await show();
    expect(receiptOnScreen()?.textContent).toContain("White wine");
    expect(receiptOnScreen()?.textContent).toContain("£5.50");
    expect(receiptOnScreen()?.textContent).not.toContain("Serving size not recorded");
  });

  it("reads the real completed Plan after its real host account claim finishes", async () => {
    __resetMemoryPlans();
    // A Plan saved before sign-in was required: its host seat waits for this claim.
    const host = await planStore().create({ title: "Claimed receipt night", creatorName: "Fixture host",
      startTime: new Date(Date.now() + 3_600_000).toISOString(),
      stops: [{ venueId: "venue-7tarkc", venueName: "First stop" }, { venueId: "venue-122cuu1", venueName: "Second stop" }],
    });
    if (!host.ok) throw new Error("plan create failed");
    const id = host.plan.plan.id;
    for (const status of ["ready", "active", "completed"] as const) {
      expect((await planStore().update(id, host.memberToken, { status })).ok).toBe(true);
    }
    let finishClaim!: () => void;
    let firstRead!: () => void;
    let ownedRead!: () => void;
    const heldClaim = new Promise<void>(resolve => { finishClaim = resolve; });
    const initialReceipt = new Promise<void>(resolve => { firstRead = resolve; });
    const ownerReceipt = new Promise<void>(resolve => { ownedRead = resolve; });
    const statuses: number[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input);
      const headers = new Headers(init.headers);
      headers.set("cookie", `${planMemberCookieName(id)}=${encodeURIComponent(host.memberToken)}`);
      const request = new Request(`http://localhost${url}`, { ...init, headers });
      const context = { params: Promise.resolve({ id }) };
      if (url === `/api/plans/${id}/session`) {
        await heldClaim;
        return claimPlan(request, context);
      }
      if (url !== `/api/plans/${id}?view=receipt`) throw new Error(`Unexpected fixture request: ${url}`);
      const response = await readPlan(request, context);
      statuses.push(response.status);
      const decode = response.json.bind(response);
      response.json = () => (bodyRead = decode());
      if (response.status === 403) firstRead();
      if (response.status === 200) ownedRead();
      return response;
    }));
    await act(async () => {
      root.render(createElement(Fragment, null,
        createElement(ActivePlanMarker, { id, startTime: "2026-11-14T19:00:00.000Z" }),
        createElement(PlanNightReceipt, { planId: id }),
      ));
    });
    await act(async () => { await initialReceipt; });
    expect(receiptOnScreen()).toBeNull();
    await act(async () => { finishClaim(); });
    await act(async () => { await ownerReceipt; });
    await settle();
    expect(receiptOnScreen()?.textContent).toContain("Claimed receipt night");
    expect(statuses).toEqual([403, 200]);
  });

  it("recovers an exhausted transient host claim when the app returns", async () => {
    vi.useFakeTimers();
    let bound = false;
    let available = false;
    claimAnswer = async () => {
      if (!available) return json({ retryable: true }, 503);
      bound = true;
      return json({ claimed: true });
    };
    receiptAnswer = async () => bound ? json({ receipt: RECEIPT }) : refused();
    await act(async () => {
      root.render(createElement(Fragment, null,
        createElement(ActivePlanMarker, { id: PLAN_ID, startTime: "2026-11-14T19:00:00.000Z" }),
        createElement(PlanNightReceipt, { planId: PLAN_ID }),
      ));
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(1_250); });
    expect(receiptOnScreen()).toBeNull();
    available = true;
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    await settle();
    expect(receiptOnScreen()).not.toBeNull();
  });

  it("shows the bound host account its receipt from the account-bound read", async () => {
    await show();

    expect(receiptOnScreen()).not.toBeNull();
    expect(receiptReads()).toEqual([
      expect.objectContaining({ bearer: `Bearer ${ACCOUNT_A.token}` }),
    ]);
  });

  it("drops the receipt when account B signs in on the device that holds account A's host cookie", async () => {
    await show();
    expect(receiptOnScreen()).not.toBeNull();

    auth.account = ACCOUNT_B;
    await act(async () => {
      root.render(createElement(PlanNightReceipt, { planId: PLAN_ID }));
    });
    expect(receiptOnScreen()).toBeNull();
    await settle();

    expect(receiptOnScreen()).toBeNull();
    expect(receiptReads().at(-1)?.bearer).toBe(`Bearer ${ACCOUNT_B.token}`);
  });

  it("shows a signed-out reader who holds the host cookie no receipt", async () => {
    auth.account = null;
    await show();

    expect(receiptOnScreen()).toBeNull();
  });

  it("shows a guest no receipt", async () => {
    planSession.role = "guest";
    await show();

    expect(receiptOnScreen()).toBeNull();
  });

  it.each([
    ["a refusal", async () => refused()],
    ["an unavailable check", async () => json({ error: "Plan data is temporarily unavailable.", code: "PLAN_RECEIPT_UNAVAILABLE", retryable: true }, 503)],
    ["an unreadable answer", async () => new Response("<html>", { status: 200 })],
    ["a failed request", async () => { throw new TypeError("Failed to fetch"); }],
  ] as Array<[string, Answer]>)("clears a shown receipt when the check on return to the app meets %s", async (_label, answer) => {
    vi.useFakeTimers();
    await show();
    expect(receiptOnScreen()).not.toBeNull();

    receiptAnswer = answer;
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    await settle();

    expect(receiptReads()).toHaveLength(2);
    expect(receiptOnScreen()).toBeNull();
  });

  it.each([
    ["an invalid planned date", { ...RECEIPT, plannedFor: "not-a-date" }],
    ["a missing pub name", { ...RECEIPT, stops: [{ position: 0, price: null }] }],
    ["a missing price amount", { ...RECEIPT, stops: [{ position: 0, venueName: "The First Pub", price: {
      drink: "White wine", source: "community", reportedAt: "2026-11-14T19:00:00.000Z",
    } }] }],
    ["an invalid price date", { ...RECEIPT, stops: [{ position: 0, venueName: "The First Pub", price: {
      drink: "White wine", pence: 550, source: "community", reportedAt: "not-a-date",
    } }] }],
  ])("does not show a well-formed response containing %s", async (_label, receipt) => {
    receiptAnswer = async () => json({ receipt });
    await show();
    expect(receiptOnScreen()).toBeNull();
  });

  it("aborts a read the departed account started and never shows its late answer", async () => {
    let finishLate: (response: Response) => void = () => {};
    receiptAnswer = ({ signal }) => new Promise<Response>((resolve) => {
      finishLate = resolve;
      void signal;
    });
    await show();
    const departed = receiptReads()[0];

    receiptAnswer = async () => refused();
    auth.account = ACCOUNT_B;
    await act(async () => {
      root.render(createElement(PlanNightReceipt, { planId: PLAN_ID }));
    });
    await settle();
    expect(departed?.signal?.aborted).toBe(true);

    finishLate(json({ receipt: RECEIPT }));
    await settle();
    expect(receiptOnScreen()).toBeNull();
  });
});

// AuthProvider publishes the Supabase account to the shared provider seam
// before its children render. ClerkAuthRevision publishes Clerk later, which
// aborts every action bound to the shared account signal.
describe("a provider interruption while the same account stays signed in", () => {
  const held: Answer = ({ signal }) => new Promise<Response>((_resolve, reject) => {
    signal!.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  });
  const claims = () => calls.filter((call) => call.url === `/api/plans/${PLAN_ID}/session`);
  const mountBoth = async () => {
    await act(async () => {
      root.render(createElement(Fragment, null,
        createElement(ActivePlanMarker, { id: PLAN_ID, startTime: "2026-11-14T19:00:00.000Z" }),
        createElement(PlanNightReceipt, { planId: PLAN_ID }),
      ));
    });
    await settle();
  };

  beforeEach(() => { setProviderIdentity("supabase", ACCOUNT_A.id); });

  it.each([
    ["another account", ACCOUNT_B.id],
    ["sign-out", null],
  ])("never reads again for the departed account after %s", async (_name, next) => {
    let late!: (response: Response) => void;
    receiptAnswer = () => new Promise<Response>((resolve) => { late = resolve; });
    await show();
    await act(async () => { setProviderIdentity("supabase", next); });
    await settle();
    expect(receiptReads()).toHaveLength(1);
    expect(receiptReads()[0]?.signal?.aborted).toBe(true);
    await act(async () => { late(json({ receipt: RECEIPT })); });
    await settle();
    expect(receiptOnScreen()).toBeNull();
    expect(receiptReads()).toHaveLength(1);
  });

  it("claims the host seat again and then shows the receipt", async () => {
    let bound = false;
    claimAnswer = held;
    receiptAnswer = async () => (bound ? json({ receipt: RECEIPT }) : refused());
    await mountBoth();
    expect(claims()).toHaveLength(1);
    expect(receiptOnScreen()).toBeNull();
    claimAnswer = async () => { bound = true; return json({ claimed: true }); };
    await act(async () => { setProviderIdentity("clerk", "clerk-account"); });
    await settle();
    expect(claims()).toHaveLength(2);
    expect(claims()[0]?.signal?.aborted).toBe(true);
    expect(claims()[1]?.signal?.aborted).toBe(false);
    expect(receiptOnScreen()).not.toBeNull();
  });

  it("does not claim again for the departed account", async () => {
    claimAnswer = held;
    receiptAnswer = async () => refused();
    await mountBoth();
    await act(async () => { setProviderIdentity("supabase", ACCOUNT_B.id); });
    await settle();
    expect(claims()).toHaveLength(1);
    expect(claims()[0]?.signal?.aborted).toBe(true);
  });
});
