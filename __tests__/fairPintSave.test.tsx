// @vitest-environment jsdom
import { act, createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as authClient from "@/lib/authClient";
import { publishAuthActionState } from "@/lib/authedFetch";
import { planInviteTokenEvent, readPlanInviteTokenSnapshot } from "@/lib/planInviteTokenClient";
import { useFairPintSave } from "@/components/map/fairpint/useFairPintSave";
import { fairPence } from "@/lib/fairPintPricing";
import { inferNightContext } from "@/lib/nightPlanning";
import type { FairPintDrawn } from "@/lib/fairPint";
const share = vi.hoisted(() => vi.fn().mockResolvedValue("shared"));
const account = vi.hoisted(() => ({
  id: null as string | null,
  session: { access_token: "fixture-account-token", user: { id: "fixture-account" } },
}));
vi.mock("@/components/auth/authContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/auth/authContext")>()),
  useAuth: () => ({
    user: account.id ? account.session.user : null,
    session: account.id ? account.session : null,
    loading: false,
    identityResolved: true,
    getCurrentUserId: () => account.id,
  }),
}));
vi.mock("@/lib/shareSheet", () => ({ shareNightObject: share }));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  account.id = account.session.user.id;
  publishAuthActionState({ status: "signed-in", identityResolved: true });
  vi.spyOn(authClient, "getAccessToken").mockImplementation(async () => account.id ? account.session.access_token : null);
});
afterEach(() => {
  account.id = null;
  publishAuthActionState({ status: "signed-out", identityResolved: true });
  vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear();
});
const last: FairPintDrawn = { pence: 550, start: "2026-11-18T18:00", startIso: "2026-11-18T18:00:00.000Z", generated: { operationKey: "fair-pint-create-operation", groundingProof: "fixture-proof", inferredContext: inferNightContext("three stops in Camden").context, planningConfidence: { level: "low", score: 0, routeReady: false, missingEvidence: [], warnings: [], provenance: [] }, stops: [1, 2, 3].map((id) => ({ venueId: `venue-${id}`, venueName: `Pub ${id}` })) } };
it("retries an uncertain create once, prepares a join URL, and shares without another fetch", async () => {
  const id = "11111111-1111-4111-8111-111111111111", token = "a".repeat(32);
  const saved = new Map<string, unknown>(); let uncertain = true;
  const fetcher = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === "/api/plans") {
      const key = new Headers(options?.headers).get("idempotency-key")!;
      const payload = JSON.parse(String(options?.body));
      if (saved.has(key)) expect(payload).toEqual(saved.get(key)); else saved.set(key, payload);
      if (uncertain) { uncertain = false; throw new TypeError("Connection lost after create"); }
      return Response.json({ plan: { plan: { id } }, memberToken: "test-member" });
    }
    expect(url).toBe(`/api/plans/${id}`);
    return Response.json({ inviteToken: token });
  });
  vi.stubGlobal("fetch", fetcher);
  let hook: ReturnType<typeof useFairPintSave>;
  function Host() { hook = useFairPintSave(last); return null; }
  const host = document.createElement("div"), root = createRoot(host);
  act(() => root.render(createElement(Host)));
  await act(async () => { await hook.save("Alex", "london"); });
  expect(hook!.state.phase).toBe("editing");
  expect(hook!.nameLocked).toBe(true);
  await act(async () => { await hook.save("Changed after uncertain create", "london"); });
  expect(saved.size).toBe(1);
  expect(saved.get(last.generated.operationKey)).toMatchObject({ creatorName: "Alex", groundingProof: last.generated.groundingProof, context: last.generated.inferredContext });
  expect(hook!.state.phase).toBe("locked");
  expect(hook!.url).toContain(`/invite/${token}`);
  const before = fetcher.mock.calls.length;
  await act(async () => { hook!.share(); });
  expect(share).toHaveBeenLastCalledWith(expect.objectContaining({ url: hook!.url }), { isCurrent: expect.any(Function) });
  expect(fetcher.mock.calls.length).toBe(before);
  act(() => root.unmount());
});
it("retires a copied link while checking its replacement under the current seat", async () => {
  const id = "44444444-4444-4444-8444-444444444444";
  const inviteToken = "a".repeat(32);
  const replacement = Promise.withResolvers<Response>();
  const fetcher = vi.fn(async (url: string) => url === "/api/plans"
    ? Response.json({ plan: { plan: { id }, inviteToken }, memberToken: "test-member" })
    : replacement.promise);
  vi.stubGlobal("fetch", fetcher);
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  let hook: ReturnType<typeof useFairPintSave>;
  function Host() { hook = useFairPintSave(last); return null; }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(createElement(Host)));
    await act(async () => { await hook.save("Alex", "london"); });
    await act(async () => { await hook.copy(); });
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(inviteToken));
    await act(async () => {
      window.dispatchEvent(new StorageEvent("storage", { key: planInviteTokenEvent(id), newValue: "rotated" }));
    });
    expect(hook!.url).toBeNull();
    expect(hook!.state.notice).not.toContain("copied");
    await act(async () => { await hook.copy(); });
    expect(writeText).toHaveBeenCalledOnce();
    const current = "c".repeat(32);
    await act(async () => replacement.resolve(Response.json({ inviteToken: current })));
    await act(async () => { await hook.copy(); });
    expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining(current));
    expect(fetcher).toHaveBeenCalledTimes(2);
    account.id = null;
    await act(async () => root.render(createElement(Host)));
    expect(hook!.url).toBeNull();
    expect(hook!.state.phase).toBe("editing");
  } finally {
    act(() => root.unmount());
  }
  expect(readPlanInviteTokenSnapshot(id)).toBe("unknown|");
});

