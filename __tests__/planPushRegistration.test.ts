// @vitest-environment jsdom
import { guestPlanIsSomebodyElses, noteGuestTab } from "@/lib/guestPlanProof";
import { guestPlanFromLink, keepGuestPlanForSignIn, showTabPlan } from "@/lib/planSignIn";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ realStore: false, failPost: false, user: "fake-a", session: "fake-session-a", pending: undefined as undefined | ((response: Response) => void), rejectPending: undefined as undefined | ((error: Error) => void), patchResponse: undefined as Promise<Response> | undefined, calls: [] as Array<{ method: string; sequence: number; generation?: number }> }));
vi.mock("@/lib/deviceAccountIdentity", () => ({ deviceAccountOwner: () => state.user, noteDevicePlanLeft: () => () => {} }));
vi.mock("@/lib/authProviderRevision", () => ({ providerOwnsSession: (_provider: string, userId: string) => state.user === userId }));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: async (_url: string, init: RequestInit) => {
  const body = JSON.parse(String(init.body));
  state.calls.push({ method: String(init.method), sequence: body.sequence, generation: body.generation });
  if (state.realStore) {
    const { memoryPushTokenStore } = await import("@/lib/pushTokenStore");
    if (init.method === "POST" && state.failPost) return Response.json({}, { status: 503 });
    const input = { token: body.token, platform: body.platform };
    const result = init.method === "POST"
      ? await memoryPushTokenStore.writePlanOwner(input, state.user, body.sequence, state.session, undefined, body.generation)
      : await memoryPushTokenStore.writePlanOwner(input, null, body.sequence, undefined, body.expectedUserId, undefined, body.expectedSessionId, state.user, state.session);
    return Response.json(result, { status: result.applied ? 200 : 409 });
  }
  if (init.method === "POST") return new Promise<Response>((resolve, reject) => { state.pending = resolve; state.rejectPending = reject; });
  const response = state.patchResponse;
  state.patchResponse = undefined;
  return response ?? Response.json({ ok: true, generation: 1 });
} }));
const tray = vi.hoisted(() => ({ clear: vi.fn<(signal: AbortSignal) => Promise<void>>(async () => {}) }));
vi.mock("@/lib/nativePush", () => ({ clearDeliveredNativeMessagePush: tray.clear }));
import { beginPlanPushDeparture, enablePlanPush, planPushEnabled, releasePlanPush, startPlanPushSession } from "@/lib/planPushRegistration";

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); state.user = "fake-a"; state.session = "fake-session-a"; state.realStore = false; state.failPost = false; state.pending = undefined; state.rejectPending = undefined; state.patchResponse = undefined; state.calls = []; startPlanPushSession(null); startPlanPushSession("fake-a", "fake-session-a"); });
beforeEach(() => {
  vi.stubGlobal("AbortSignal", new Proxy(AbortSignal, {
    get: (target, key, receiver) => key === "any" || key === "timeout" ? undefined : Reflect.get(target, key, receiver),
  }));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("aborts an overdue detach without forgetting the enabled binding", async () => {
  vi.useFakeTimers();
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "fake-device", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", enabled: true, sequence: 1 }));
  let signal: AbortSignal | null | undefined;
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    signal = init.signal;
    return new Promise<Response>((_resolve, reject) => {
      signal!.addEventListener("abort", () => reject(new DOMException("Timed out", "TimeoutError")), { once: true });
    });
  });
  const removal = releasePlanPush("fake-a", "fake-bearer");
  const outcome = expect(removal).rejects.toMatchObject({ name: "TimeoutError" });
  await vi.advanceTimersByTimeAsync(2999);
  expect(signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await outcome;
  expect(signal?.aborted).toBe(true);
  expect(planPushEnabled("fake-a")).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["sign-out", "account switch", "device removal"] as const)("clears the account's alerts from the tray only on %s", async exit => {
  tray.clear.mockClear();
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "fake-device", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", enabled: true, sequence: 1 }));
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ generation: 1 })));
  const endDeparture = exit === "sign-out" ? beginPlanPushDeparture() : () => {};
  try { await releasePlanPush("fake-a", exit === "account switch" ? "fake-bearer" : undefined); }
  finally { endDeparture(); }
  expect(tray.clear).toHaveBeenCalledTimes(exit === "device removal" ? 0 : 1);
});

