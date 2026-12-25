import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => false,
    requiresSupabaseStore: () => false,
  };
});

import { POST } from "@/app/api/saved-pubs/list-follows/route";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetMemoryProfiles, memoryProfileStore } from "@/lib/profileStore";
import {
  __resetMemorySavedListFollows,
  __resetMemorySavedPubs,
} from "@/lib/savedPubsStore";

const URL_BASE = "http://localhost/api/saved-pubs/list-follows";

function expectNoStore(res: Response): void {
  expect(res.headers.get("Cache-Control")).toBe("no-store");
}

beforeEach(async () => {
  vi.stubEnv("NODE_ENV", "test");
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  __resetPintDrops();
  __resetMemoryProfiles();
  __resetMemorySavedPubs();
  __resetMemorySavedListFollows();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function post(body: unknown, headers?: Record<string, string>): Promise<Response> {
  return POST(
    new Request(URL_BASE, { method: "POST", body: JSON.stringify(body), headers }),
  );
}

describe("POST /api/saved-pubs/list-follows", () => {
  it("follows then unfollows another handle's named list", async () => {
    const follow = await post({ follower: "Ken", owner: "Sam", listType: "Date Night" });
    expect(follow.status).toBe(200);
    expectNoStore(follow);
    expect(await follow.json()).toEqual({
      following: true,
      counts: { followers: 1, savedPubs: 0 },
    });

    const unfollow = await post({
      follower: "Ken",
      owner: "Sam",
      listType: "Date Night",
      action: "unfollow",
    });
    expect(unfollow.status).toBe(200);
    expect(await unfollow.json()).toEqual({
      following: false,
      counts: { followers: 0, savedPubs: 0 },
    });
  });

  it("429s once one follower floods list-follow changes", async () => {
    const headers = { "x-forwarded-for": "192.0.2.99" };
    let last: Response | undefined;
    for (let i = 0; i < 9; i++) {
      last = await post(
        { follower: "flooder", owner: `author${i}`, listType: "Date Night" },
        headers,
      );
    }
    expect(last!.status).toBe(429);
    expect(await last!.json()).toEqual({ error: "Too many list follows, slow down.", code: "RATE_LIMITED", retryable: true });
  });

  it("403s when the follower handle is linked and the caller is anonymous", async () => {
    await memoryProfileStore.createOwned("ken", "user-abc");
    const res = await post({ follower: "ken", owner: "sam", listType: "Date Night" });
    expect(res.status).toBe(403);
    expectNoStore(res);
    expect(await res.json()).toMatchObject({
      error: "This handle belongs to a signed-in account. Sign in as its owner to continue.",
    });
  });
});
