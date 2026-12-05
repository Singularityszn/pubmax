import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { liveLocationRequest, liveShareSnapshot, stopLiveLocationShare } from "@/lib/planLiveLocationShare";

const signedInActionFetch = vi.hoisted(() => vi.fn(async (): Promise<Response | null> => null));
vi.mock("@/lib/authedFetch", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/authedFetch")>(), signedInActionFetch }));

const SEAT = { planId: "22222222-2222-4222-8222-222222222222", via: "plan" as const };
const ROUTE = `/api/plans/${SEAT.planId}/live-location`;
const lapsed = () => Response.json({ error: "Sign in again to use this Plan.", code: "PLAN_SIGN_IN_REQUIRED" }, { status: 401 });

beforeEach(() => {
  vi.stubGlobal("document", { visibilityState: "visible" });
  vi.stubGlobal("window", { dispatchEvent: vi.fn() });
  signedInActionFetch.mockReset().mockResolvedValue(null);
});

afterEach(async () => {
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
});