it("keeps a saved plan locked when its invite cannot be read", async () => {
  const id = "22222222-2222-4222-8222-222222222222";
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/plans" ? Response.json({ plan: { plan: { id } } }) : Response.json({ inviteToken: null })));
  let hook: ReturnType<typeof useFairPintSave>;
  function Host() { hook = useFairPintSave(last); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Host)));
  await act(async () => { await hook.save("Alex", "london"); });
  expect(hook!.state).toMatchObject({ phase: "locked", planId: id, link: { phase: "failed" } });
  expect(hook!.url).toBeNull();
  act(() => root.unmount());
});

it.each([null, "fixture-account"].flatMap((returningId) =>
  ["unattempted", "cancelled", "failed", "unavailable"].map((outcome) => ({ returningId, outcome })),
))("only the host can resume after $outcome sharing and reload (account $returningId)", async ({ returningId, outcome }) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(last.startIso));
  const ownerId = account.session.user.id;
  const id = "33333333-3333-4333-8333-333333333333";
  const token = "b".repeat(32);
  const { clearPlanCapability, parsePlanCapabilitySnapshot, readPlanCapabilitySnapshot } = await import("@/lib/planSessionCapability");
  const { clearPlanInviteToken } = await import("@/lib/planInviteTokenClient");
  const { readOwnedActivePlan } = await import("@/lib/activePlan");
  const { useActivePlan } = await import("@/components/night/useActivePlan");
  const { default: Result } = await import("@/components/map/fairpint/FairPintResult");
  vi.spyOn(await import("@/components/wild/PintLine"), "default").mockImplementation(() => createElement(Fragment));
  vi.stubGlobal("navigator", { ...navigator, share: vi.fn() });
  if (outcome !== "unavailable" && outcome !== "unattempted") share.mockResolvedValueOnce(outcome);
  const fetcher = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
    if (input === "/api/plans") {
      expect(new Headers(options?.headers).get("authorization")).toBe("Bearer fixture-account-token");
      return Response.json({ plan: { plan: { id, inviteToken: outcome === "unavailable" ? null : token } }, memberToken: "fixture-member" });
    }
    if (input === `/api/plans/${id}`) return Response.json({ inviteToken: null });
    expect(input).toBe(`/api/plans/${id}/session`);
    if (options?.method === "PUT") {
      expect(new Headers(options.headers).get("authorization")).toBe("Bearer fixture-account-token");
      return Response.json({ claimed: true });
    }
    return Response.json({ active: true, role: "host", collaborationAuthorized: true });
  });
  vi.stubGlobal("fetch", fetcher);
  const initialShareAttempts = share.mock.calls.length;
  const host = document.createElement("div");
  document.body.append(host);
  let root = createRoot(host);
  let closed = false;
  let resumed: ReturnType<typeof useActivePlan> | undefined;
  function Resume() { resumed = useActivePlan(); return null; }
  try {
    await act(async () => root.render(createElement(Result, {
      typedName: "Alex", onName: () => {}, last, venues: [], start: last.start,
      busy: false, error: "", mobile: false, cityId: "london",
      onLineReady: () => {}, onEditStart: () => {}, onStart: () => {}, onBack: () => {},
      onClose: () => { closed = true; root.render(null); }, returnFocus: () => null,
    })));
    await act(async () => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await vi.dynamicImportSettled();
    });
    expect(host.textContent).toContain("Locked in.");
    expect(readOwnedActivePlan(ownerId)).toMatchObject({ id, startTime: last.startIso, role: "host" });
    const claims = fetcher.mock.calls.filter(([, options]) => options?.method === "PUT");
    expect(claims).toHaveLength(1);
    if (outcome === "unavailable") {
      const shareButton = [...host.querySelectorAll("button")].find((button) => button.textContent === "Share with the group chat")!;
      expect(shareButton.disabled).toBe(true);
      expect(host.textContent).toContain("Could not prepare the link. Try again.");
    } else if (outcome !== "unattempted") {
      const beforeShare = fetcher.mock.calls.length;
      await act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Share with the group chat")!.click());
      expect(share).toHaveBeenLastCalledWith(expect.objectContaining({ url: expect.stringContaining(`/invite/${token}`) }), { isCurrent: expect.any(Function) });
      expect(fetcher.mock.calls).toHaveLength(beforeShare);
      expect(host.textContent).toContain(outcome === "cancelled" ? "Share with the group chat" : "Could not open sharing. Copy the link instead.");
    }
    const shareAttempts = share.mock.calls.length;
    act(() => [...host.querySelectorAll("button")].find((button) => button.textContent === "Close")!.click());
    expect(share.mock.calls).toHaveLength(outcome === "unattempted" ? initialShareAttempts : shareAttempts);
    expect(closed).toBe(true);
    act(() => root.unmount());
    clearPlanCapability(id);
    clearPlanInviteToken(id);
    account.id = returningId;
    if (!returningId) publishAuthActionState({ status: "signed-out", identityResolved: true });
    root = createRoot(host);
    await act(async () => root.render(createElement(Resume)));
    if (!returningId) {
      expect(resumed).toMatchObject({ visible: false, ref: null });
      expect(readOwnedActivePlan(null)).toBeNull();
      return;
    }
    expect(resumed).toMatchObject({ visible: true, ref: { id, ownerId, role: "host" } });
    expect(parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(id))).toMatchObject({ role: "host", collaborationAuthorized: true });
    expect(readOwnedActivePlan("different-account")).toBeNull();
    const continuity = localStorage.getItem("pubmax_active_plan");
    expect(continuity).not.toContain("fixture-member");
    expect(continuity).not.toContain("fixture-account-token");
  } finally {
    act(() => root.unmount());
    clearPlanCapability(id);
    clearPlanInviteToken(id);
    host.remove();
  }
});

