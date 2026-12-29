import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const signedInActionFetch = vi.hoisted(() => vi.fn());

vi.mock("@/lib/authedFetch", async original => ({ ...await original<typeof import("@/lib/authedFetch")>(), signedInActionFetch }));
vi.mock("@/lib/authClient", () => ({ getAccessToken: vi.fn(async () => null) }));

import { clearPlanCapability, fetchPlanSeat, parsePlanCapabilitySnapshot, planHasNoSeat, PLAN_SEAT_UNCHANGED, PlanSessionUnavailableError, readPlanCapabilitySnapshot, restorePlanCapability, writePlanCapability } from "@/lib/planSessionCapability";
import { getAccessToken } from "@/lib/authClient";
import { setProviderAuthState, setProviderIdentity } from "@/lib/authProviderRevision";
import { readPlanMemberResult } from "@/components/plan/usePlanMemberRead";
import { ensurePlanInviteToken, readPlanInviteTokenSnapshot } from "@/lib/planInviteTokenClient";

function legacyWindow(planId: string, token = "legacy-secret") {
  const values = new Map<string, string>([[`pubmax-plan-member:${planId}`, token]]);
  const sessionStorage = {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => values.set(key, value)),
    removeItem: vi.fn((key: string) => values.delete(key)),
  };
  (globalThis as { window?: unknown }).window = { dispatchEvent: vi.fn(), sessionStorage, location: { pathname: `/plan/${planId}` } };
  vi.stubGlobal("sessionStorage", sessionStorage);
  return { values, sessionStorage };
}

/** The detail of each capability event sent so far. Null is a seat that was written or cleared. */
function sentSeatEvents(): unknown[] {
  const { dispatchEvent } = (globalThis as unknown as { window: { dispatchEvent: (event: Event) => boolean } }).window;
  return vi.mocked(dispatchEvent).mock.calls.map(([event]) => (event as CustomEvent<unknown>).detail ?? null);
}

function cancellableResponse(status: number, onCancel: () => void): Response {
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("{}"));
    },
    cancel: onCancel,
  }), { status });
}

