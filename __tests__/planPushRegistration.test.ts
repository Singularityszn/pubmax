// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ user: "fake-a", pending: undefined as undefined | ((response: Response) => void), calls: [] as Array<{ method: string; sequence: number; generation?: number }> }));
vi.mock("@/lib/deviceAccountIdentity", () => ({ deviceAccountOwner: () => state.user }));
vi.mock("@/lib/authProviderRevision", () => ({ providerOwnsSession: (_provider: string, userId: string) => state.user === userId }));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: async (_url: string, init: RequestInit) => {
  const body = JSON.parse(String(init.body));
  state.calls.push({ method: String(init.method), sequence: body.sequence, generation: body.generation });
  if (init.method === "POST") return new Promise<Response>(resolve => { state.pending = resolve; });
  return Response.json({ ok: true, generation: 1 });
} }));
import { beginPlanPushDeparture, enablePlanPush, planPushEnabled, releasePlanPush, startPlanPushSession } from "@/lib/planPushRegistration";

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); state.user = "fake-a"; state.pending = undefined; state.calls = []; startPlanPushSession(null); startPlanPushSession("fake-a", "fake-session-a"); });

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
  finish(Response.json({ ok: true }));
  expect(await old).toBe(false);
  finishNext(Response.json({ ok: true }));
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
  state.pending!(Response.json({ ok: true }));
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
  state.pending!(Response.json({ ok: true }));
  expect(await next).toBe(true);
  const request = network.mock.calls[0] as unknown as [string, RequestInit];
  expect(request[0]).toBe("/api/push-tokens");
  expect(JSON.parse(String(request[1].body))).toMatchObject({ token: "fake-device", expectedUserId: "fake-a" });
  vi.unstubAllGlobals();
});

it("does not install another callback account before the detach completes", async () => {
  const old = enablePlanPush("fake-device", "ios", "fake-a");
  await vi.waitFor(() => expect(state.pending).toBeTypeOf("function"));
  state.pending!(Response.json({ ok: true }));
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
  state.pending!(Response.json({ ok: true }));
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
  state.pending!(Response.json({ ok: true }));
  await initial;
  await releasePlanPush("fake-a");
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