it("does not wait past the detach deadline for a stalled tray", async () => {
  vi.useFakeTimers();
  tray.clear.mockImplementationOnce(() => new Promise(() => {}));
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "fake-device", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", enabled: true, sequence: 1 }));
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ generation: 1 })));
  const removal = releasePlanPush("fake-a", "fake-bearer");
  await vi.advanceTimersByTimeAsync(3000);
  await expect(removal).resolves.toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["success", "rejected", "invalid-body"])("clears the detach deadline after %s", async outcome => {
  vi.useFakeTimers();
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "fake-device", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", enabled: true, sequence: 1 }));
  state.patchResponse = Promise.resolve(outcome === "success"
    ? Response.json({ generation: 1 })
    : outcome === "rejected" ? new Response(null, { status: 503 }) : new Response("invalid"));
  const removal = releasePlanPush("fake-a");
  if (outcome === "success") await expect(removal).resolves.toBeUndefined();
  else await expect(removal).rejects.toThrow();
  expect(planPushEnabled("fake-a")).toBe(outcome !== "success");
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["getter", "read"])("allows authentication without a binding when storage fails at its %s", async (failure) => {
  expect(planPushEnabled("fake-a")).toBe(false);
  if (failure === "getter") vi.spyOn(window, "localStorage", "get").mockImplementation(() => { throw new Error("blocked"); });
  else vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
  const { withPlanPushAccount } = await import("@/lib/planPushRegistration");
  const installed = vi.fn(async () => "installed");
  await expect(withPlanPushAccount("unused-without-binding", installed)).resolves.toBe("installed");
  await expect(releasePlanPush()).resolves.toBeUndefined();
  expect(installed).toHaveBeenCalledOnce();
  expect(state.calls).toEqual([]);
});

const GUEST_ROUTE = { "pubmax:plan-route-draft:v2": "guest route" };
function leaveForSignIn() {
  showTabPlan(localStorage, sessionStorage, GUEST_ROUTE);
  keepGuestPlanForSignIn(localStorage, sessionStorage);
}

it("counts a sign-in on this tab as the guest's proof, and a session restored without them as none", async () => {
  const { withPlanPushAccount, withTabSignIn } = await import("@/lib/planPushRegistration");
  const token = `fake.${btoa(JSON.stringify({ sub: "fake-b" }))}.fake`;
  noteGuestTab(sessionStorage, null, null);
  await withPlanPushAccount(token, async () => undefined);
  expect(guestPlanIsSomebodyElses(localStorage, sessionStorage, "fake-b")).toBe(true);
  leaveForSignIn();
  // Another tab can bind this account before this one does, so it must find the route already waiting.
  await withTabSignIn(token, async () => {
    expect(guestPlanFromLink(localStorage, null, "fake-b")?.local).toEqual(GUEST_ROUTE);
    return { ok: true };
  });
  expect(guestPlanIsSomebodyElses(localStorage, sessionStorage, "fake-b")).toBe(false);
});

it.each<[string, () => Promise<{ data: { session: unknown }; error: unknown } | null>]>([
  ["fails", async () => ({ data: { session: null }, error: new Error("refused") })],
  ["returns no session", async () => ({ data: { session: null }, error: null })],
  ["is cancelled", async () => null],
  ["throws", async () => { throw new Error("offline"); }],
])("counts no proof when the sign-in on this tab %s", async (_, install) => {
  const { withTabSignIn } = await import("@/lib/planPushRegistration");
  noteGuestTab(sessionStorage, null, null);
  leaveForSignIn();
  await withTabSignIn(`fake.${btoa(JSON.stringify({ sub: "fake-a" }))}.fake`, install).catch(() => null);
  expect(guestPlanFromLink(localStorage, null, "fake-a")).toBeNull();
  // A stranger starts a Plan here, then A signs in from another tab.
  expect(guestPlanIsSomebodyElses(localStorage, sessionStorage, "fake-a")).toBe(true);
});

it.each([true, false])("reconciles a new session for the same account with session already started: %s", async started => {
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "fake-device", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", enabled: true, sequence: 1 }));
  const sessionId = "22222222-2222-4222-8222-222222222222";
  if (started) startPlanPushSession("fake-a", sessionId);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ generation: 1 })));
  const { withPlanPushAccount } = await import("@/lib/planPushRegistration");
  const claims = btoa(JSON.stringify({ sub: "fake-a", session_id: sessionId }));
  await withPlanPushAccount(`fake.${claims}.fake`, async () => { startPlanPushSession("fake-a", sessionId); });
  expect(planPushEnabled("fake-a")).toBe(false);
  const enabled = enablePlanPush("fake-device", "ios", "fake-a");
  await vi.waitFor(() => expect(state.pending).toBeTypeOf("function"));
  expect(state.calls[0]?.generation).toBe(1);
  state.pending!(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
  expect(await enabled).toBe(true);
});

