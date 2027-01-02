import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { memoryStorage } from "@/__tests__/helpers/memoryStorage";
import { markActivePlan, readActivePlan, setActivePlanStopIndex, writeActivePlan } from "@/lib/activePlan";
import { setProviderAuthState, setProviderIdentity } from "@/lib/authProviderRevision";
import { DEVICE_ACCOUNT_OWNER_KEY, releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import {
  __resetPlanMutationOutboxForTests,
  applyActivePlanFlushRollbacks,
  enqueueNightCrawlAction,
  flushPlanMutationOutbox,
  hasPendingPlanMutation,
  keepArrivals,
  listPlanMutationOutbox,
  releaseUndoableArrivals,
  subscribePlanMutationOutbox,
  undoHeldArrival,
} from "@/lib/planMutationOutbox";
import { PLAN_MUTATION_OUTBOX_KEY } from "@/lib/planHeldCheckIns";

vi.mock("@/lib/authClient", async original => ({ ...await original<typeof import("@/lib/authClient")>(), getAccessToken: async () => "current-session" }));

const stop = { venueId: "venue-1", venueName: "The Bull", position: 0 };

describe("planMutationOutbox", () => {
  beforeEach(() => {
    const listeners = new Map<string, Set<EventListener>>();
    (globalThis as { window?: unknown }).window = {
      localStorage: memoryStorage(),
      dispatchEvent: (event: Event) => {
        listeners.get(event.type)?.forEach((listener) => listener(event));
        return true;
      },
      addEventListener: (name: string, listener: EventListener) => {
        const set = listeners.get(name) ?? new Set<EventListener>();
        set.add(listener);
        listeners.set(name, set);
      },
      removeEventListener: (name: string, listener: EventListener) => {
        listeners.get(name)?.delete(listener);
      },
    };
    __resetPlanMutationOutboxForTests();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ stops: [stop], plan: {}, crew: [], actions: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
  });

  afterEach(() => {
    __resetPlanMutationOutboxForTests();
    vi.unstubAllGlobals();
    delete (globalThis as { window?: unknown }).window;
  });

  it("flush confirms and removes the entry", async () => {
    await enqueueNightCrawlAction({
      expectedRouteRevision: 1,
      planId: "plan-1",
      type: "arrived",
      stop,
      idempotencyKey: "key-1",
      fingerprint: "fp-1",
      previousCursor: 0,
      optimisticCursor: 1,
    });
    const results = await flushPlanMutationOutbox({ planId: "plan-1" });
    const [, options] = vi.mocked(fetch).mock.calls[0]!;
    expect(JSON.parse(String(options?.body))).toMatchObject({ expectedRouteRevision: 1, venueId: stop.venueId });
    expect(results[0]?.outcome).toBe("confirmed");
    expect(results[0]?.previousCursor).toBe(0);
    expect(listPlanMutationOutbox("plan-1")).toHaveLength(0);
    expect(fetch).toHaveBeenCalledWith(
      "/api/plans/plan-1/actions",
      expect.objectContaining({
        method: "POST",
        headers: expect.any(Headers),
      }),
    );
    expect(new Headers(vi.mocked(fetch).mock.calls[0]?.[1]?.headers).get("idempotency-key")).toBe("key-1");
  });

  describe("an arrival from the Night card", () => {
    const arrive = () => enqueueNightCrawlAction({
      expectedRouteRevision: 1, planId: "plan-1", type: "arrived", stop,
      idempotencyKey: "key-1", fingerprint: "fp-1", previousCursor: 0, optimisticCursor: 1, undoable: true,
    });
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    it("is never sent once it is undone", async () => {
      const stopFlushing = subscribePlanMutationOutbox(() => void flushPlanMutationOutbox());
      const row = await arrive();
      await flushPlanMutationOutbox();
      expect(undoHeldArrival("plan-1", row.id)?.previousCursor).toBe(0);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetch).not.toHaveBeenCalled();
      stopFlushing();
    });

    it("is sent once after the wait, and then cannot be undone", async () => {
      const stopFlushing = subscribePlanMutationOutbox(() => void flushPlanMutationOutbox());
      const row = await arrive();
      await arrive();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetch).toHaveBeenCalledOnce();
      expect(undoHeldArrival("plan-1", row.id)).toBeNull();
      stopFlushing();
    });

    it("leaves at once when the page goes away", async () => {
      const stopFlushing = subscribePlanMutationOutbox(() => void flushPlanMutationOutbox());
      await arrive();
      releaseUndoableArrivals();
      await vi.advanceTimersByTimeAsync(0);
      expect(fetch).toHaveBeenCalledOnce();
      stopFlushing();
    });
  });

  it.each([
    ["moved it, and it follows its pub", [stop, { ...stop, venueId: "venue-c", position: 1 }, { ...stop, venueId: "venue-b", position: 2 }], ["venue-b at 1", "venue-b at 2", "venue-c at 1"], []],
    ["took it away, and the person reads that", [stop, { ...stop, venueId: "venue-c", position: 1 }], ["venue-b at 1", "venue-c at 1"], ["venue-b conflict"]],
  ])("never gives the place of a waiting check-in to another pub, when the host %s", async (_case, route, saved, left) => {
    const revisions: Record<string, number> = { "venue-b": 1, "venue-c": 2 };
    const arrive = (venueId: string) => enqueueNightCrawlAction({
      expectedRouteRevision: revisions[venueId]!, planId: "plan-1", type: "arrived", stop: { ...stop, venueId, position: 1 },
      idempotencyKey: venueId, fingerprint: venueId, previousCursor: 0, optimisticCursor: 1,
    });
    await arrive("venue-b");
    await arrive("venue-c");
    const sent: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (!url.endsWith("/actions")) return Response.json({ plan: { id: "plan-1", routeRevision: 2 }, stops: route });
      const tap = JSON.parse(String(init?.body));
      sent.push(`${tap.venueId} at ${tap.stopPosition}`);
      return tap.expectedRouteRevision === 2 ? Response.json({ stops: route }) : Response.json({ code: "PLAN_ROUTE_CHANGED" }, { status: 409 });
    }));
    await flushPlanMutationOutbox();
    expect(sent).toEqual(saved);
    expect(listPlanMutationOutbox("plan-1").map((row) => `${row.body.venueId} ${row.status}`)).toEqual(left);
  });

  it("sends a skip only after the check-in at the same pub has its answer", async () => {
    const sent: string[] = [];
    let status = 503;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)).type);
      return Response.json({ stops: [stop] }, { status });
    }));
    for (const type of ["arrived", "skipped"] as const) await enqueueNightCrawlAction({
      expectedRouteRevision: 1, planId: "plan-1", type, stop,
      idempotencyKey: type, fingerprint: type, previousCursor: 0, optimisticCursor: 1,
    });
    await flushPlanMutationOutbox();
    expect(sent).toEqual(["arrived"]);
    status = 200;
    await flushPlanMutationOutbox();
    expect(sent).toEqual(["arrived", "arrived", "skipped"]);
  });

  it("keeps pending entries on network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("offline");
      }),
    );
    await enqueueNightCrawlAction({
      expectedRouteRevision: 1,
      planId: "plan-1",
      type: "skipped",
      stop,
      idempotencyKey: "key-2",
      fingerprint: "fp-2",
      previousCursor: 0,
      optimisticCursor: 1,
    });
    const results = await flushPlanMutationOutbox({ planId: "plan-1" });
    expect(results[0]?.outcome).toBe("offline");
    expect(hasPendingPlanMutation("plan-1")).toBe(true);
  });

  it.each([408, 425, 429].flatMap((status) =>
    (["arrived", "skipped"] as const).flatMap((type) =>
      [null, "", "invalid", "0", "Fri, 20 Nov 2026 08:59:59 GMT"].map((retryAfter) => ({ status, type, retryAfter })),
    ),
  ))("automatically retries $type after $status with Retry-After $retryAfter", async ({ status, type, retryAfter }) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-20T09:00:00Z"));
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("{}", { status, headers: retryAfter === null ? {} : { "Retry-After": retryAfter } }))
      .mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", send);
    const unsubscribe = subscribePlanMutationOutbox(() => { void flushPlanMutationOutbox(); });
    try {
      await enqueueNightCrawlAction({ planId: "plan-1", type, stop, expectedRouteRevision: 1, idempotencyKey: "key-1", fingerprint: "fp-1", previousCursor: 0, optimisticCursor: 1 });
      await flushPlanMutationOutbox();
      expect(listPlanMutationOutbox("plan-1")).toMatchObject([{ status: "pending", body: { type } }]);
      await vi.advanceTimersByTimeAsync(0);
      expect(send).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(send).toHaveBeenCalledTimes(2);
      expect(listPlanMutationOutbox()).toEqual([]);
      const [first, retry] = send.mock.calls.map((call) => JSON.parse(String(call[1]?.body)));
      expect(retry).toEqual({ ...first, tapAgeMs: 10_000 });
      expect(first.tapAgeMs).toBe(0);
      expect(new Headers(send.mock.calls[1]?.[1]?.headers).get("idempotency-key")).toBe("key-1");
    } finally {
      unsubscribe();
      vi.useRealTimers();
    }
  });

  it("keeps the one check-in the night ends with, whatever is tapped while it ends", async () => {
    const planId = "22222222-2222-4222-8222-222222222222";
    const bar = { ...stop, position: 2 };
    const tap = (at: typeof stop, revision: number) => enqueueNightCrawlAction({
      planId, type: "arrived", stop: at, expectedRouteRevision: revision, previousCursor: 0, optimisticCursor: 1, undoable: true,
      idempotencyKey: `${at.venueId}-${revision}`, fingerprint: `${at.venueId}-${revision}`,
    });
    const kept = await tap(bar, 1);
    const ended = keepArrivals(planId);
    // The host moved the pub, so this tap does not look like the first one.
    expect((await tap({ ...bar, position: 1 }, 2)).id).toBe(kept.id);
    const next = await tap({ venueId: "venue-2", venueName: "The Crown", position: 2 }, 2);
    expect(undoHeldArrival(planId, kept.id)).toBeNull();
    expect(undoHeldArrival(planId, next.id)).toBeNull();
    expect(listPlanMutationOutbox(planId).map((row) => row.id)).toEqual([kept.id, next.id]);
    ended();
    const later = await tap({ venueId: "venue-3", venueName: "The Ship", position: 3 }, 2);
    expect(undoHeldArrival(planId, later.id)?.id).toBe(later.id);
  });

  it("the pub this person is at follows their taps, not the order of the answers", async () => {
    const planId = "22222222-2222-4222-8222-222222222222";
    markActivePlan(planId, new Date().toISOString());
    // Saved by an app that kept no time.
    writeActivePlan({ ...readActivePlan()!, checkedInAt: "venue-0" });
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    const tap = (venueId: string, position: number) => enqueueNightCrawlAction({
      planId, type: "arrived", stop: { venueId, venueName: venueId, position }, expectedRouteRevision: 1,
      idempotencyKey: venueId, fingerprint: venueId, previousCursor: 0, optimisticCursor: position,
    });
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("offline"));
    await tap("venue-b", 1);
    await flushPlanMutationOutbox();
    now.mockReturnValue(2_000);
    await tap("venue-c", 2);
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("offline"));
    await flushPlanMutationOutbox();
    expect(readActivePlan()?.checkedInAt).toBe("venue-c");
    now.mockReturnValue(60_000);
    await flushPlanMutationOutbox();
    now.mockRestore();
    expect(listPlanMutationOutbox()).toEqual([]);
    expect(readActivePlan()?.checkedInAt).toBe("venue-c");
  });

  it("marks 409 as conflict without deleting the row", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "conflict" }), { status: 409 })),
    );
    await enqueueNightCrawlAction({
      expectedRouteRevision: 1,
      planId: "plan-1",
      type: "arrived",
      stop,
      idempotencyKey: "key-3",
      fingerprint: "fp-3",
      previousCursor: 0,
      optimisticCursor: 1,
    });
    const results = await flushPlanMutationOutbox({ planId: "plan-1" });
    expect(results[0]?.outcome).toBe("conflict");
    expect(listPlanMutationOutbox("plan-1")[0]?.status).toBe("conflict");
    expect(results[0]?.routeChanged).toBeUndefined();
  });

  it("carries a route-change conflict through to the night surface", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => init?.method === "POST"
        ? Response.json({ error: "The route changed. Review the stops and try again.", code: "PLAN_ROUTE_CHANGED", retryable: false }, { status: 409 })
        : Response.json({ plan: { id: "plan-1", routeRevision: 2 }, stops: [{ ...stop, venueId: "another-pub" }] })),
    );
    await enqueueNightCrawlAction({
      expectedRouteRevision: 1,
      planId: "plan-1",
      type: "arrived",
      stop,
      idempotencyKey: "key-route",
      fingerprint: "fp-route",
      previousCursor: 0,
      optimisticCursor: 1,
    });
    const results = await flushPlanMutationOutbox({ planId: "plan-1" });
    expect(results[0]).toMatchObject({ outcome: "conflict", routeChanged: true });
  });

  it("sends a waiting check-in again when the route changed but its pub is still in the plan", async () => {
    const sent: Array<{ venueId: string; stopPosition: number; expectedRouteRevision: number; key: string | null }> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const stops = [{ ...stop, venueId: "new-first", position: 0 }, { ...stop, venueId: "pub-b", position: 1 }];
      const plan = { plan: { id: "plan-1", routeRevision: 2 }, stops };
      if (init?.method !== "POST") return Response.json(plan);
      const body = JSON.parse(String(init.body));
      sent.push({ venueId: body.venueId, stopPosition: body.stopPosition, expectedRouteRevision: body.expectedRouteRevision, key: new Headers(init.headers).get("idempotency-key") });
      return body.expectedRouteRevision === 2 ? Response.json(plan, { status: 201 }) : Response.json({ code: "PLAN_ROUTE_CHANGED" }, { status: 409 });
    }));
    await enqueueNightCrawlAction({
      expectedRouteRevision: 1, planId: "plan-1", type: "arrived", stop: { ...stop, venueId: "pub-b", position: 0 },
      idempotencyKey: "key-b", fingerprint: "key-b", previousCursor: 0, optimisticCursor: 1,
    });
    expect(await flushPlanMutationOutbox({ planId: "plan-1" })).toMatchObject([{ outcome: "confirmed" }]);
    expect(sent).toEqual([
      { venueId: "pub-b", stopPosition: 0, expectedRouteRevision: 1, key: "key-b" },
      { venueId: "pub-b", stopPosition: 1, expectedRouteRevision: 2, key: "key-b" },
    ]);
    expect(listPlanMutationOutbox("plan-1")).toEqual([]);
  });

  it("one tap sends one POST when notify re-enters flush during markEntry", async () => {
    const unsub = subscribePlanMutationOutbox(() => {
      void flushPlanMutationOutbox();
    });
    try {
      await enqueueNightCrawlAction({
      expectedRouteRevision: 1,
        planId: "plan-1",
        type: "arrived",
        stop,
        idempotencyKey: "key-1",
        fingerprint: "fp-1",
        previousCursor: 0,
        optimisticCursor: 1,
      });
      await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
      await vi.waitFor(() => expect(listPlanMutationOutbox("plan-1")).toHaveLength(0));
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      unsub();
    }
  });

  it("drains a tap queued while an earlier flush is in flight", async () => {
    const unsub = subscribePlanMutationOutbox(() => {
      void flushPlanMutationOutbox();
    });
    const stopB = { venueId: "venue-2", venueName: "The Fox", position: 1 };
    const resolvers: Array<(response: Response) => void> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolvers.push(resolve);
          }),
      ),
    );
    const ok = () =>
      new Response(JSON.stringify({ stops: [stop, stopB], plan: {}, crew: [], actions: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    try {
      await enqueueNightCrawlAction({
      expectedRouteRevision: 1,
        planId: "plan-1",
        type: "arrived",
        stop,
        idempotencyKey: "key-0",
        fingerprint: "fp-0",
        previousCursor: 0,
        optimisticCursor: 1,
      });
      await vi.waitFor(() => expect(resolvers.length).toBe(1));
      await enqueueNightCrawlAction({
      expectedRouteRevision: 1,
        planId: "plan-1",
        type: "arrived",
        stop: stopB,
        idempotencyKey: "key-1",
        fingerprint: "fp-1",
        previousCursor: 1,
        optimisticCursor: 2,
      });
      resolvers[0]?.(ok());
      await vi.waitFor(() => expect(resolvers.length).toBe(2));
      resolvers[1]?.(ok());
      await vi.waitFor(() => expect(listPlanMutationOutbox("plan-1")).toHaveLength(0));
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      unsub();
    }
  });

  it("drains every plan while concurrent flushes share one run", async () => {
    const stopB = { venueId: "venue-2", venueName: "The Fox", position: 0 };
    const resolvers: Array<(value: Response) => void> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolvers.push(resolve);
          }),
      ),
    );
    await enqueueNightCrawlAction({
      expectedRouteRevision: 1,
      planId: "plan-a",
      type: "arrived",
      stop,
      idempotencyKey: "key-a",
      fingerprint: "fp-a",
      previousCursor: 0,
      optimisticCursor: 1,
    });
    await enqueueNightCrawlAction({
      expectedRouteRevision: 1,
      planId: "plan-b",
      type: "arrived",
      stop: stopB,
      idempotencyKey: "key-b",
      fingerprint: "fp-b",
      previousCursor: 0,
      optimisticCursor: 1,
    });

    const flushA = flushPlanMutationOutbox({ planId: "plan-a" });
    const flushB = flushPlanMutationOutbox({ planId: "plan-b" });
    await vi.waitFor(() => expect(resolvers.length).toBe(1));
    // Shared drain walks entries sequentially — unblock plan-a, then plan-b.
    resolvers[0]?.(
      new Response(JSON.stringify({ stops: [stop], plan: {}, crew: [], actions: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    await vi.waitFor(() => expect(resolvers.length).toBe(2));
    resolvers[1]?.(
      new Response(JSON.stringify({ stops: [stopB], plan: {}, crew: [], actions: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const [aResults, bResults] = await Promise.all([flushA, flushB]);
    expect(aResults).toHaveLength(1);
    expect(aResults[0]?.planId).toBe("plan-a");
    expect(bResults).toHaveLength(1);
    expect(bResults[0]?.planId).toBe("plan-b");
    expect(listPlanMutationOutbox()).toHaveLength(0);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  describe("a tap belongs to the person who made it", () => {
    const signIn = (user: string) => {
      setProviderIdentity("supabase", user);
      setProviderAuthState("supabase", "authenticated");
      window.localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, user);
    };
    const tap = () => enqueueNightCrawlAction({
      planId: "plan-1", type: "arrived", stop, expectedRouteRevision: 1, idempotencyKey: "key-1", fingerprint: "fp-1", previousCursor: 0, optimisticCursor: 1,
    });
    beforeEach(() => signIn("user-a"));
    afterEach(() => { setProviderIdentity("supabase", null); setProviderAuthState("supabase", "unresolved"); });

    it("is not sent, listed or answered while another account is here, and goes out once for its own", async () => {
      await tap();
      signIn("user-b");
      expect(listPlanMutationOutbox()).toEqual([]);
      expect(await flushPlanMutationOutbox()).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
      signIn("user-a");
      await Promise.all([flushPlanMutationOutbox(), flushPlanMutationOutbox()]);
      await flushPlanMutationOutbox();
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["the login page of a pub's Wi-Fi", 200, "<html>Sign in to the Wi-Fi</html>"],
      ["a network page that refuses", 403, "<html>Blocked</html>"],
      ["a session that is not back yet", 401, "{}"],
    ])("holds the check-in after %s, and sends it again", async (_what, status, body) => {
      vi.useFakeTimers();
      vi.mocked(fetch).mockResolvedValueOnce(new Response(body, { status }));
      const unsubscribe = subscribePlanMutationOutbox(() => { void flushPlanMutationOutbox(); });
      try {
        await tap();
        expect((await flushPlanMutationOutbox())[0]?.outcome).toBe("offline");
        expect(hasPendingPlanMutation("plan-1")).toBe(true);
        await vi.advanceTimersByTimeAsync(10_000);
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(listPlanMutationOutbox()).toEqual([]);
      } finally {
        unsubscribe();
        vi.useRealTimers();
      }
    });

    it("does not come back when its person signs out while it is on its way", async () => {
      let answer: (response: Response) => void = () => undefined;
      vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })));
      await tap();
      const flushing = flushPlanMutationOutbox();
      await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
      releaseDeviceAccountOwner(window.localStorage);
      setProviderIdentity("supabase", null);
      setProviderAuthState("supabase", "signed-out");
      answer(new Response("{}", { status: 503 }));
      expect(await flushing).toEqual([]);
      expect(window.localStorage.getItem(PLAN_MUTATION_OUTBOX_KEY)).toBeNull();
    });

    it.each([
      { first: "user-a", later: "user-a", sent: 1 },
      { first: "user-b", later: "user-b", sent: 0 },
      { first: "user-a", later: "user-b", sent: 0 },
      { first: null, later: "user-a", sent: 0 },
    ])("made before the page knows who is here waits for its own person: first $first, then $later", async ({ first, later, sent }) => {
      vi.resetModules();
      const provider = await import("@/lib/authProviderRevision");
      const outbox = await import("@/lib/planMutationOutbox");
      const { planCopyOwner } = await import("@/lib/planCopyOwner");
      const answer = (user: string | null) => {
        provider.setProviderIdentity("supabase", user);
        provider.setProviderAuthState("supabase", user ? "authenticated" : "signed-out");
        if (user) window.localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, user);
      };
      // The device holds a session of user-a, and the stamp that names its owner is missing.
      window.localStorage.removeItem(DEVICE_ACCOUNT_OWNER_KEY);
      window.localStorage.setItem("pubmax:resume-persisted:v2", JSON.stringify({ userId: "user-a" }));
      expect(planCopyOwner()).toBeUndefined();
      await outbox.enqueueNightCrawlAction({
        planId: "plan-1", type: "arrived", stop, expectedRouteRevision: 1, idempotencyKey: "key-1", fingerprint: "fp-1", previousCursor: 0, optimisticCursor: 1,
      });
      await outbox.flushPlanMutationOutbox();
      expect(fetch).not.toHaveBeenCalled();
      expect(outbox.listPlanMutationOutbox()).toHaveLength(1);
      expect(window.localStorage.getItem(PLAN_MUTATION_OUTBOX_KEY)).toBeNull();
      const online = vi.mocked(fetch);
      vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
      answer(first);
      await outbox.flushPlanMutationOutbox();
      const stored = JSON.parse(window.localStorage.getItem(PLAN_MUTATION_OUTBOX_KEY) ?? "[]") as { owner: string }[];
      expect(stored.map((row) => row.owner)).toEqual(first === "user-a" ? ["user-a"] : []);
      vi.stubGlobal("fetch", online);
      answer(later);
      await outbox.flushPlanMutationOutbox();
      await outbox.flushPlanMutationOutbox();
      expect(fetch).toHaveBeenCalledTimes(sent);
      outbox.__resetPlanMutationOutboxForTests();
    });

    it("made in a tab that another account has replaced on the device is never sent or stored", async () => {
      window.localStorage.setItem(DEVICE_ACCOUNT_OWNER_KEY, "user-b");
      window.localStorage.setItem("pubmax:resume-persisted:v2", JSON.stringify({ userId: "user-b" }));
      await tap();
      await flushPlanMutationOutbox();
      // This tab loses its own session first, and then learns who is here.
      setProviderAuthState("supabase", "unavailable");
      await flushPlanMutationOutbox();
      signIn("user-b");
      await flushPlanMutationOutbox();
      expect(fetch).not.toHaveBeenCalled();
      expect(window.localStorage.getItem(PLAN_MUTATION_OUTBOX_KEY)).toBeNull();
    });

    it("still goes out from a browser that stores nothing, and never for the next account", async () => {
      for (const next of ["user-a", "user-b"]) {
        __resetPlanMutationOutboxForTests();
        signIn("user-a");
        const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } };
        vi.stubGlobal("window", Object.assign(Object.create(window), { localStorage: blocked }));
        await tap();
        setProviderIdentity("supabase", next);
        expect((await flushPlanMutationOutbox()).map((row) => row.outcome)).toEqual(next === "user-a" ? ["confirmed"] : []);
        vi.unstubAllGlobals();
      }
    });
  });

  describe("active-plan cursor rollback after a replay", () => {
    const PLAN = "11111111-1111-4111-8111-111111111111";
    const stops = [
      { venueId: "venue-1", venueName: "The Bull", position: 0 },
      { venueId: "venue-2", venueName: "The Fox", position: 1 },
    ];

    // Two held taps, arrived at stop 0 then stop 1, each advancing the cursor
    // by one, exactly as NightCrawlMode writes them while offline.
    // With `clampFinal`, the last tap is on the final stop, where the advance
    // clamps and the cursor stays put.
    async function holdBothStops({ clampFinal = false } = {}): Promise<void> {
      markActivePlan(PLAN, new Date().toISOString());
      for (const heldStop of stops) {
        const optimisticCursor = clampFinal
          ? Math.min(heldStop.position + 1, stops.length - 1)
          : heldStop.position + 1;
        await enqueueNightCrawlAction({
      expectedRouteRevision: 1,
          planId: PLAN,
          type: "arrived",
          stop: heldStop,
          idempotencyKey: `key-${heldStop.position}`,
          fingerprint: `fp-${heldStop.position}`,
          previousCursor: heldStop.position,
          optimisticCursor,
        });
        setActivePlanStopIndex(optimisticCursor);
      }
    }

    function answerByStop(statusFor: (position: number) => number): void {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_path: string, init?: RequestInit) => {
          const { stopPosition } = JSON.parse(String(init?.body)) as { stopPosition: number };
          const status = statusFor(stopPosition);
          return new Response(
            JSON.stringify(status < 300 ? { stops, plan: {}, crew: [], actions: [] } : { error: "no" }),
            { status, headers: { "content-type": "application/json" } },
          );
        }),
      );
    }

    it("keeps the cursor past a later stop that went through when an earlier one is refused", async () => {
      await holdBothStops();
      answerByStop((position) => (position === 0 ? 422 : 200));

      const results = await flushPlanMutationOutbox({ planId: PLAN });
      expect(results.map((row) => row.outcome)).toEqual(["rejected", "confirmed"]);

      applyActivePlanFlushRollbacks(results);
      expect(readActivePlan()?.stopIndex).toBe(2);
      // The site-wide host and the plan page both receive the same batch.
      applyActivePlanFlushRollbacks(results);
      expect(readActivePlan()?.stopIndex).toBe(2);
    });

    it("never moves another plan's cursor", async () => {
      await holdBothStops();
      answerByStop(() => 422);
      const results = await flushPlanMutationOutbox({ planId: PLAN });
      markActivePlan("22222222-2222-4222-8222-222222222222", new Date().toISOString());
      setActivePlanStopIndex(2);

      applyActivePlanFlushRollbacks(results);
      expect(readActivePlan()?.stopIndex).toBe(2);
    });
  });
});
