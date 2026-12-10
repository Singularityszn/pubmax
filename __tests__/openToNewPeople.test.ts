import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({
  get: vi.fn(), set: vi.fn(), access: vi.fn(), verified: vi.fn(), limited: vi.fn(),
}));
vi.mock("@/lib/openToNewPeopleStore.server", () => ({ openToNewPeopleStore: () => state }));
vi.mock("@/lib/socialAccessServer", () => ({ resolveSocialAccess: state.access, requireVerifiedSocialActor: state.verified }));
vi.mock("@/lib/pintDrops", () => ({ isLimited: state.limited }));
vi.mock("@/lib/supabase", () => ({ hashActor: (value: string) => value }));
import { newcomerCrawlFraming, visibleOpenCrawls } from "@/lib/crawlDiscovery.server";
import { openToNewPeoplePreference } from "@/lib/openToNewPeopleHttp.server";

const actor = { accountId: "owner-account", profileId: "owner-profile", handle: "owner" };
const rows = [{ crewId: "crawl", newFacesWelcome: true, tags: ["quiz"] }];
const request = () => new Request("https://example.test/api/open-crawls", { headers: { authorization: "Bearer token" } });
beforeEach(() => {
  vi.clearAllMocks();
  state.get.mockResolvedValue(false);
  state.set.mockResolvedValue(undefined);
  state.access.mockResolvedValue({ available: true, state: "verified", actor });
  state.verified.mockResolvedValue({ ok: true, actor });
  state.limited.mockResolvedValue(false);
});

describe("private newcomer preference", () => {
  it("only reveals welcome framing for an explicitly opted-in, verified viewer", async () => {
    expect(await newcomerCrawlFraming(new Request("https://example.test"), rows)).toEqual([{ ...rows[0], newFacesWelcome: false }]);
    expect(state.get).not.toHaveBeenCalled();
    expect((await newcomerCrawlFraming(request(), rows))[0]?.newFacesWelcome).toBe(false);
    state.get.mockResolvedValue(true);
    expect((await newcomerCrawlFraming(request(), rows))[0]?.newFacesWelcome).toBe(true);
    state.get.mockRejectedValue(new Error("missing column"));
    expect((await newcomerCrawlFraming(request(), rows))[0]?.newFacesWelcome).toBe(false);
  });
  it("hides rows when supplied credentials cannot establish an actor or a block check fails", async () => {
    const filterOpenCrawls = vi.fn().mockResolvedValue(new Set());
    expect(await visibleOpenCrawls(request(), rows, { filterOpenCrawls })).toEqual([]);
    state.access.mockResolvedValue({ available: true, state: "signed-out" });
    expect(await visibleOpenCrawls(request(), rows, { filterOpenCrawls })).toEqual([]);
    state.access.mockResolvedValue({ available: false });
    await expect(visibleOpenCrawls(request(), rows, { filterOpenCrawls })).rejects.toThrow();
  });
  it("writes only the verified account and refuses body targets and non-boolean values", async () => {
    const patch = (body: unknown) => new Request("https://example.test/api/account", {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    for (const body of [{ openToNewPeople: true, accountId: "other" }, { openToNewPeople: "true" }, {}]) {
      expect((await openToNewPeoplePreference(patch(body), true)).status).toBe(422);
    }
    expect(state.set).not.toHaveBeenCalled();
    const response = await openToNewPeoplePreference(patch({ openToNewPeople: true }), true);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(state.set).toHaveBeenCalledWith(actor.accountId, true);
    state.set.mockRejectedValue(new Error("missing column"));
    expect((await openToNewPeoplePreference(patch({ openToNewPeople: false }), true)).status).toBe(503);
  });
  it("refuses unverified writes before touching a preference", async () => {
    state.verified.mockResolvedValue({ ok: false, error: "Sign in", code: "UNAUTHENTICATED", status: 401 });
    expect((await openToNewPeoplePreference(request(), true)).status).toBe(401);
    expect(state.set).not.toHaveBeenCalled();
    expect(state.get).not.toHaveBeenCalled();
  });
});
