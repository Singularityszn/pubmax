import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { stopLiveLocationBeforeAccountDeparture } from "@/lib/liveLocationDeparture";
import { liveLocationRequest, liveShareSnapshot, reconcileLiveLocationShare, stopLiveLocationShare } from "@/lib/planLiveLocationShare";

const signedInActionFetch = vi.hoisted(() => vi.fn(async (): Promise<Response | null> => null));
vi.mock("@/lib/authedFetch", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/authedFetch")>(), signedInActionFetch }));
vi.mock("@/lib/authClient", () => ({ getAccessToken: vi.fn(async () => "access-d") }));

const SEAT = { planId: "22222222-2222-4222-8222-222222222222", via: "plan" as const };
const ROUTE = `/api/plans/${SEAT.planId}/live-location`;
const STOPPED = { visibility: "member" as const, live: true, sharing: false, endsAt: null, people: [] };
const later = (ms: number, response: Response) => new Promise<Response>((resolve) => setTimeout(() => resolve(response), ms));
const lapsed = () => Response.json({ error: "Sign in again to use this Plan.", code: "PLAN_SIGN_IN_REQUIRED" }, { status: 401 });

beforeEach(() => {
  vi.stubGlobal("document", { visibilityState: "visible" });
  vi.stubGlobal("window", { dispatchEvent: vi.fn() });
  signedInActionFetch.mockReset().mockResolvedValue(null);
});

afterEach(async () => {
  vi.useRealTimers();
  await stopLiveLocationShare(SEAT, { request: async () => new Response("{}") });
  vi.unstubAllGlobals();
});

describe("a Plan seat's live location after the sign-in lapsed", () => {
  it.each(["PUT", "DELETE"] as const)("renews the sign-in once and sends the %s again", async (method) => {
    const fetcher = vi.fn().mockResolvedValueOnce(lapsed()).mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal("fetch", fetcher);
    signedInActionFetch.mockResolvedValueOnce(Response.json({ active: true, role: "guest", collaborationAuthorized: false }));
    const body = method === "PUT" ? { latitude: 51.5, longitude: -0.13, accuracyM: 10 } : undefined;

    expect((await liveLocationRequest(SEAT, method, body)).status).toBe(200);
    expect(signedInActionFetch).toHaveBeenCalledWith(`/api/plans/${SEAT.planId}/session`, expect.objectContaining({ method: "PATCH" }));
    expect(fetcher.mock.calls.map(([url, init]) => `${(init as RequestInit).method} ${url}`)).toEqual([`${method} ${ROUTE}`, `${method} ${ROUTE}`]);
  });

  it("shows a Stop that the renewal could not rescue as not stopped", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => lapsed()));
    signedInActionFetch.mockResolvedValueOnce(Response.json({ active: false }));

    expect((await stopLiveLocationShare(SEAT)).status).toBe(401);
    expect(signedInActionFetch).toHaveBeenCalledTimes(1);
    expect(liveShareSnapshot(SEAT.planId)).toMatchObject({ status: "failed", stopUnconfirmed: true });
  });

  it("lets a Stop finish when each step is quick but together they pass 8 s", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn()
      .mockImplementationOnce(() => later(6_000, lapsed()))
      .mockImplementationOnce(() => later(3_000, Response.json(STOPPED)));
    vi.stubGlobal("fetch", fetcher);
    signedInActionFetch.mockImplementationOnce(() => later(1_000, Response.json({ active: true, role: "guest", collaborationAuthorized: false })));

    const stopped = stopLiveLocationShare(SEAT).then((response) => response.ok, () => false);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(await stopped).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(liveShareSnapshot(SEAT.planId).status).toBe("off");
  });

  it("sends a departure Stop at once while the account's save is still in flight", async () => {
    const { setProviderAuthState, setProviderIdentity } = await import("@/lib/authProviderRevision");
    const { browserResumePersistence } = await import("@/lib/authResumePersistence");
    const values = new Map<string, string>();
    const localStorage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
    vi.stubGlobal("window", { dispatchEvent: vi.fn(), localStorage });
    setProviderAuthState("supabase", "authenticated");
    setProviderIdentity("supabase", "departing-owner");
    const calls: string[] = [];
    let stopHeaders = new Headers();
    let finishSave!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`);
      if (String(input) === "/api/auth/session") return new Promise<Response>((resolve) => { finishSave = resolve; });
      stopHeaders = new Headers(init?.headers);
      return Promise.resolve(Response.json(STOPPED));
    }));
    void browserResumePersistence.persist({ access_token: "access-d", refresh_token: "refresh-d", user: { id: "departing-owner" } }, localStorage as unknown as Storage);
    reconcileLiveLocationShare(SEAT, { ...STOPPED, sharing: true });

    const departed = stopLiveLocationBeforeAccountDeparture();
    await new Promise((resolve) => setTimeout(resolve, 0));

    try {
      expect(calls).toEqual(["POST /api/auth/session", `DELETE ${ROUTE}`]);
      expect(stopHeaders.get("authorization")).toBe("Bearer access-d");
      expect(stopHeaders.get("x-plan-seat")).toBe("__pubmax_http_only_plan_session__");
      await departed;
      expect(liveShareSnapshot(SEAT.planId).status).toBe("off");
    } finally {
      const cleared = browserResumePersistence.clear();
      finishSave(new Response(null, { status: 200 }));
      await cleared;
      setProviderIdentity("supabase", null);
    }
  });
});
