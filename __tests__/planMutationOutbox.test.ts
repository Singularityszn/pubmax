import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { markActivePlan, readActivePlan, setActivePlanStopIndex } from "@/lib/activePlan";
import { setProviderAuthState, setProviderIdentity } from "@/lib/authProviderRevision";
import { DEVICE_ACCOUNT_OWNER_KEY, releaseDeviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { PLAN_HTTP_ONLY_SESSION } from "@/lib/planSessionCapability";
import {
  __resetPlanMutationOutboxForTests,
  applyActivePlanFlushRollbacks,
  enqueueNightCrawlAction,
  flushPlanMutationOutbox,
  hasPendingPlanMutation,
  listPlanMutationOutbox,
  subscribePlanMutationOutbox,
} from "@/lib/planMutationOutbox";
import { PLAN_MUTATION_OUTBOX_KEY } from "@/lib/planHeldCheckIns";
import { defined } from "@/__tests__/helpers/defined";

const stop = { venueId: "venue-1", venueName: "The Bull", position: 0 };

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => {
      values.delete(key);
    },
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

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

  it("enqueues with PLAN_HTTP_ONLY_SESSION and dedupes by scope", async () => {
    const first = await enqueueNightCrawlAction({
      expectedRouteRevision: 1,
      planId: "plan-1",
      type: "arrived",
      stop,
      idempotencyKey: "key-1",
      fingerprint: "fp-1",
      previousCursor: 0,
      optimisticCursor: 1,
    });
    const second = await enqueueNightCrawlAction({
      expectedRouteRevision: 1,
      planId: "plan-1",
      type: "arrived",
      stop,
      idempotencyKey: "key-1",
      fingerprint: "fp-1",
      previousCursor: 0,
      optimisticCursor: 1,
    });
    expect(second.id).toBe(first.id);
    expect(listPlanMutationOutbox("plan-1")).toHaveLength(1);
    expect(first.body.memberToken).toBe(PLAN_HTTP_ONLY_SESSION);
    expect(first.body).toMatchObject({ expectedRouteRevision: 1, venueId: stop.venueId });
    expect(first.previousCursor).toBe(0);
    expect(hasPendingPlanMutation("plan-1")).toBe(true);
    const raw = window.localStorage.getItem(PLAN_MUTATION_OUTBOX_KEY);
    expect(raw).toContain("plan-1");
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
        headers: expect.objectContaining({ "idempotency-key": "key-1" }),
      }),
    );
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

  it.each([408, 425, 429].flatMap((status) => ["seconds", "date"].map((format) => ({ status, format }))))("automatically retries $status after Retry-After in $format form", async ({ status, format }) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-20T09:00:00Z"));
    const retryAfter = format === "seconds" ? "10" : "Fri, 20 Nov 2026 09:00:10 GMT";
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("{}", { status, headers: { "Retry-After": retryAfter } }))
      .mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", send);
    const unsubscribe = subscribePlanMutationOutbox(() => { void flushPlanMutationOutbox(); });
    try {
      await enqueueNightCrawlAction({ planId: "plan-1", type: "arrived", stop, expectedRouteRevision: 1, idempotencyKey: "key-1", fingerprint: "fp-1", previousCursor: 0, optimisticCursor: 1 });
      await flushPlanMutationOutbox();
      expect(hasPendingPlanMutation("plan-1")).toBe(true);
      await vi.advanceTimersByTimeAsync(9_999);
      expect(send).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(send).toHaveBeenCalledTimes(2);
      expect(listPlanMutationOutbox()).toEqual([]);
      expect(new Headers(send.mock.calls[0]?.[1]?.headers).get("idempotency-key"))
        .toBe(new Headers(send.mock.calls[1]?.[1]?.headers).get("idempotency-key"));
    } finally {
      unsubscribe();
      vi.useRealTimers();
    }
  });

  it("cancels the retry when the last consumer unsubscribes", async () => {
    vi.useFakeTimers();
    vi.mocked(fetch).mockResolvedValue(new Response("{}", { status: 429, headers: { "Retry-After": "10" } }));
    const unsubscribe = subscribePlanMutationOutbox(() => { void flushPlanMutationOutbox(); });
    try {
      await enqueueNightCrawlAction({ planId: "plan-1", type: "arrived", stop, expectedRouteRevision: 1, idempotencyKey: "key-1", fingerprint: "fp-1", previousCursor: 0, optimisticCursor: 1 });
      await flushPlanMutationOutbox();
      unsubscribe();
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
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
      expect(send.mock.calls[1]?.[1]?.body).toBe(send.mock.calls[0]?.[1]?.body);
      expect(new Headers(send.mock.calls[1]?.[1]?.headers).get("idempotency-key")).toBe("key-1");
    } finally {
      unsubscribe();
      vi.useRealTimers();
    }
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
      vi.fn(async () => new Response(JSON.stringify({
        error: "The route changed. Review the stops and try again.", code: "PLAN_ROUTE_CHANGED", retryable: false,
      }), { status: 409 })),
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

  it("does not microtask re-flush when offline leaves the same row pending", async () => {
    const unsub = subscribePlanMutationOutbox(() => {
      void flushPlanMutationOutbox();
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("offline");
      }),
    );
    try {
      await enqueueNightCrawlAction({
      expectedRouteRevision: 1,
        planId: "plan-1",
        type: "arrived",
        stop,
        idempotencyKey: "key-offline",
        fingerprint: "fp-offline",
        previousCursor: 0,
        optimisticCursor: 1,
      });
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
      vi.useFakeTimers();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(hasPendingPlanMutation("plan-1")).toBe(true);
    } finally {
      vi.useRealTimers();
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

    it("keeps the cursor on a confirmed final stop when an earlier one is refused", async () => {
      await holdBothStops({ clampFinal: true });
      answerByStop((position) => (position === 0 ? 422 : 200));

      const results = await flushPlanMutationOutbox({ planId: PLAN });
      expect(results.map((row) => row.outcome)).toEqual(["rejected", "confirmed"]);

      applyActivePlanFlushRollbacks(results);
      expect(readActivePlan()?.stopIndex).toBe(1);
    });

    it("keeps the cursor on a still-held final stop when an earlier one is refused", async () => {
      await holdBothStops({ clampFinal: true });
      answerByStop((position) => (position === 0 ? 403 : 503));

      const results = await flushPlanMutationOutbox({ planId: PLAN });
      expect(results.map((row) => row.outcome)).toEqual(["forbidden", "offline"]);

      applyActivePlanFlushRollbacks(results);
      expect(readActivePlan()?.stopIndex).toBe(1);
    });

    it("keeps the cursor on a final stop queued after the replay took its snapshot", async () => {
      markActivePlan(PLAN, new Date().toISOString());
      const [firstStop, finalStop] = stops;
      await enqueueNightCrawlAction({
      expectedRouteRevision: 1,
        planId: PLAN,
        type: "arrived",
        stop: defined(firstStop),
        idempotencyKey: "key-0",
        fingerprint: "fp-0",
        previousCursor: 0,
        optimisticCursor: 1,
      });
      setActivePlanStopIndex(1);

      let answer: (response: Response) => void = () => undefined;
      vi.stubGlobal(
        "fetch",
        vi.fn(() => new Promise<Response>((resolve) => {
          answer = resolve;
        })),
      );
      const flushing = flushPlanMutationOutbox({ planId: PLAN });
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

      await enqueueNightCrawlAction({
      expectedRouteRevision: 1,
        planId: PLAN,
        type: "arrived",
        stop: defined(finalStop),
        idempotencyKey: "key-1",
        fingerprint: "fp-1",
        previousCursor: 1,
        optimisticCursor: 1,
      });
      answer(new Response(JSON.stringify({ error: "no" }), { status: 422 }));

      const results = await flushing;
      expect(results.map((row) => row.outcome)).toEqual(["rejected"]);

      applyActivePlanFlushRollbacks(results);
      expect(readActivePlan()?.stopIndex).toBe(1);
    });

    it("unwinds two refusals in a row back to the first stop's starting point", async () => {
      await holdBothStops();
      answerByStop(() => 403);

      const results = await flushPlanMutationOutbox({ planId: PLAN });
      expect(results.map((row) => row.outcome)).toEqual(["forbidden", "forbidden"]);

      applyActivePlanFlushRollbacks(results);
      expect(readActivePlan()?.stopIndex).toBe(0);
      applyActivePlanFlushRollbacks(results);
      expect(readActivePlan()?.stopIndex).toBe(0);
    });

    it("rolls back the later stop alone when only it is refused", async () => {
      await holdBothStops();
      answerByStop((position) => (position === 1 ? 409 : 200));

      const results = await flushPlanMutationOutbox({ planId: PLAN });
      expect(results.map((row) => row.outcome)).toEqual(["confirmed", "conflict"]);

      applyActivePlanFlushRollbacks(results);
      expect(readActivePlan()?.stopIndex).toBe(1);
    });

    it("leaves a cursor the drinker has since moved by hand", async () => {
      await holdBothStops();
      answerByStop(() => 422);
      setActivePlanStopIndex(5);

      applyActivePlanFlushRollbacks(await flushPlanMutationOutbox({ planId: PLAN }));
      expect(readActivePlan()?.stopIndex).toBe(5);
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