beforeEach(() => {
  setProviderAuthState("supabase", "unresolved");
  vi.mocked(getAccessToken).mockResolvedValue("viewer-jwt");
});

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
  signedInActionFetch.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("plan session capabilities", () => {
  it("keeps bearer authority in memory and preserves the server-issued role", () => {
    const sessionStorage = { setItem: vi.fn(), getItem: vi.fn() };
    (globalThis as { window?: unknown }).window = { dispatchEvent: vi.fn(), sessionStorage };
    const id = "6ab5ca40-836b-4970-9477-d1779fdd31ab";
    writePlanCapability(id, { token: "bearer-secret", collaborationAuthorized: true, role: "host" });
    expect(parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(id))).toEqual({
      token: "bearer-secret",
      collaborationAuthorized: true,
      role: "host",
    });
    expect(sessionStorage.setItem).not.toHaveBeenCalled();
    expect(sessionStorage.getItem).not.toHaveBeenCalled();
  });

  it("clears only the named Plan capability", () => {
    const sessionStorage = { setItem: vi.fn(), getItem: vi.fn() };
    (globalThis as { window?: unknown }).window = { dispatchEvent: vi.fn(), sessionStorage };
    writePlanCapability("plan-a", { token: "guest-a", collaborationAuthorized: false, role: "guest" });
    writePlanCapability("plan-b", { token: "host-b", collaborationAuthorized: true, role: "host" });

    clearPlanCapability("plan-a");

    expect(readPlanCapabilitySnapshot("plan-a")).toBe("|0|");
    expect(parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot("plan-b"))).toMatchObject({
      token: "host-b",
      role: "host",
    });
  });

  it("drops every Plan's volatile authority when the signed-in account changes, but not on its first answer", async () => {
    const become = (account: string | null) => {
      setProviderAuthState("supabase", account ? "authenticated" : "signed-out");
      setProviderIdentity("supabase", account);
    };
    (globalThis as { window?: unknown }).window = { dispatchEvent: vi.fn(), sessionStorage: { setItem: vi.fn(), getItem: vi.fn() } };
    writePlanCapability("plan-before-answer", { token: "host-before", collaborationAuthorized: true, role: "host" });
    become("account-a");
    expect(readPlanCapabilitySnapshot("plan-before-answer")).toBe("host-before|1|host");

    for (const next of ["account-b", null, "account-a"]) {
      writePlanCapability("plan-host", { token: "host-a", collaborationAuthorized: true, role: "host" });
      writePlanCapability("plan-guest", { token: "guest-a", collaborationAuthorized: false, role: "guest" });
      become(next);
      expect(readPlanCapabilitySnapshot("plan-host")).toBe("|0|");
      expect(readPlanCapabilitySnapshot("plan-guest")).toBe("|0|");
    }
  });

  it("cancels a pending restoration and makes the next call read the HttpOnly session again", async () => {
    const id = "66666666-7777-4888-8999-000000000000";
    (globalThis as { window?: unknown }).window = {
      dispatchEvent: vi.fn(),
      sessionStorage: { getItem: vi.fn(() => null), removeItem: vi.fn() },
    };
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ active: false }), { status: 401 }));

    const pending = restorePlanCapability(id);
    clearPlanCapability(id);

    await expect(pending).rejects.toBeInstanceOf(PlanSessionUnavailableError);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(restorePlanCapability(id)).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("discards a response that arrives after restoration is cancelled", async () => {
    const id = "67666666-7777-4888-8999-000000000000";
    legacyWindow(id, "");
    let resolveFetch: ((response: Response) => void) | undefined;
    let cancelled = false;
    vi.spyOn(globalThis, "fetch").mockImplementationOnce(() => new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    }));

    const pending = restorePlanCapability(id);
    await vi.waitFor(() => expect(resolveFetch).toBeTypeOf("function"));
    const response = cancellableResponse(200, () => { cancelled = true; });
    clearPlanCapability(id);
    resolveFetch?.(response);

    await expect(pending).rejects.toBeInstanceOf(PlanSessionUnavailableError);
    await vi.waitFor(() => expect(cancelled).toBe(true));
  });

  it("does not restore stale authority when clear lands during response parsing", async () => {
    const id = "77777777-8888-4999-8aaa-111111111111";
    (globalThis as { window?: unknown }).window = {
      dispatchEvent: vi.fn(),
      sessionStorage: { getItem: vi.fn(() => null), removeItem: vi.fn() },
    };
    let finishJson: ((value: { active: boolean; role: string; collaborationAuthorized: boolean }) => void) | undefined;
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      status: 200,
      json: () => new Promise((resolve) => { finishJson = resolve; }),
    } as Response);

    const pending = restorePlanCapability(id);
    await vi.waitFor(() => expect(finishJson).toBeTypeOf("function"));
    clearPlanCapability(id);
    finishJson?.({ active: true, role: "guest", collaborationAuthorized: false });

    await expect(pending).rejects.toBeInstanceOf(PlanSessionUnavailableError);
    expect(readPlanCapabilitySnapshot(id)).toBe("|0|");
  });

  it("exchanges then purges legacy sessionStorage bearer keys", async () => {
    const id = "11111111-2222-4333-8444-555555555555";
    const { values } = legacyWindow(id);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ active: true, role: "host", collaborationAuthorized: true })));
    await restorePlanCapability(id);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect([url, init?.method]).toEqual([`/api/plans/${id}/session`, "POST"]);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer legacy-secret");
    expect([...values.keys()]).toEqual([]);
  });

  it("keeps a purged legacy token in volatile memory across a retryable 503", async () => {
    const id = "22222222-3333-4444-8555-666666666666";
    const { values } = legacyWindow(id);
    let cancelled = false;
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(cancellableResponse(503, () => { cancelled = true; }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ active: true, role: "host", collaborationAuthorized: true })));
    await expect(restorePlanCapability(id)).rejects.toBeInstanceOf(PlanSessionUnavailableError);
    await vi.waitFor(() => expect(cancelled).toBe(true));
    expect([...values.keys()]).toEqual([]);
    await expect(restorePlanCapability(id)).resolves.toMatchObject({ role: "host" });
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/plans/${id}/session`, expect.objectContaining({ method: "POST" }));
  });

  it("keeps volatile legacy recovery across a network failure", async () => {
    const id = "33333333-4444-4555-8666-777777777777";
    legacyWindow(id);
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ active: true, role: "guest", collaborationAuthorized: true })));
    await expect(restorePlanCapability(id)).rejects.toBeInstanceOf(PlanSessionUnavailableError);
    await expect(restorePlanCapability(id)).resolves.toMatchObject({ role: "guest" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to a valid HttpOnly cookie when a legacy token is stale", async () => {
    const id = "44444444-5555-4666-8777-888888888888";
    legacyWindow(id, "stale-secret");
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ active: false }), { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ active: true, role: "host", collaborationAuthorized: true })));
    await expect(restorePlanCapability(id)).resolves.toMatchObject({ role: "host" });
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
    expect(fetchMock.mock.calls[1]?.[1]).toEqual(expect.objectContaining({ cache: "no-store" }));
  });

  it("recovers an account-owned Plan after the HttpOnly cookie is lost", async () => {
    const id = "45555555-5555-4666-8777-888888888888";
    legacyWindow(id, "");
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ active: false })));
    signedInActionFetch.mockResolvedValueOnce(new Response(JSON.stringify({
      active: true,
      role: "guest",
      collaborationAuthorized: false,
    })));

    await expect(restorePlanCapability(id)).resolves.toMatchObject({
      token: "__pubmax_http_only_plan_session__",
      role: "guest",
      collaborationAuthorized: false,
    });
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ cache: "no-store" }));
    expect(signedInActionFetch.mock.calls[0]?.[1]).toEqual(expect.objectContaining({
      method: "PATCH",
      headers: { "idempotency-key": expect.any(String) },
    }));
    expect(fetchMock).toHaveBeenCalledOnce();
    // A recovered seat is a new seat: every read of the Plan is asked again.
    expect(sentSeatEvents()).toEqual([null]);
  });

  it.each(["reply", "pending open", "rate limit", "new seat", "account", "clear", "expired", "other error", "other plan", "other read", "concurrent read"] as const)(
    "only reuses a confirmed missing seat for one immediate reply (%s)", async (change) => {
      const id = "invite-" + change;
      legacyWindow(id, "");
      const clock = vi.spyOn(Date, "now").mockReturnValue(10_000);
      const cookie = vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(Response.json({ active: false }))
        .mockResolvedValueOnce(change === "rate limit" ? new Response(null, { status: 429 })
          : Response.json(change === "new seat" ? { active: true, role: "host" } : { active: false }))
        .mockResolvedValueOnce(Response.json({ active: false }));
      signedInActionFetch
        .mockResolvedValueOnce(Response.json({ code: change === "other error" ? "PLAN_NOT_FOUND" : "PLAN_ACCOUNT_MEMBERSHIP_NOT_FOUND" }, { status: 404 }))
        .mockResolvedValueOnce(Response.json({ active: true, role: "guest" }));
      setProviderIdentity("supabase", "first");
      try {
        const opening = restorePlanCapability(id, "invite-open");
        if (change === "pending open") {
          await expect(restorePlanCapability(id, "invite-reply")).resolves.toBeNull();
          expect(cookie).toHaveBeenCalledOnce();
        }
        await expect(opening).resolves.toBeNull();
        if (change === "account") setProviderIdentity("supabase", "other");
        if (change === "clear") clearPlanCapability(id);
        if (change === "expired") clock.mockReturnValue(41_000);
        const replyId = change === "other plan" ? "another-invite" : id;
        const pending = restorePlanCapability(replyId, change === "other read" ? undefined : "invite-reply");
        if (change === "concurrent read") await expect(restorePlanCapability(id)).resolves.toMatchObject({ role: "guest" });
        const result = await pending;
        expect(cookie).toHaveBeenCalledTimes(2);
        if (change === "reply" || change === "rate limit") {
          expect(result).toBeNull();
          expect(signedInActionFetch).toHaveBeenCalledOnce();
          await expect(restorePlanCapability(id, "invite-reply")).resolves.toMatchObject({ role: "guest" });
        } else {
          expect(result?.role).toBe(change === "new seat" ? "host" : "guest");
        }
      } finally {
        setProviderIdentity("supabase", null);
      }
    },
  );

  it.each([
    ["the account has no membership", 200, { status: 404, code: "PLAN_ACCOUNT_MEMBERSHIP_NOT_FOUND" }, true],
    ["the account never became ready", 200, null, false],
    ["the account check was refused", 200, { status: 401, code: "AUTH_REQUIRED" }, false],
    ["the account check was rate limited", 200, { status: 429, code: "RATE_LIMITED" }, false],
    ["the cookie check was rate limited", 429, null, false],
  ] as const)("only calls a viewer seatless on the server's own answer: %s", async (name, cookieStatus, recovery, seatless) => {
    const id = `seatless-${name}`;
    legacyWindow(id, "");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ active: false }, { status: cookieStatus }));
    signedInActionFetch.mockResolvedValue(recovery && Response.json({ code: recovery.code }, { status: recovery.status }));
    setProviderIdentity("supabase", "first");
    try {
      await expect(restorePlanCapability(id)).resolves.toBeNull();
      expect(planHasNoSeat(id)).toBe(seatless);
      setProviderIdentity("supabase", "second");
      expect(planHasNoSeat(id)).toBe(false);
    } finally {
      setProviderIdentity("supabase", null);
    }
  });

  it("does not spend account recovery budget for a signed-out visitor", async () => {
    const id = "45655555-5555-4666-8777-888888888888";
    legacyWindow(id, "");
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ active: false })));
    signedInActionFetch.mockResolvedValueOnce(null);

    await expect(restorePlanCapability(id)).resolves.toBeNull();

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(signedInActionFetch).toHaveBeenCalledOnce();
    // No seat was found, so no seat changed: the read of the Plan that is on its way still stands.
    expect(sentSeatEvents()).toEqual([PLAN_SEAT_UNCHANGED]);
  });

  it("settles a stalled session read as unavailable", async () => {
    const id = "55555555-6666-4777-8888-999999999999";
    (globalThis as { window?: unknown }).window = {
      dispatchEvent: vi.fn(),
      sessionStorage: { getItem: vi.fn(() => null), removeItem: vi.fn() },
    };
    vi.useFakeTimers();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(
      () => new Promise<Response>(() => undefined),
    );

    const restoration = restorePlanCapability(id);
    const rejection = expect(restoration).rejects.toBeInstanceOf(PlanSessionUnavailableError);
    await vi.advanceTimersByTimeAsync(5_000);

    await rejection;
    expect(fetchMock).toHaveBeenCalledWith(`/api/plans/${id}/session`, expect.anything());
    vi.useRealTimers();
  });
  it("sends no Plan seat request on another account's read credential while the new account's save is in flight", async () => {
    const { browserResumePersistence } = await import("@/lib/authResumePersistence");
    const { markResumePersisted } = await import("@/lib/authSessionResumeClient");
    const values = new Map<string, string>();
    const localStorage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
    (globalThis as { window?: unknown }).window = { dispatchEvent: vi.fn(), localStorage, sessionStorage: { getItem: () => null, removeItem: vi.fn() } };
    vi.stubGlobal("sessionStorage", { getItem: () => null, removeItem: vi.fn() });
    setProviderAuthState("supabase", "authenticated");
    setProviderIdentity("supabase", "switch-account-a");
    markResumePersisted(localStorage, { user: { id: "switch-account-a" }, refresh_token: "refresh-a" });

    const calls: string[] = [];
    const saves: Array<(response: Response) => void> = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const call = `${init?.method ?? "GET"} ${String(input)}`;
      calls.push(call);
      if (call === "POST /api/auth/session") return new Promise<Response>((resolve) => saves.push(resolve));
      if (call === "DELETE /api/auth/session") return Promise.resolve(Response.json({ ok: true }));
      return Promise.resolve(Response.json({ active: false }));
    }));

    for (const [account, saved] of [["switch-account-b", 200], ["switch-account-c", 401]] as const) {
      calls.length = 0;
      setProviderIdentity("supabase", account);
      void browserResumePersistence.persist({ access_token: `access-${account}`, refresh_token: `refresh-${account}`, user: { id: account } }, localStorage as unknown as Storage);
      const planId = `plan-${account}`;
      const restored = restorePlanCapability(planId).catch(() => null);
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(calls).toEqual(["POST /api/auth/session"]);

      saves.shift()!(new Response(null, { status: saved }));
      await restored;
      const read = calls.indexOf(`GET /api/plans/${planId}/session`);
      expect(read).toBeGreaterThan(0);
      // A save that failed leaves the cookie naming the previous account, so it is cleared first.
      if (saved !== 200) expect(calls.indexOf("DELETE /api/auth/session")).toBeGreaterThan(0);
      if (saved !== 200) expect(calls.indexOf("DELETE /api/auth/session")).toBeLessThan(read);
      else expect(calls).not.toContain("DELETE /api/auth/session");
    }
  });

  it("sends a Plan seat request at once when the saved account is this account, and gives up on a stalled wait", async () => {
    const { browserResumePersistence } = await import("@/lib/authResumePersistence");
    const { markResumePersisted } = await import("@/lib/authSessionResumeClient");
    const values = new Map<string, string>();
    const localStorage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
    (globalThis as { window?: unknown }).window = { dispatchEvent: vi.fn(), localStorage, sessionStorage: { getItem: () => null, removeItem: vi.fn() } };
    vi.stubGlobal("sessionStorage", { getItem: () => null, removeItem: vi.fn() });
    setProviderAuthState("supabase", "authenticated");
    setProviderIdentity("supabase", "fast-account-a");
    markResumePersisted(localStorage, { user: { id: "fast-account-a" }, refresh_token: "refresh-a" });
    const calls: string[] = [];
    const saves: Array<(response: Response) => void> = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const call = `${init?.method ?? "GET"} ${String(input)}`;
      calls.push(call);
      if (call === "POST /api/auth/session") return new Promise<Response>((resolve) => saves.push(resolve));
      return Promise.resolve(Response.json({ ok: true }));
    }));
    const write = { method: "POST" };

    // A token refresh for the same account is still saving: its cookie already names this account.
    void browserResumePersistence.persist({ access_token: "access-a2", refresh_token: "refresh-a2", user: { id: "fast-account-a" } }, localStorage as unknown as Storage);
    expect((await fetchPlanSeat("/api/plans/fast-plan/invites", write)).status).toBe(200);
    expect(calls).toEqual(["POST /api/auth/session", "POST /api/plans/fast-plan/invites"]);

    // Another account's save stalls: the request settles as unavailable within the limit and is never sent.
    vi.useFakeTimers();
    calls.length = 0;
    setProviderIdentity("supabase", "fast-account-b");
    void browserResumePersistence.persist({ access_token: "access-b", refresh_token: "refresh-b", user: { id: "fast-account-b" } }, localStorage as unknown as Storage);
    const stalled = fetchPlanSeat("/api/plans/fast-plan/invites", write);
    const rejection = expect(stalled).rejects.toBeInstanceOf(PlanSessionUnavailableError);
    await vi.advanceTimersByTimeAsync(5_000);
    await rejection;
    expect(calls).not.toContain("POST /api/plans/fast-plan/invites");
    vi.useRealTimers();
    const cleared = browserResumePersistence.clear();
    saves.shift()!(new Response(null, { status: 200 }));
    await cleared;
  });

  it("gives the first Plan read its own limit after a slow account save", async () => {
    const { browserResumePersistence } = await import("@/lib/authResumePersistence");
    const { markResumePersisted } = await import("@/lib/authSessionResumeClient");
    const values = new Map<string, string>();
    const localStorage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
    (globalThis as { window?: unknown }).window = { dispatchEvent: vi.fn(), localStorage, sessionStorage: { getItem: () => null, removeItem: vi.fn() } };
    vi.stubGlobal("sessionStorage", { getItem: () => null, removeItem: vi.fn() });
    setProviderAuthState("supabase", "authenticated");
    setProviderIdentity("supabase", "slow-account-b");
    markResumePersisted(localStorage, { user: { id: "slow-account-a" }, refresh_token: "refresh-a" });
    vi.useFakeTimers();
    let finishSave!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (`${init?.method ?? "GET"} ${String(input)}` === "POST /api/auth/session") return new Promise<Response>((resolve) => { finishSave = resolve; });
      return new Promise<Response>((resolve) => setTimeout(() => resolve(Response.json({ active: true, role: "guest", collaborationAuthorized: false })), 1_000));
    }));
    void browserResumePersistence.persist({ access_token: "access-b", refresh_token: "refresh-b", user: { id: "slow-account-b" } }, localStorage as unknown as Storage);

    const restored = restorePlanCapability("slow-save-plan");
    restored.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(4_800);
    finishSave(new Response(null, { status: 200 }));
    await vi.advanceTimersByTimeAsync(1_000);

    await expect(restored).resolves.toMatchObject({ role: "guest" });
    vi.useRealTimers();
  });

  it("renews the account once and retries a Plan write the server refused for a lapsed sign-in", async () => {
    (globalThis as { window?: unknown }).window = { dispatchEvent: vi.fn(), sessionStorage: { getItem: () => null, removeItem: vi.fn() } };
    const lapsed = () => Response.json({ error: "Sign in again to use this Plan.", code: "PLAN_SIGN_IN_REQUIRED" }, { status: 401 });
    const fetchMock = vi.fn().mockResolvedValueOnce(lapsed()).mockResolvedValueOnce(Response.json({ ok: true }, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    signedInActionFetch.mockResolvedValueOnce(Response.json({ active: true, role: "host", collaborationAuthorized: true }));
    const init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expiresInMinutes: 30 }) };

    const response = await fetchPlanSeat("/api/plans/lapsed-plan/invites", init);

    expect(response.status).toBe(201);
    expect(signedInActionFetch).toHaveBeenCalledTimes(1);
    expect(signedInActionFetch).toHaveBeenCalledWith("/api/plans/lapsed-plan/session", expect.objectContaining({ method: "PATCH" }));
    expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/plans/lapsed-plan/invites", expect.objectContaining({
      method: init.method, body: init.body, cache: "no-store", mode: "same-origin",
    }));
    expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get("content-type")).toBe("application/json");

    // Signed out, or refused again: the answer comes back as it is, after one try.
    for (const recovery of [null, Response.json({ active: false })]) {
      signedInActionFetch.mockResolvedValueOnce(recovery);
      const refused = vi.fn().mockResolvedValue(lapsed());
      vi.stubGlobal("fetch", refused);
      expect((await fetchPlanSeat("/api/plans/lapsed-plan/invites", init)).status).toBe(401);
      expect(refused).toHaveBeenCalledTimes(1);
    }
  });

  it("separates the live account bearer from Plan authority on reads and writes", async () => {
    legacyWindow("legacy");
    setProviderAuthState("supabase", "authenticated");
    setProviderIdentity("supabase", "current");
    vi.mocked(getAccessToken).mockResolvedValue("current-jwt");
    const requests: Headers[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      requests.push(new Headers(init.headers));
      return Response.json({ active: true, role: "host" });
    });
    try {
      await fetchPlanSeat("/api/plans/shared", { cache: "no-store" });
      await fetchPlanSeat("/api/plans/shared/recap", { cache: "no-store" });
      await fetchPlanSeat("/api/plans/shared/actions", { method: "POST" }, { seat: "member-seat" });
      await restorePlanCapability("shared");
      await restorePlanCapability("legacy");
      expect(requests.map(headers => headers.get("authorization"))).toEqual(Array(5).fill("Bearer current-jwt"));
      expect(requests.map(headers => headers.get("x-plan-seat"))).toEqual([
        "__pubmax_http_only_plan_session__", "__pubmax_http_only_plan_session__",
        "member-seat", "__pubmax_http_only_plan_session__", "legacy-secret",
      ]);
      setProviderAuthState("supabase", "signed-out");
      setProviderIdentity("supabase", null);
      await restorePlanCapability("shared");
      expect(requests).toHaveLength(6);
      expect(requests[5]?.has("authorization")).toBe(false);
      await fetchPlanSeat("/api/plans/shared/actions", { method: "POST" }, { seat: "unclaimed-seat" });
      expect(requests[6]?.get("authorization")).toBe("Bearer unclaimed-seat");
      expect(requests[6]?.has("x-plan-seat")).toBe(false);
      expect(signedInActionFetch).not.toHaveBeenCalled();
    } finally {
      vi.mocked(getAccessToken).mockResolvedValue(null);
    }
  });

  it.each(["switch", "unavailable"] as const)("retires the Plan and invite reads on %s", async change => {
    legacyWindow("unrelated", "");
    setProviderAuthState("supabase", "authenticated");
    setProviderIdentity("supabase", "first");
    const pending = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ inviteToken: "first-link" }))
      .mockImplementationOnce(() => { started.resolve(); return pending.promise; })
      .mockResolvedValueOnce(Response.json({ visibility: "preview" }));
    vi.stubGlobal("fetch", fetcher);
    expect(await ensurePlanInviteToken("shared")).toBe("first-link");
    const old = readPlanMemberResult("shared");
    expect(readPlanMemberResult("shared")).toBe(old);
    await started.promise;
    if (change === "switch") setProviderIdentity("supabase", "second");
    else setProviderAuthState("supabase", "unavailable");
    expect(readPlanInviteTokenSnapshot("shared")).toBe("unknown|");
    const next = readPlanMemberResult("shared");
    pending.resolve(Response.json({ title: "First member" }));
    expect(await old).toEqual({ state: "unavailable" });
    expect(await next).toEqual({ state: "received", body: { visibility: "preview" } });
  });

  it.each(["legacy exchange", "invite read"] as const)("keeps the pending %s across the first Supabase answer and asks again as that account", async (path) => {
    vi.resetModules();
    const auth = await import("@/lib/authProviderRevision");
    const session = await import("@/lib/planSessionCapability");
    vi.mocked((await import("@/lib/authClient")).getAccessToken).mockResolvedValue("host-jwt");
    const id = `first-answer-${path}`;
    legacyWindow(id, path === "legacy exchange" ? "legacy-secret" : "");
    const sent: Array<[string, string | null, string | null]> = [];
    const firstSent = Promise.withResolvers<void>();
    vi.stubGlobal("fetch", vi.fn((_input: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      sent.push([init.method ?? "GET", headers.get("authorization"), headers.get("x-plan-seat")]);
      if (sent.length > 1) return Promise.resolve(Response.json({ active: true, role: "host", collaborationAuthorized: true }));
      firstSent.resolve();
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      });
    }));

    const restored = session.restorePlanCapability(id, path === "invite read" ? "invite-open" : undefined);
    await firstSent.promise;
    auth.setProviderAuthState("supabase", "authenticated");
    auth.setProviderIdentity("supabase", "host-account");

    await expect(restored).resolves.toMatchObject({ role: "host", collaborationAuthorized: true });
    expect(session.readPlanCapabilitySnapshot(id)).toBe("__pubmax_http_only_plan_session__|1|host");
    expect(sent).toEqual(path === "legacy exchange"
      ? [["POST", "Bearer legacy-secret", null], ["POST", "Bearer host-jwt", "legacy-secret"]]
      : [["GET", null, null], ["GET", "Bearer host-jwt", "__pubmax_http_only_plan_session__"]]);
  });

  it("sends no anonymous Plan read for a signed-in viewer whose token is not ready", async () => {
    legacyWindow("tokenless", "");
    setProviderAuthState("supabase", "authenticated");
    vi.mocked(getAccessToken).mockResolvedValue(null);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchPlanSeat("/api/plans/tokenless/recap", { cache: "no-store" })).rejects.toBeInstanceOf(PlanSessionUnavailableError);
    await expect(restorePlanCapability("tokenless")).rejects.toBeInstanceOf(PlanSessionUnavailableError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