it("keeps alerts attached through refreshes of the same auth session", async () => {
  const sessionId = "22222222-2222-4222-8222-222222222222";
  startPlanPushSession("fake-a", sessionId);
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "fake-device", platform: "ios", userId: "fake-a", sessionId, enabled: true, sequence: 1 }));
  const network = vi.fn();
  vi.stubGlobal("fetch", network);
  const { preparePlanPushAccount } = await import("@/lib/planPushRegistration");
  const claims = btoa(JSON.stringify({ sub: "fake-a", session_id: sessionId }));
  await preparePlanPushAccount(`fake.${claims}.fake`);
  expect(planPushEnabled("fake-a")).toBe(true);
  expect(network).not.toHaveBeenCalled();
  expect(state.calls).toEqual([]);
});

it("blocks an account change when a known binding cannot be removed from storage", async () => {
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "fake-device", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", enabled: true, sequence: 1 }));
  expect(planPushEnabled("fake-a")).toBe(true);
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => { throw new Error("blocked"); });
  const { withPlanPushAccount } = await import("@/lib/planPushRegistration");
  const claims = btoa(JSON.stringify({ sub: "fake-b", session_id: "22222222-2222-4222-8222-222222222222" }));
  const install = vi.fn();
  await expect(withPlanPushAccount(`fake.${claims}.fake`, install)).rejects.toThrow("device storage");
  expect(install).not.toHaveBeenCalled();
});

it("moves an enabled native registration to the rotated token", async () => {
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "old-token", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", enabled: true, sequence: 1 }));
  const { refreshPlanPush } = await import("@/lib/planPushRegistration");
  const refreshed = refreshPlanPush("new-token", "ios");
  await vi.waitFor(() => expect(state.pending).toBeTypeOf("function"));
  expect(state.calls.map(call => call.method)).toEqual(["PATCH", "POST"]);
  state.pending!(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
  expect(await refreshed).toBe(true);
  expect(JSON.parse(localStorage.getItem("pubmax:plan-push-binding")!).token).toBe("new-token");
  expect(planPushEnabled("fake-a")).toBe(true);
});

it("enables alerts with a replacement token after alerts were turned off", async () => {
  state.realStore = true;
  await expect(enablePlanPush("fake-old", "ios", "fake-a")).resolves.toBe(true);
  await releasePlanPush("fake-a");
  await expect(enablePlanPush("fake-new", "ios", "fake-a")).resolves.toBe(true);
  expect(planPushEnabled("fake-a")).toBe(true);
  expect(JSON.parse(localStorage.getItem("pubmax:plan-push-binding")!).token).toBe("fake-new");
});

it("does not register a replacement token after the account changes during detach", async () => {
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "fake-old", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", enabled: false, sequence: 1 }));
  let finishDetach!: (response: Response) => void;
  state.patchResponse = new Promise(resolve => { finishDetach = resolve; });
  const replacement = enablePlanPush("fake-new", "ios", "fake-a");
  state.user = "fake-b";
  startPlanPushSession("fake-b", "fake-session-b");
  finishDetach(Response.json({ generation: 1 }));
  await expect(replacement).resolves.toBe(false);
  expect(state.calls.map(call => call.method)).toEqual(["PATCH"]);
});

it.each(["ios", "android"] as const)("does not re-register an unchanged enabled %s token", async platform => {
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "fake-device", platform, userId: "fake-a", sessionId: "fake-session-a", enabled: true, sequence: 1 }));
  const { refreshPlanPush } = await import("@/lib/planPushRegistration");
  expect(await refreshPlanPush("fake-device", platform)).toBe(true);
  expect(state.calls).toEqual([]);
  expect(planPushEnabled("fake-a")).toBe(true);
});

it.each((["ios", "android"] as const).flatMap(platform => ([429, 503, "network"] as const).map(failure => ({ platform, failure }))))("retains $platform consent and recovers a rotated token after $failure", async ({ platform, failure }) => {
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "old-token", platform, userId: "fake-a", sessionId: "fake-session-a", enabled: true, sequence: 1 }));
  const { refreshPlanPush } = await import("@/lib/planPushRegistration");
  const refreshed = refreshPlanPush("new-token", platform);
  const outcome = failure === "network" ? expect(refreshed).rejects.toThrow("offline") : expect(refreshed).resolves.toBe(false);
  await vi.waitFor(() => expect(state.pending).toBeTypeOf("function"));
  expect(planPushEnabled("fake-a")).toBe(true);
  if (failure === "network") state.rejectPending!(new Error("offline"));
  else state.pending!(Response.json({ error: "unavailable" }, { status: failure }));
  await outcome;
  expect(planPushEnabled("fake-a")).toBe(true);
  expect(JSON.parse(localStorage.getItem("pubmax:plan-push-binding")!).token).toBe("new-token");
  const retried = refreshPlanPush("new-token", platform);
  await vi.waitFor(() => expect(state.calls).toHaveLength(3));
  expect(state.calls.map(call => call.method)).toEqual(["PATCH", "POST", "POST"]);
  state.pending!(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
  expect(await retried).toBe(true);
  expect(await refreshPlanPush("new-token", platform)).toBe(true);
  expect(state.calls).toHaveLength(3);
});

