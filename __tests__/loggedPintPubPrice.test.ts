// One logged pint gives the same pub price from every door (#5384).

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false, requiresSupabaseStore: () => false };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
const authState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return {
    ...actual,
    callerUserId: async () => authState.userId,
    checkedCallerUserId: async () => authState.userId,
    verifyCallerAuth: async () => authState.userId
      ? { status: "verified" as const, identity: { id: authState.userId, email: null, createdAt: null } }
      : { status: "absent" as const },
  };
});
const priceStore = vi.hoisted(() => ({ down: false }));
vi.mock("@/lib/communityPriceStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/communityPriceStore")>();
  return {
    ...actual,
    submitCommunityPrice: async (...args: Parameters<typeof actual.submitCommunityPrice>) =>
      priceStore.down ? { price: null, failed: true as const } : actual.submitCommunityPrice(...args),
  };
});

import { POST } from "@/app/api/pint-drops/route";
import { __resetCommunityPrices, memoryCommunityPriceStore, readCommunityPrices } from "@/lib/communityPriceStore";
import { __resetMemoryIdentityHandles } from "@/lib/identityHandleStore";
import { __resetPintDrops, listVisiblePintDrops } from "@/lib/pintDrops";
import { __resetMemoryPrivateIdentities, memoryPrivateIdentityStore } from "@/lib/privateIdentityStore";
import { __resetMemoryProfiles } from "@/lib/profileStore";

const PUB = "venue-xjf3n0";

function log(fields: Record<string, unknown> = {}): Promise<Response> {
  return POST(new Request("http://localhost/api/pint-drops", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ venueId: PUB, handle: "phone_drinker", drink: "Pint", measure: "pint", priceGbp: "4.35", ...fields }),
  }));
}

beforeEach(async () => {
  priceStore.down = false;
  __resetCommunityPrices();
  __resetMemoryIdentityHandles();
  __resetMemoryProfiles();
  __resetMemoryPrivateIdentities();
  __resetPintDrops();
  authState.userId = "user-phone";
  await memoryPrivateIdentityStore.completeOnboarding({ userId: "user-phone", handle: "phone_drinker" });
});

describe("POST /api/pint-drops and the pub's price", () => {
  it("records one account price beside the Pint Drop, and a retry or a second press adds none", async () => {
    const key = { clientRequestId: "log-attempt-0001" };
    const first = await log(key);
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({ communityPriceSaved: true });
    expect((await log(key)).status).toBe(200);
    expect((await log({ priceGbp: "4.60" })).status).toBe(409);

    const [drop, ...otherDrops] = listVisiblePintDrops(PUB);
    expect(otherDrops).toEqual([]);
    const prices = await readCommunityPrices(PUB);
    expect(prices).toHaveLength(1);
    expect(prices[0]).toMatchObject({ priceGbp: 4.35, accountVerified: true, submittedAt: Date.parse(drop!.createdAt) });
  });

  it.each([
    ["a half", { measure: "half", drink: "Lager" }],
    ["a cider", { drink: "Strongbow" }],
    ["a wine", { drink: "House red" }],
    ["a no-alcohol beer", { drink: "Estrella Galicia Zero" }],
    ["a cup of tea", { drink: "Tea" }],
    ["a baby Guinness", { drink: "Baby Guinness" }],
    ["a log at a closed pub", { venueId: "venue-1fabngq" }],
    ["a log for friends", { visibility: "friends" }],
    ["a family memory", { visibility: "legacy" }],
  ])("keeps %s out of the pub's price", async (_name, fields) => {
    const answer = await log(fields);
    expect(answer.status).toBe(201);
    expect(await answer.json()).not.toHaveProperty("communityPriceSaved");
    expect(await readCommunityPrices(PUB)).toEqual([]);
  });

  it("gives an anonymous log no price that its author's public price could name", async () => {
    expect((await log()).status).toBe(201);
    const before = await readCommunityPrices(PUB);
    const credited = await memoryCommunityPriceStore.listLeaderboardContributions();
    vi.useFakeTimers({ now: Date.now() + 2 * 86_400_000, toFake: ["Date"] });
    try {
      const answer = await log({ visibility: "anonymous", priceGbp: "5.20" });
      expect(answer.status).toBe(201);
      expect(await answer.json()).not.toHaveProperty("communityPriceSaved");
      expect(await readCommunityPrices(PUB)).toEqual(before);
      expect(await memoryCommunityPriceStore.listLeaderboardContributions()).toEqual(credited);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the Pint Drop when the price fails, says so, and a retry completes it", async () => {
    const key = { clientRequestId: "log-attempt-0002" };
    priceStore.down = true;
    const first = await log(key);
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({ communityPriceSaved: false });
    expect(listVisiblePintDrops(PUB)).toHaveLength(1);

    priceStore.down = false;
    const retry = await log(key);
    expect(await retry.json()).toMatchObject({ communityPriceSaved: true });
    expect(listVisiblePintDrops(PUB)).toHaveLength(1);
    expect(await readCommunityPrices(PUB)).toHaveLength(1);
  });
});