it.each([null, "hosthandle"])("keeps the organiser through a time change and drops the draw when the host leaves (handle %s)", async (handle) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-17T12:00:00Z"));
  const shards = await import("@/lib/slimShards");
  const loader = shards.createSlimShardLoader("london");
  const rows = [1, 2, 3].map((id) => ({
    id: `soho-${id}`, name: `Listed pub ${id}`, cheapestPrice: 5, borough: "Westminster",
    lat: 51.514, lng: -0.13, fairPint: [500, "https://example.com/menu", new Date().toISOString()] as const,
  }));
  const factory = vi.spyOn(shards, "createSlimShardLoader").mockReturnValue({
    ...loader, inBounds: async () => rows, coverageComplete: () => true,
  });
  const viewer = vi.spyOn(await import("@/components/auth/useViewerHandle"), "useViewerHandle").mockReturnValue(handle);
  const diagram = vi.spyOn(await import("@/components/wild/PintLine"), "default").mockImplementation(() => createElement(Fragment));
  let draws = 0;
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    if (input === "/api/plans/generate") {
      draws++;
      return Response.json({
        operationKey: `operation-${draws}`, groundingProof: `proof-${draws}`,
        inferredContext: inferNightContext("three stops in Soho").context,
        planningConfidence: { level: "low", warnings: [], missingEvidence: [], provenance: [], score: 0, routeReady: false },
        stops: rows.map((row) => ({ venueId: row.id, venueName: row.name })),
      });
    }
    expect(input).toBe("/api/plans");
    return Response.json({ plan: { plan: { id: "11111111-1111-4111-8111-111111111111", inviteToken: "a".repeat(32) } } });
  });
  await import("@/components/map/fairpint/FairPintResult");
  const { default: Gate } = await import("@/components/map/fairpint/FairPintGate");
  const session = account.session;
  const host = document.createElement("div"), root = createRoot(host);
  document.body.append(host);
  const setInput = (input: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  localStorage.clear();
  try {
    const renderGate = () => act(async () => root.render(createElement(Gate, {
      requested: true,
      priceReader: fairPence, mobile: false, cityId: "london", center: [-0.13, 51.514],
      bounds: { west: -0.135, east: -0.125, south: 51.51, north: 51.518 },
      onCommit: () => {}, onRoute: () => {},
    })));
    const draw = async () => {
      await act(async () => { await vi.dynamicImportSettled(); });
      await act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Plan a night in"))!.click());
      await act(async () => { await vi.dynamicImportSettled(); });
    };
    if (!handle) account.id = null;
    await renderGate();
    await draw();
    const name = () => host.querySelector<HTMLInputElement>("#fair-pint-name")!;
    expect(name().value).toBe(handle ?? "");
    act(() => setInput(name(), "Alex"));
    expect(name().value).toBe("Alex");
    const start = host.querySelector<HTMLInputElement>("#fair-pint-start")!;
    const later = new Date(new Date(`${start.value}:00Z`).getTime() + 3600000).toISOString().slice(0, 16);
    act(() => setInput(start, later));
    await act(async () => start.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(name().value).toBe("Alex");
    expect(host.querySelector<HTMLInputElement>("#fair-pint-start")?.value).toBe(later);
    if (!handle) {
      account.id = session.user.id;
      await renderGate();
      expect(name().value).toBe("Alex");
      expect(draws).toBe(2);
    }
    const lock = async () => {
      const button = [...host.querySelectorAll("button")].find((button) => button.textContent === "Lock it in")!;
      expect(button.disabled).toBe(false);
      await act(async () => { button.click(); await vi.dynamicImportSettled(); });
    };
    await lock();
    const saved = fetcher.mock.calls.find(([input]) => input === "/api/plans")!;
    const startIso = new Date(`${later}:00Z`).toISOString();
    expect(JSON.parse(String(saved[1]?.body))).toMatchObject({ creatorName: "Alex", startTime: startIso, groundingProof: "proof-2" });
    expect(new Headers(saved[1]?.headers).get("idempotency-key")).toBe("operation-2");
    expect(host.textContent).toContain("Locked in.");
    account.id = "next-account";
    account.session = { access_token: "next-token", user: { id: account.id } };
    await renderGate();
    expect(host.textContent).not.toContain("Locked in.");
    expect(host.querySelector("#fair-pint-name")).toBeNull();
    expect(host.textContent).toContain("Plan a night in");
    await draw();
    expect(name().value).not.toBe("Alex");
    act(() => setInput(name(), "Jo"));
    await lock();
    const creates = fetcher.mock.calls.filter(([input]) => input === "/api/plans");
    expect(creates).toHaveLength(2);
    const next = new Headers(creates[1]![1]?.headers);
    expect(next.get("authorization")).toBe("Bearer next-token");
    const nextPayload = JSON.parse(String(creates[1]![1]?.body));
    expect(nextPayload).toMatchObject({ creatorName: "Jo", groundingProof: "proof-3" });
    expect(next.get("idempotency-key")).toBe("operation-3");
    expect(host.textContent).toContain("Locked in.");
  } finally {
    account.session = session;
    act(() => root.unmount()); host.remove();
    factory.mockRestore(); viewer.mockRestore(); diagram.mockRestore(); fetcher.mockRestore(); localStorage.clear();
  }
});
it("shows the server's sign-in words and keeps the plan editable when the save is refused", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Sign in to save your Plan.", code: "UNAUTHENTICATED" }, { status: 401 })));
  let hook: ReturnType<typeof useFairPintSave>;
  function Host() { hook = useFairPintSave(last); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Host)));
  await act(async () => { await hook.save("Alex", "london"); });
  expect(hook!.state).toMatchObject({ phase: "editing", notice: "Sign in to save your Plan." });
  act(() => root.unmount());
});