it("does not retain consent after a failed first opt-in", async () => {
  const enabled = enablePlanPush("fake-device", "ios", "fake-a");
  await vi.waitFor(() => expect(state.pending).toBeTypeOf("function"));
  state.pending!(Response.json({ error: "unavailable" }, { status: 503 }));
  expect(await enabled).toBe(false);
  expect(planPushEnabled("fake-a")).toBe(false);
});

it("does not send a registration after cancellation", async () => {
  const controller = new AbortController();
  controller.abort();
  const cancelled = enablePlanPush("fake-device", "ios", "fake-a", controller.signal);
  state.pending?.(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
  expect(await cancelled).toBe(false);
  expect(state.calls).toEqual([]);
  expect(localStorage.getItem("pubmax:plan-push-binding")).toBeNull();
});

it.each([false, true])("preserves a newer binding when a cancelled request rejects: %s", async rejects => {
  const controller = new AbortController();
  const cancelled = enablePlanPush("fake-device", "ios", "fake-a", controller.signal);
  const finishCancelled = state.pending!;
  const rejectCancelled = state.rejectPending!;
  const newer = enablePlanPush("fake-device", "ios", "fake-a");
  state.pending!(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
  expect(await newer).toBe(true);
  controller.abort();
  if (rejects) {
    const outcome = expect(cancelled).rejects.toThrow("Cancelled");
    rejectCancelled(new DOMException("Cancelled", "AbortError"));
    await outcome;
  } else {
    finishCancelled(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
    expect(await cancelled).toBe(false);
  }
  expect(planPushEnabled("fake-a")).toBe(true);
  expect(state.calls.map(call => call.method)).toEqual(["POST", "POST"]);
});

it("detaches an unconfirmed rotated token before installing another account", async () => {
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "old-token", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", enabled: true, sequence: 1 }));
  const { refreshPlanPush, withPlanPushAccount } = await import("@/lib/planPushRegistration");
  const refreshed = refreshPlanPush("new-token", "ios");
  await vi.waitFor(() => expect(state.pending).toBeTypeOf("function"));
  state.pending!(Response.json({ error: "unavailable" }, { status: 503 }));
  expect(await refreshed).toBe(false);
  const network = vi.fn(async () => Response.json({ generation: 1 }));
  vi.stubGlobal("fetch", network);
  const claims = btoa(JSON.stringify({ sub: "fake-b", session_id: "22222222-2222-4222-8222-222222222222" }));
  await withPlanPushAccount(`fake.${claims}.fake`, async () => { state.user = "fake-b"; });
  const request = network.mock.calls[0] as unknown as [string, RequestInit];
  expect(JSON.parse(String(request[1].body))).toMatchObject({ token: "new-token", expectedUserId: "fake-a" });
  expect(localStorage.getItem("pubmax:plan-push-binding")).toBeNull();
});

it("does not restore consent when alerts are turned off during a token refresh", async () => {
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "old-token", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", enabled: true, sequence: 1 }));
  const { refreshPlanPush } = await import("@/lib/planPushRegistration");
  const refreshed = refreshPlanPush("new-token", "ios");
  await vi.waitFor(() => expect(state.pending).toBeTypeOf("function"));
  await releasePlanPush("fake-a");
  state.pending!(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
  expect(await refreshed).toBe(false);
  expect(planPushEnabled("fake-a")).toBe(false);
  expect(JSON.parse(localStorage.getItem("pubmax:plan-push-binding")!)).toMatchObject({ userId: "fake-a", enabled: false });
});

it("does not restore consent when alerts are turned off during token detachment", async () => {
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "old-token", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", enabled: true, sequence: 1 }));
  let finish!: (response: Response) => void;
  state.patchResponse = new Promise(resolve => { finish = resolve; });
  const { refreshPlanPush } = await import("@/lib/planPushRegistration");
  const refreshed = refreshPlanPush("new-token", "ios");
  await releasePlanPush("fake-a");
  finish(Response.json({ generation: 1 }));
  expect(await refreshed).toBe(false);
  expect(state.calls.map(call => call.method)).toEqual(["PATCH", "PATCH"]);
  expect(planPushEnabled("fake-a")).toBe(false);
  expect(JSON.parse(localStorage.getItem("pubmax:plan-push-binding")!)).toMatchObject({ userId: "fake-a", enabled: false });
});

it("does not enable Plan ownership during refresh without an active opt-in", async () => {
  const { refreshPlanPush } = await import("@/lib/planPushRegistration");
  expect(await refreshPlanPush("new-token", "android")).toBe(false);
  expect(state.calls).toEqual([]);
});

it("forgets the deleted owner's generation when its server record cascades away", async () => {
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "fake-device", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", enabled: true, sequence: 1 }));
  localStorage.setItem("pubmax:plan-push-generations", JSON.stringify({ "fake-device": 3 }));
  const { forgetDeletedAccountPlanPush } = await import("@/lib/planPushRegistration");
  forgetDeletedAccountPlanPush("fake-a");
  state.user = "fake-b";
  startPlanPushSession("fake-b", "new-session-b");
  const enabled = enablePlanPush("fake-device", "ios", "fake-b");
  await vi.waitFor(() => expect(state.pending).toBeTypeOf("function"));
  expect(state.calls[0]?.generation).toBe(0);
  state.pending!(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
  expect(await enabled).toBe(true);
});

it("fences an unfinished registration before account departure", async () => {
  const old = enablePlanPush("fake-device", "ios", "fake-a");
  await vi.waitFor(() => expect(state.pending).toBeTypeOf("function"));
  const finish = state.pending!;
  const endDeparture = beginPlanPushDeparture();
  await releasePlanPush("fake-a");
  expect(state.calls[1]!.sequence).toBeGreaterThan(state.calls[0]!.sequence);
  state.user = "fake-b";
  startPlanPushSession("fake-b", "fake-session-b");
  endDeparture();
  const next = enablePlanPush("fake-device", "ios", "fake-b");
  await vi.waitFor(() => expect(state.calls).toHaveLength(3));
  const finishNext = state.pending!;
  expect(state.calls[2]!.generation).toBe(1);
  finish(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
  expect(await old).toBe(false);
  finishNext(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
  expect(await next).toBe(true);
  expect(planPushEnabled("fake-b")).toBe(true);
  expect(planPushEnabled("fake-a")).toBe(false);
  await releasePlanPush("fake-a");
  expect(planPushEnabled("fake-b")).toBe(true);
});

it("detaches the old owner before a different account is installed", async () => {
  startPlanPushSession("fake-b", "22222222-2222-4222-8222-222222222222");
  startPlanPushSession("fake-a", "fake-session-a");
  const old = enablePlanPush("fake-device", "ios", "fake-a");
  await vi.waitFor(() => expect(state.pending).toBeTypeOf("function"));
  state.pending!(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
  expect(await old).toBe(true);
  const network = vi.fn(async () => Response.json({ ok: true, generation: 1 }));
  vi.stubGlobal("fetch", network);
  const claims = btoa(JSON.stringify({ sub: "fake-b", session_id: "22222222-2222-4222-8222-222222222222" }));
  const { preparePlanPushAccount } = await import("@/lib/planPushRegistration");
  await preparePlanPushAccount(`fake.${claims}.fake`);
  expect(planPushEnabled("fake-a")).toBe(false);
  state.user = "fake-b";
  startPlanPushSession("fake-b", "22222222-2222-4222-8222-222222222222");
  const next = enablePlanPush("fake-device", "ios", "fake-b");
  await vi.waitFor(() => expect(state.calls).toHaveLength(2));
  expect(state.calls[1]!.generation).toBe(1);
  state.pending!(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
  expect(await next).toBe(true);
  const request = network.mock.calls[0] as unknown as [string, RequestInit];
  expect(request[0]).toBe("/api/push-tokens");
  expect(JSON.parse(String(request[1].body))).toMatchObject({ token: "fake-device", expectedUserId: "fake-a" });
  vi.unstubAllGlobals();
});

it("does not install another callback account before the detach completes", async () => {
  const old = enablePlanPush("fake-device", "ios", "fake-a");
  await vi.waitFor(() => expect(state.pending).toBeTypeOf("function"));
  state.pending!(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
  await old;
  let finish!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
  const claims = btoa(JSON.stringify({ sub: "fake-b", session_id: "22222222-2222-4222-8222-222222222222" }));
  const { establishAuthCallbackSession } = await import("@/lib/authCallbackClient");
  const setSession = vi.fn(async () => ({ data: { session: { user: "fake-b" } }, error: null }));
  const installation = establishAuthCallbackSession({ setSession }, { accessToken: `fake.${claims}.fake`, refreshToken: "fake-refresh" });
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  expect(setSession).not.toHaveBeenCalled();
  finish(Response.json({ ok: true, generation: 1 }));
  expect(await installation).toMatchObject({ failed: false, session: { user: "fake-b" } });
  expect(planPushEnabled("fake-a")).toBe(false);
  vi.unstubAllGlobals();
});

it("refuses a different callback account when detachment fails", async () => {
  const old = enablePlanPush("fake-device", "ios", "fake-a");
  await vi.waitFor(() => expect(state.pending).toBeTypeOf("function"));
  state.pending!(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
  await old;
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "offline" }, { status: 503 })));
  const claims = btoa(JSON.stringify({ sub: "fake-b", session_id: "22222222-2222-4222-8222-222222222222" }));
  const { establishAuthCallbackSession } = await import("@/lib/authCallbackClient");
  const setSession = vi.fn(async () => ({ data: { session: null }, error: null }));
  const result = await establishAuthCallbackSession({ setSession }, { accessToken: `fake.${claims}.fake`, refreshToken: "fake-refresh" });
  expect(result.failed).toBe(true);
  expect(setSession).not.toHaveBeenCalled();
  expect(planPushEnabled("fake-a")).toBe(true);
  vi.unstubAllGlobals();
});

it("keeps a stale tab's session generation after another account detaches", async () => {
  const initial = enablePlanPush("fake-device", "ios", "fake-a");
  await vi.waitFor(() => expect(state.pending).toBeTypeOf("function"));
  state.pending!(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
  await initial;
  const endDeparture = beginPlanPushDeparture();
  await releasePlanPush("fake-a");
  endDeparture();
  startPlanPushSession(null);
  startPlanPushSession("fake-a", "fake-session-a");
  const late = enablePlanPush("fake-device", "ios", "fake-a");
  await vi.waitFor(() => expect(state.calls).toHaveLength(3));
  expect(state.calls[2]!.sequence).toBeGreaterThan(state.calls[1]!.sequence);
  expect(state.calls[2]!.generation).toBe(0);
  state.pending!(Response.json({ error: "conflict" }, { status: 409 }));
  await expect(late).rejects.toThrow("Sign out and sign in again");
});

it("does not install a cancelled native session after its detach completes", async () => {
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "fake-device", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", enabled: true, sequence: 1 }));
  let finish!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
  const claims = btoa(JSON.stringify({ sub: "fake-b", session_id: "22222222-2222-4222-8222-222222222222" }));
  const { installNativeSession } = await import("@/lib/authClient");
  const setSession = vi.fn(async () => ({ data: { session: null }, error: null }));
  const auth = { getSession: async () => ({ data: { session: null }, error: null }), setSession };
  let current = true;
  const installation = installNativeSession(auth as never, { access_token: `fake.${claims}.fake`, refresh_token: "fake-refresh" } as never, () => current);
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  current = false;
  finish(Response.json({ ok: true, generation: 1 }));
  expect(await installation).toBeNull();
  expect(setSession).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it("uses the current session to detach when a stale local binding was superseded", async () => {
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "fake-device", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", enabled: false, sequence: 1 }));
  state.user = "fake-b";
  startPlanPushSession("fake-b", "22222222-2222-4222-8222-222222222222");
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "conflict" }, { status: 409 })));
  const claims = btoa(JSON.stringify({ sub: "fake-c", session_id: "33333333-3333-4333-8333-333333333333" }));
  const { preparePlanPushAccount } = await import("@/lib/planPushRegistration");
  await expect(preparePlanPushAccount(`fake.${claims}.fake`)).resolves.toBeUndefined();
  expect(state.calls).toEqual([expect.objectContaining({ method: "PATCH" })]);
  expect(localStorage.getItem("pubmax:plan-push-binding")).toBeNull();
  vi.unstubAllGlobals();
});

it.each(["disable", "failed setup"].flatMap(scenario => [false, true].map(reload => ({ scenario, reload }))))("allows opt-in after $scenario with reload: $reload", async ({ scenario, reload }) => {
  const { memoryPushTokenStore, __resetMemoryPushTokens } = await import("@/lib/pushTokenStore");
  __resetMemoryPushTokens();
  state.realStore = true;
  state.failPost = scenario === "failed setup";
  expect(await enablePlanPush("fake-device", "ios", "fake-a")).toBe(!state.failPost);
  await releasePlanPush("fake-a");
  expect(await memoryPushTokenStore.accountTargets(["fake-a"])).toEqual([]);
  expect(planPushEnabled("fake-a")).toBe(false);
  if (reload) {
    startPlanPushSession(null);
    startPlanPushSession("fake-a", "fake-session-a");
  }
  state.failPost = false;
  expect(await enablePlanPush("fake-device", "ios", "fake-a")).toBe(true);
  expect(planPushEnabled("fake-a")).toBe(true);
  expect(JSON.parse(sessionStorage.getItem("pubmax:plan-push-session:fake-a:fake-session-a")!)).toEqual([["fake-device", 1]]);
  expect(await memoryPushTokenStore.accountTargets(["fake-a"])).toEqual([{ token: "fake-device", platform: "ios" }]);
});

it.each((["web", "ios", "android"] as const).flatMap(platform => ["disable", "failed setup", "cancelled setup"].map(scenario => ({ platform, scenario }))))("fences a late $platform opt-in after $scenario before installing another account", async ({ platform, scenario }) => {
  const { memoryPushTokenStore, __resetMemoryPushTokens } = await import("@/lib/pushTokenStore");
  const { withPlanPushAccount } = await import("@/lib/planPushRegistration");
  __resetMemoryPushTokens();
  if (scenario === "cancelled setup") {
    const controller = new AbortController();
    const cancelled = enablePlanPush("fake-device", platform, "fake-a", controller.signal);
    const request = state.calls[0]!;
    await memoryPushTokenStore.writePlanOwner({ token: "fake-device", platform }, "fake-a", request.sequence, "fake-session-a", undefined, request.generation);
    state.realStore = true;
    controller.abort();
    state.pending!(Response.json({ generation: 0 }));
    expect(await cancelled).toBe(false);
  } else {
    state.realStore = true;
    state.failPost = scenario === "failed setup";
    expect(await enablePlanPush("fake-device", platform, "fake-a")).toBe(!state.failPost);
    await releasePlanPush("fake-a");
  }
  expect(planPushEnabled("fake-a")).toBe(false);
  expect(await memoryPushTokenStore.accountTargets(["fake-a"])).toEqual([]);
  const nextSession = "22222222-2222-4222-8222-222222222222";
  let detachSequence = state.calls.at(-1)!.sequence;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    detachSequence = body.sequence;
    const result = await memoryPushTokenStore.writePlanOwner({ token: body.token, platform: body.platform }, null, body.sequence, undefined, body.expectedUserId, undefined, body.expectedSessionId, "fake-b", nextSession);
    return Response.json(result, { status: result.applied ? 200 : 409 });
  });
  const claims = btoa(JSON.stringify({ sub: "fake-b", session_id: nextSession }));
  await withPlanPushAccount(`fake.${claims}.fake`, async () => {
    const late = await memoryPushTokenStore.writePlanOwner({ token: "fake-device", platform }, "fake-a", detachSequence + 1, "fake-session-a", undefined, 1);
    expect(late.applied).toBe(false);
    state.user = "fake-b";
    state.session = nextSession;
    startPlanPushSession("fake-b", nextSession);
  });
  expect(await memoryPushTokenStore.accountTargets(["fake-a"])).toEqual([]);
  state.failPost = false;
  expect(await enablePlanPush("fake-device", platform, "fake-b")).toBe(true);
  expect(await memoryPushTokenStore.accountTargets(["fake-b"])).toEqual([{ token: "fake-device", platform }]);
});

it("moves native delivery eligibility from the old token to the refreshed token", async () => {
  const { memoryPushTokenStore, __resetMemoryPushTokens } = await import("@/lib/pushTokenStore");
  const { refreshPlanPush } = await import("@/lib/planPushRegistration");
  __resetMemoryPushTokens();
  state.realStore = true;
  await enablePlanPush("old-token", "ios", "fake-a");
  expect(await refreshPlanPush("new-token", "ios")).toBe(true);
  expect(await memoryPushTokenStore.accountTargets(["fake-a"])).toEqual([{ token: "new-token", platform: "ios" }]);
  expect(planPushEnabled("fake-a")).toBe(true);
});

it("allows opt-in after an in-flight registration is cancelled", async () => {
  const { memoryPushTokenStore, __resetMemoryPushTokens } = await import("@/lib/pushTokenStore");
  __resetMemoryPushTokens();
  const controller = new AbortController();
  const cancelled = enablePlanPush("fake-device", "ios", "fake-a", controller.signal);
  const request = state.calls[0]!;
  await memoryPushTokenStore.writePlanOwner({ token: "fake-device", platform: "ios" }, "fake-a", request.sequence, "fake-session-a", undefined, request.generation);
  state.realStore = true;
  controller.abort();
  state.pending!(Response.json({ ok: true, generation: state.calls.at(-1)?.generation ?? 0 }));
  expect(await cancelled).toBe(false);
  expect(await memoryPushTokenStore.accountTargets(["fake-a"])).toEqual([]);
  expect(await enablePlanPush("fake-device", "ios", "fake-a")).toBe(true);
  expect(await memoryPushTokenStore.accountTargets(["fake-a"])).toEqual([{ token: "fake-device", platform: "ios" }]);
});


it("recovers a stale tab generation after the same session disables alerts", async () => {
  const { memoryPushTokenStore, __resetMemoryPushTokens } = await import("@/lib/pushTokenStore");
  __resetMemoryPushTokens();
  state.realStore = true;
  expect(await enablePlanPush("fake-device", "ios", "fake-a")).toBe(true);
  const oldTabState = sessionStorage.getItem("pubmax:plan-push-session:fake-a:fake-session-a")!;
  await releasePlanPush("fake-a");
  sessionStorage.setItem("pubmax:plan-push-session:fake-a:fake-session-a", oldTabState);
  startPlanPushSession(null);
  startPlanPushSession("fake-a", "fake-session-a");
  expect(await enablePlanPush("fake-device", "ios", "fake-a")).toBe(true);
  expect(planPushEnabled("fake-a")).toBe(true);
  expect(JSON.parse(sessionStorage.getItem("pubmax:plan-push-session:fake-a:fake-session-a")!)).toEqual([["fake-device", 1]]);
  expect(await memoryPushTokenStore.accountTargets(["fake-a"])).toEqual([{ token: "fake-device", platform: "ios" }]);
  await releasePlanPush("fake-a");
  expect(await enablePlanPush("fake-device", "ios", "fake-a")).toBe(true);
});

it("keeps the latest confirmed generation when detach responses arrive out of order", async () => {
  localStorage.setItem("pubmax:plan-push-binding", JSON.stringify({ token: "fake-device", platform: "ios", userId: "fake-a", sessionId: "fake-session-a", enabled: true, sequence: 1 }));
  let finish!: (response: Response) => void;
  state.patchResponse = new Promise(resolve => { finish = resolve; });
  const older = releasePlanPush("fake-a");
  state.patchResponse = Promise.resolve(Response.json({ generation: 2 }));
  await releasePlanPush("fake-a");
  finish(Response.json({ generation: 1 }));
  await older;
  expect(JSON.parse(localStorage.getItem("pubmax:plan-push-generations")!)).toEqual({ "fake-device": 2 });
  expect(JSON.parse(sessionStorage.getItem("pubmax:plan-push-session:fake-a:fake-session-a")!)).toEqual([["fake-device", 2]]);
  expect(planPushEnabled("fake-a")).toBe(false);
});

it("accepts the server generation reset after the old account is deleted elsewhere", async () => {
  const { memoryPushTokenStore, __resetMemoryPushTokens } = await import("@/lib/pushTokenStore");
  const { withPlanPushAccount } = await import("@/lib/planPushRegistration");
  __resetMemoryPushTokens();
  state.realStore = true;
  for (let cycle = 0; cycle < 2; cycle += 1) {
    expect(await enablePlanPush("fake-device", "ios", "fake-a")).toBe(true);
    await releasePlanPush("fake-a");
  }
  expect(await enablePlanPush("fake-device", "ios", "fake-a")).toBe(true);
  __resetMemoryPushTokens();
  const nextSession = "22222222-2222-4222-8222-222222222222";
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const result = await memoryPushTokenStore.writePlanOwner({ token: body.token, platform: body.platform }, null, body.sequence, undefined, body.expectedUserId, undefined, body.expectedSessionId, "fake-b", nextSession);
    return Response.json(result, { status: result.applied ? 200 : 409 });
  });
  const claims = btoa(JSON.stringify({ sub: "fake-b", session_id: nextSession }));
  await withPlanPushAccount(`fake.${claims}.fake`, async () => {
    state.user = "fake-b";
    state.session = nextSession;
    startPlanPushSession("fake-b", nextSession);
  });
  expect(await enablePlanPush("fake-device", "ios", "fake-b")).toBe(true);
  expect(await memoryPushTokenStore.accountTargets(["fake-a"])).toEqual([]);
  expect(await memoryPushTokenStore.accountTargets(["fake-b"])).toEqual([{ token: "fake-device", platform: "ios" }]);
});

it("refuses a registration that finishes after the auth session changed", async () => {
  const enabled = enablePlanPush("fake-device", "ios", "fake-a");
  await vi.waitFor(() => expect(state.pending).toBeTypeOf("function"));
  startPlanPushSession("fake-a", "fake-session-a2");
  state.pending!(Response.json({ ok: true, generation: 4 }));
  await expect(enabled).rejects.toThrow("not ready");
  expect(planPushEnabled("fake-a")).toBe(false);
  expect(JSON.parse(localStorage.getItem("pubmax:plan-push-binding")!)).toMatchObject({ sessionId: "fake-session-a", enabled: false });
});
