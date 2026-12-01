import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetBillChecks, memoryBillCheckStore } from "@/lib/billCheckStore";
import type { BillCheckRun } from "@/lib/billCheck.server";
import { memoryPintDropStore, supabasePintDropStore, type PersistableDrop } from "@/lib/pintDropsStore";
import * as supabase from "@/lib/supabase";
import { resolveContributionIdentity } from "@/lib/contributionIdentity.server";

// Two Vercel-vs-local seams to pin (both would otherwise pass locally and fail
// on Vercel - the classic green-local/red-Vercel trap):
//
// 1. lib/pintDrops (imported for isLimited) pulls @/lib/supabase → node:crypto
//    and the durable rate limiter. On Vercel, SUPABASE_URL/SERVICE_ROLE_KEY are
//    preset, so the limiter would try a live table and the store would flip to
//    the durable backend mid-suite. Pin isSupabaseConfigured() false so both
//    stay on their process-memory paths; hashIp/clientIp/hashActor pass through
//    via ...actual, exactly as the sibling write-route tests do.
// 2. The rate limiter is shared and in-process. Reset it before every case so
//    the actor-wide and per-venue budgets stay deterministic.
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false, requiresSupabaseStore: () => false };
});
vi.mock("@/lib/adminAuth", () => ({ isModerator: () => true }));

const authState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return {
    ...actual,
    callerUserId: async () => authState.userId,
    verifyCallerAuth: async () =>
      authState.userId
        ? {
            status: "verified" as const,
            identity: {
              id: authState.userId,
              email: null,
              createdAt: null,
            },
          }
        : { status: "absent" as const },
  };
});

// Lets one case simulate the requested city pack failing to load; every other
// case passes through to the real city-scoped canonical lookup on disk.
const venueIndexState = vi.hoisted(() => ({ unavailable: false }));
vi.mock("@/lib/venueIndex", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/venueIndex")>();
  return {
    ...actual,
    lookupCanonicalVenue: async (id: string) => {
      const canonicalId = id === "legacy-price-pub" ? "venue-xjf3n0" : id;
      return venueIndexState.unavailable
        ? { status: "unavailable" as const, canonicalId }
        : actual.lookupCanonicalVenue(canonicalId);
    },
  };
});

// Same seam for the UK base index: an unavailable result must produce a
// retryable 503 for a base id it cannot validate.
const ukBaseIndexState = vi.hoisted(() => ({ unavailable: false }));
vi.mock("@/lib/ukBaseIndex", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ukBaseIndex")>();
  return {
    ...actual,
    getUkBaseIdIndex: async () =>
      ukBaseIndexState.unavailable
        ? { status: "unavailable" as const }
        : actual.getUkBaseIdIndex(),
  };
});

// Lets the read-back race cases pin what the POST fallback answers when the
// read-back no longer holds the submitter's own figure. The race itself (a
// rival contributor's write landing between this write and the read-back) cannot be
// produced deterministically through the real store from a sequential test, so
// the override stands in for the read-back's result; every other case passes
// through untouched.
const readBackState = vi.hoisted(() => ({
  override: null as import("@/lib/communityPrice").CommunityPrice[] | null,
  statusOverride: null as {
    prices: import("@/lib/communityPrice").CommunityPrice[];
    degraded: boolean;
  } | null,
}));
const oneTapState = vi.hoisted(() => ({
  forcedOutcome: undefined as
    | import("@/lib/oneTapPintDrop.server").OneTapPintDropOutcome
    | undefined,
  beforeOutcome: null as (() => Promise<void>) | null,
}));
const trustSyncState = vi.hoisted(() => ({
  override: null as { status: "synced" | "unavailable" } | null,
  calls: 0,
}));
// The bill check runs AFTER the answer (lib/billCheck.server.ts), so the route
// is pinned on what it hands over and what it says, never on a model call.
const billChecks = vi.hoisted(() => ({ keyed: true, schedule: vi.fn() }));
vi.mock("@/lib/billCheck.server", () => ({
  billReaderKeyed: () => billChecks.keyed,
  scheduleBillCheck: billChecks.schedule,
}));
vi.mock("@/lib/oneTapPintDrop.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/oneTapPintDrop.server")>();
  return {
    ...actual,
    writeOneTapPintDrop: async (
      input: Parameters<typeof actual.writeOneTapPintDrop>[0],
      photos?: Parameters<typeof actual.writeOneTapPintDrop>[1],
      pairing?: Parameters<typeof actual.writeOneTapPintDrop>[2],
    ) => {
      if (oneTapState.forcedOutcome !== undefined) {
        await oneTapState.beforeOutcome?.();
        return oneTapState.forcedOutcome;
      }
      return actual.writeOneTapPintDrop(input, photos, pairing);
    },
  };
});
vi.mock("@/lib/priceTrustImpact.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/priceTrustImpact.server")>();
  return {
    ...actual,
    syncTrustAfterPriceWrite: async (
      ...args: Parameters<typeof actual.syncTrustAfterPriceWrite>
    ) => {
      trustSyncState.calls += 1;
      return trustSyncState.override ?? actual.syncTrustAfterPriceWrite(...args);
    },
  };
});
vi.mock("@/lib/communityPriceStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/communityPriceStore")>();
  return {
    ...actual,
    readCommunityPrices: async (venueId: string, now?: number) =>
      readBackState.override ?? actual.readCommunityPrices(venueId, now),
    readCommunityPricesWithStatus: async (venueId: string, now?: number) =>
      readBackState.statusOverride ?? {
        prices: await actual.readCommunityPrices(venueId, now),
        degraded: false,
      },
  };
});

import { GET, POST } from "@/app/api/price-submit/route";
import { POST as moderateBillCheck } from "@/app/api/admin/bill-checks/route";
import {
  __resetCommunityPrices,
  memoryCommunityPriceStore,
  readCommunityPrices,
} from "@/lib/communityPriceStore";
import {
  __resetMemoryPriceTrustEvents,
  priceTrustEventStore,
} from "@/lib/priceTrustEventStore";
import {
  readPriceTrustImpact,
  syncTrustAfterPriceWrite,
} from "@/lib/priceTrustImpact.server";
import { COMMUNITY_PRICE_MAX_GBP, submitCategoryLabel } from "@/lib/communityPrice";
import { CONTRIBUTION_UNDER_18_REFUSAL } from "@/lib/contributionGateStatus";
import {
  __resetMemoryAdultSelfAssertions,
  memoryAdultSelfAssertionStore,
} from "@/lib/adultSelfAssertionStore";
import {
  __resetMemoryIdentityHandles,
  memoryIdentityHandleStore,
} from "@/lib/identityHandleStore";
import { addPintDrop, __resetPintDrops, listVisiblePintDrops } from "@/lib/pintDrops";
import {
  __resetMemoryProfiles,
  memoryProfileStore,
} from "@/lib/profileStore";
import {
  __resetMemoryPrivateIdentities,
  memoryPrivateIdentityStore,
} from "@/lib/privateIdentityStore";
import { getUkBaseIdIndex } from "@/lib/ukBaseIndex";
import {
  MAX_PROVISIONAL_BASE_VENUE_IDS,
  UK_BASE_ID_PREFIX,
} from "@/lib/ukBasePubs";
import { getVenueIndex } from "@/lib/venueIndex";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { RECEIPT_REQUIRED_LINE, priceNeedsReceipt } from "@/lib/pintDropReceipt";
import { pintDropAuthorityKey } from "@/lib/pintDropAuthority.server";
import { defined } from "@/__tests__/helpers/defined";

type PriceBody = {
  ok?: boolean;
  error?: string;
  trustReconciliation?: "synced" | "pending";
  attribution?: { status: "credited"; handle: string } | { status: "anonymous" };
  price?: {
    priceGbp: number;
    drinkCategory: string;
    source: string;
    submittedAt: number;
    corroborations?: number;
    mapCandidate?: { priceGbp: number; submittedAt: number; corroborations: number };
  };
  signal?: {
    venueId: string;
    signalKey: string;
    signalValue: string;
    source: string;
    submittedAt: number;
    corroborations?: number;
    establishedCandidate?: {
      signalValue: string;
      submittedAt: number;
      corroborations: number;
    };
  };
  signals?: Array<{
    id?: string;
    venueId: string;
    signalKey: string;
    signalValue: string;
    source: string;
    submittedAt: number;
    corroborations?: number;
  }>;
};

/** A tiny, real JPEG: the two markers `magicBytesOk` sniffs for. */
function jpegFile(name: string): File {
  return new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], name, { type: "image/jpeg" });
}

/**
 * A POST as a real client makes it. A PRICED body goes multipart and carries
 * the bill, because the route refuses a price without one (captain 7 Sept
 * 2026, lib/pintDropReceipt.ts). Every other body - a report, a venue signal -
 * stays JSON, which is what those doors send.
 */
function post(body: unknown, receipt: File = jpegFile("bill.jpg")): Request {
  const fields = (body ?? {}) as Record<string, unknown>;
  if (!priceNeedsReceipt(fields.priceGbp)) {
    return new Request("http://localhost/api/price-submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    form.set(key, String(value));
  }
  form.set("receipt_photo", receipt);
  return new Request("http://localhost/api/price-submit", { method: "POST", body: form });
}

function get(query: string): Request {
  return new Request(`http://localhost/api/price-submit${query}`);
}

async function authorizeContributor(
  userId: string,
  handle: string,
  dateOfBirth = "1990-01-01",
): Promise<void> {
  authState.userId = userId;
  const onboarding = await memoryPrivateIdentityStore.completeOnboarding({
    userId,
    handle,
    dateOfBirth,
  });
  expect(onboarding).toMatchObject({ ok: true });
}

const ORIGINAL_SUPABASE_URL = process.env.SUPABASE_URL;
const ORIGINAL_SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
beforeEach(async () => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  venueIndexState.unavailable = false;
  ukBaseIndexState.unavailable = false;
  readBackState.override = null;
  readBackState.statusOverride = null;
  oneTapState.forcedOutcome = undefined;
  oneTapState.beforeOutcome = null;
  trustSyncState.override = null;
  trustSyncState.calls = 0;
  authState.userId = null;
  __resetCommunityPrices();
  __resetMemoryPriceTrustEvents();
  __resetMemoryIdentityHandles();
  __resetMemoryProfiles();
  __resetMemoryPrivateIdentities();
  __resetMemoryAdultSelfAssertions();
  __resetPintDrops();
  await authorizeContributor("user-default", "default_contributor");

});

afterEach(async () => {
  if (ORIGINAL_SUPABASE_URL === undefined) delete process.env.SUPABASE_URL;
  else process.env.SUPABASE_URL = ORIGINAL_SUPABASE_URL;
  if (ORIGINAL_SUPABASE_SERVICE_ROLE_KEY === undefined) {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  } else {
    process.env.SUPABASE_SERVICE_ROLE_KEY = ORIGINAL_SUPABASE_SERVICE_ROLE_KEY;
  }
});

describe("POST /api/price-submit", () => {
  it("saves two same-category menu prices together and returns the same dated record on retry", async () => {
    const venueId = "venue-xjf3n0";
    const lines = [
      { name: "Test Nebula Fizz", category: "soft-drink", measure: "other", measureLabel: "330ml", pricePence: 321 },
      { name: "Test Orbit Fizz", category: "soft-drink", measure: "bottle", measureLabel: "", pricePence: 432 },
    ];
    function menuRequest(rows = lines) {
      const form = new FormData();
      form.set("kind", "menu-check");
      form.set("venueId", venueId);
      form.set("rows", JSON.stringify(rows));
      form.set("clientRequestId", "fake-menu-observation-test");
      form.set("menu_photo", jpegFile("fake-menu.jpg"));
      return new Request("http://localhost/api/price-submit", { method: "POST", body: form });
    }
    const first = await POST(menuRequest());
    expect(first.status).toBe(201);
    const saved = await first.json();
    expect(await (await POST(menuRequest())).json()).toEqual(saved);
    expect(listVisiblePintDrops(venueId).filter((drop) => drop.id === saved.id)).toMatchObject([
      { menuPrices: lines, priceGbp: null, createdAt: saved.checkedAt, provenance: "contributor" },
    ]);
    expect((await POST(menuRequest([{ ...lines[0]!, pricePence: 500 }]))).status).toBe(409);
    expect((await POST(menuRequest([lines[0]!, { ...lines[1]!, pricePence: -10 }]))).status).toBe(400);
    expect(billChecks.schedule).not.toHaveBeenCalled();
    const { getPintDropById } = await import("@/lib/pintDropLookup");
    expect(await getPintDropById(saved.id)).toMatchObject({ menuPrices: lines, createdAt: saved.checkedAt });
    const { pintDropsStore } = await import("@/lib/pintDropsStore");
    await pintDropsStore().moderate(saved.id, "hidden", "Test moderation");
    expect(await getPintDropById(saved.id)).toBeNull();
    authState.userId = null;
    expect((await POST(menuRequest())).status).toBe(401);
  });

  it.each(["null", "[]", "42", '"text"', "true", "{"])("rejects malformed submission body %s", async (body) => {
    const response = await POST(new Request("http://localhost/api/price-submit", {
      method: "POST", headers: { "content-type": "application/json" }, body,
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "MALFORMED_REQUEST" });
  });

  it("records an account-bound submission (201) stamped community", async () => {
    const res = await POST(
      post({ venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 4.2 }),
    );
    expect(res.status).toBe(201);
    const data = (await res.json()) as PriceBody;
    expect(data.ok).toBe(true);
    expect(data.trustReconciliation).toBe("synced");
    expect(data.price?.priceGbp).toBe(4.2);
    expect(data.price?.source).toBe("community");
    expect(typeof data.price?.submittedAt).toBe("number");
    expect(data.attribution).toEqual({
      status: "credited",
      handle: "default_contributor",
    });
    expect(
      (await memoryCommunityPriceStore.listLeaderboardContributions()).records,
    ).toMatchObject([
      {
        handle: "default_contributor",
        lane: "price",
        visible: true,
      },
    ]);
    const drops = listVisiblePintDrops("venue-xjf3n0");
    expect(drops).toHaveLength(1);
    expect(drops[0]).toMatchObject({
      venueId: "venue-xjf3n0",
      handle: "default_contributor",
      priceGbp: 4.2,
      drink: submitCategoryLabel("beer"),
      authorityKey: pintDropAuthorityKey("venue-xjf3n0", authState.userId),
    });
  });

  it("keeps an accepted price at 201 while trust reconciliation is pending", async () => {
    trustSyncState.override = { status: "unavailable" };

    const res = await POST(
      post({ venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 4.2 }),
    );

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      ok: true,
      trustReconciliation: "pending",
      price: {
        venueId: "venue-xjf3n0",
        drinkCategory: "beer",
        priceGbp: 4.2,
      },
    });
    expect(await readCommunityPrices("venue-xjf3n0")).toHaveLength(1);
    expect(listVisiblePintDrops("venue-xjf3n0")).toHaveLength(1);
  });

  it("pairs a second same-day price with its own Pint Drop", async () => {
    const venueId = "venue-xjf3n0";
    const first = await POST(post({ venueId, drinkCategory: "beer", priceGbp: 4.2 }));
    expect(first.status).toBe(201);
    expect(listVisiblePintDrops(venueId)).toHaveLength(1);

    const second = await POST(post({ venueId, drinkCategory: "beer", priceGbp: 4.5 }));
    expect(second.status).toBe(201);
    expect((await second.json() as PriceBody).price?.priceGbp).toBe(4.5);
    expect(listVisiblePintDrops(venueId)).toHaveLength(2);
    expect(await readCommunityPrices(venueId)).toMatchObject([{ priceGbp: 4.5 }]);
  });

  it("removes the community price when the paired visit report write fails", async () => {
    oneTapState.forcedOutcome = {
      ok: false,
      kind: "storage",
      message: "Could not save your pint drop right now.",
    };
    const venueId = "venue-xjf3n0";
    const res = await POST(post({ venueId, drinkCategory: "beer", priceGbp: 4.2 }));
    expect(res.status).toBe(503);
    expect(await readCommunityPrices(venueId)).toEqual([]);
    expect(listVisiblePintDrops(venueId)).toHaveLength(0);
  });

  it("a failed pairing does not hide the same person's next price at that pub", async () => {
    const venueId = "venue-xjf3n0";
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    oneTapState.forcedOutcome = {
      ok: false,
      kind: "storage",
      message: "Could not save your pint drop right now.",
    };
    expect((await POST(post({ venueId, drinkCategory: "beer", priceGbp: 5 }))).status).toBe(503);
    expect(await readCommunityPrices(venueId)).toEqual([]);

    oneTapState.forcedOutcome = undefined;
    clock.mockReturnValue(start + 24 * 60 * 60 * 1000);
    expect((await POST(post({ venueId, drinkCategory: "beer", priceGbp: 5.2 }))).status).toBe(201);
    expect(await readCommunityPrices(venueId)).toMatchObject([{ priceGbp: 5.2 }]);
    expect(await memoryCommunityPriceStore.listForReview()).toEqual([]);
  });

  it("cannot earn trust for a pairing that fails", async () => {
    const venueId = "venue-xjf3n0";
    expect(
      (await POST(post({ venueId, drinkCategory: "beer", priceGbp: 4.2 }))).status,
    ).toBe(201);
    await authorizeContributor("user-second", "second_contributor");
    oneTapState.beforeOutcome = async () => {
      expect(await syncTrustAfterPriceWrite(venueId, "beer")).toEqual({
        status: "synced",
      });
      expect((await priceTrustEventStore().liveEventsFor(venueId, "beer")).events).toEqual([]);
    };
    oneTapState.forcedOutcome = {
      ok: false,
      kind: "storage",
      message: "Could not save your pint drop right now.",
    };

    const response = await POST(
      post({ venueId, drinkCategory: "beer", priceGbp: 4.3 }),
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "UNAVAILABLE" });
    expect(await readCommunityPrices(venueId)).toMatchObject([{ priceGbp: 4.2 }]);
    expect((await priceTrustEventStore().liveEventsFor(venueId, "beer")).events).toEqual([]);
    expect((await priceTrustEventStore().listPendingReconciliations(20)).tasks).toEqual([]);
    expect(await readPriceTrustImpact("user-default")).toMatchObject({
      lifetimeTrustUnlocks: 0,
    });
    expect(await readPriceTrustImpact("user-second")).toMatchObject({
      lifetimeTrustUnlocks: 0,
    });
  });

  it("never reports success when the price and Pint Drop split", async () => {
    oneTapState.forcedOutcome = {
      ok: false,
      kind: "storage",
      message: "Could not save your pint drop right now.",
    };
    const venueId = "venue-xjf3n0";
    const res = await POST(post({ venueId, drinkCategory: "beer", priceGbp: 4.2 }));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      code: "UNAVAILABLE",
      retryable: true,
    });
    expect(await readCommunityPrices(venueId)).toHaveLength(0);
    expect(listVisiblePintDrops(venueId)).toHaveLength(0);
  });

  it("ignores a client-asserted handle and credits the authenticated account", async () => {
    const res = await POST(
      post({
        venueId: "venue-xjf3n0",
        drinkCategory: "beer",
        priceGbp: 4.2,
        contributorHandle: "@Night_Owl",
      }),
    );

    expect(res.status).toBe(201);
    expect((await res.json() as PriceBody).attribution).toEqual({
      status: "credited",
      handle: "default_contributor",
    });
    expect(await memoryProfileStore.getByHandle("night_owl")).toBeNull();
    expect(
      (await memoryCommunityPriceStore.listLeaderboardContributions()).records,
    ).toMatchObject([{ handle: "default_contributor" }]);
  });

  it("credits a renamed handle through its immutable owned identity", async () => {
    await authorizeContributor("user-night-owl", "night_owl");
    expect(
      await memoryIdentityHandleStore.rename("user-night-owl", "dawn_owl"),
    ).toMatchObject({
      ok: true,
      previousHandle: "night_owl",
      handle: "dawn_owl",
    });

    const res = await POST(
      post({
        venueId: "venue-xjf3n0",
        drinkCategory: "beer",
        priceGbp: 4.2,
        contributorHandle: "night_owl",
      }),
    );

    expect(res.status).toBe(201);
    expect((await res.json() as PriceBody).attribution).toEqual({
      status: "credited",
      handle: "dawn_owl",
    });
    const read =
      await memoryCommunityPriceStore.listLeaderboardContributions();
    expect(read).toMatchObject({
      status: "ready",
      records: [
        {
          handle: "dawn_owl",
          lane: "price",
          visible: true,
        },
      ],
    });
    expect(JSON.stringify(read)).not.toContain("actor");
  });

  it("requires sign-in before storing a contribution", async () => {
    authState.userId = null;

    const res = await POST(
      post({
        venueId: "venue-xjf3n0",
        drinkCategory: "beer",
        priceGbp: 4.2,
        contributorHandle: "night_owl",
      }),
    );

    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      status: "sign_in_required",
      error: "Sign in to contribute.",
    });
    expect(await readCommunityPrices("venue-xjf3n0")).toHaveLength(0);
    expect(
      (await memoryCommunityPriceStore.listLeaderboardContributions()).records,
    ).toEqual([]);
  });

  it("takes the recorded adult tap as the age answer", async () => {
    // ONE RULE (captain, 5 Sep 2026). An account claimed through the handle
    // path holds no date of birth, and the claim surface collects none, so
    // asking for one here was a door with nothing behind it.
    authState.userId = "user-asserted";
    const claimed = await memoryIdentityHandleStore.claim(
      "user-asserted",
      "asserted_drinker",
    );
    expect(claimed).toMatchObject({ ok: true });
    await memoryAdultSelfAssertionStore.record("user-asserted");

    const res = await POST(
      post({ venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 4.4 }),
    );

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      attribution: { status: "credited", handle: "asserted_drinker" },
    });
  });

  it("refuses a handled account that has answered neither age question", async () => {
    authState.userId = "user-silent";
    const claimed = await memoryIdentityHandleStore.claim(
      "user-silent",
      "silent_drinker",
    );
    expect(claimed).toMatchObject({ ok: true });

    const res = await POST(
      post({ venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 4.4 }),
    );

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      status: "adult_check_required",
    });
    expect(await readCommunityPrices("venue-xjf3n0")).toHaveLength(0);
  });

  // ONE RULE, ONE EXCEPTION (5 Sep 2026, review finding F-6). A missing handle
  // and an under-18 stored date of birth are two different refusals, and the
  // second one has no tap behind it, so it may never be worded as an age check
  // the reader can pass.
  it("requires completed onboarding, and refuses an under-18 stored date of birth", async () => {
    authState.userId = "user-not-onboarded";
    let res = await POST(
      post({ venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 4.2 }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ status: "onboarding_required" });

    await authorizeContributor("user-young", "young_person", "2015-02-03");
    res = await POST(
      post({ venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 4.2 }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      status: "adult_check_failed",
      error: CONTRIBUTION_UNDER_18_REFUSAL,
    });
    res = await POST(
      post({
        kind: "venue-signal",
        venueId: "venue-xjf3n0",
        signalKey: "character",
        signalValue: "rough",
      }),
    );
    expect(res.status).toBe(409);
    expect(await readCommunityPrices("venue-xjf3n0")).toHaveLength(0);

    // An adult date of birth on the same door still lands.
    await authorizeContributor("user-grown", "grown_person", "1990-02-03");
    res = await POST(
      post({ venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 4.2 }),
    );
    expect(res.status).toBe(201);
    expect(await readCommunityPrices("venue-xjf3n0")).toHaveLength(1);
  });

  it("refuses a contribution when account identity lookup fails", async () => {
    vi.spyOn(memoryProfileStore, "getByUserId").mockRejectedValueOnce(
      new Error("profile store unavailable"),
    );

    const res = await POST(
      post({
        venueId: "venue-xjf3n0",
        drinkCategory: "beer",
        priceGbp: 4.2,
        contributorHandle: "night_owl",
      }),
    );

    expect(res.status).toBe(503);
    expect(await readCommunityPrices("venue-xjf3n0")).toHaveLength(0);
    expect(
      (await memoryCommunityPriceStore.listLeaderboardContributions()).records,
    ).toEqual([]);
  });

  it("never trusts a client-supplied timestamp or source", async () => {
    const res = await POST(
      post({
        venueId: "venue-lrz4u2",
        drinkCategory: "beer",
        priceGbp: 5,
        submittedAt: 1,
        source: "sourced",
      }),
    );
    expect(res.status).toBe(201);
    const data = (await res.json()) as PriceBody;
    expect(data.price?.source).toBe("community");
    expect(data.price?.submittedAt).toBeGreaterThan(1);
  });

  it("rejects a price under the floor with a friendly message (400)", async () => {
    const res = await POST(
      post({ venueId: "route-floor", drinkCategory: "beer", priceGbp: 0.45 }),
    );
    expect(res.status).toBe(400);
    const data = (await res.json()) as PriceBody;
    expect(data.error).toContain("£4.50");
    // Nothing was stored - a bounced price never reaches the map.
    expect(await readCommunityPrices("route-floor")).toEqual([]);
  });

  it("rejects a price over the ceiling with a friendly message (400)", async () => {
    const res = await POST(
      post({ venueId: "route-ceiling", drinkCategory: "beer", priceGbp: 99 }),
    );
    expect(res.status).toBe(400);
    const data = (await res.json()) as PriceBody;
    expect(data.error).toContain(`£${COMMUNITY_PRICE_MAX_GBP}`);
  });

  it("rejects a missing venue, an unknown drink, and a malformed body (400)", async () => {
    expect((await POST(post({ drinkCategory: "beer", priceGbp: 4.2 }))).status).toBe(400);
    expect(
      (await POST(post({ venueId: "route-bad", drinkCategory: "mead", priceGbp: 4.2 }))).status,
    ).toBe(400);
    const malformed = new Request("http://localhost/api/price-submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    expect((await POST(malformed)).status).toBe(400);
  });

  it("rate-limits an account spraying prices at one venue (429)", async () => {
    for (let i = 0; i < 9; i += 1) {
      const res = await POST(
        post({ venueId: "venue-1f5ygjb", drinkCategory: "beer", priceGbp: 4 + i / 100 }),
      );
      expect(res.status, `submission ${i + 1}`).toBe(i < 8 ? 201 : 429);
      if (i === 8) {
        const data = (await res.json()) as PriceBody;
        expect(data.error).toContain("slow down");
      }
    }
  });

  it("rate-limits one actor across different venues after 30 submissions (429)", async () => {
    const venueIds = [...(await getVenueIndex()).values()]
      .filter((venue) => isPubVenueKind(venue.kind))
      .map((venue) => venue.id)
      .slice(0, 31);
    expect(venueIds).toHaveLength(31);

    for (const [index, venueId] of venueIds.entries()) {
      const res = await POST(post({ venueId, drinkCategory: "beer", priceGbp: 4.2 }));
      expect(res.status, `submission ${index + 1}`).toBe(index < 30 ? 201 : 429);
    }
  });

  it("rejects venue ids absent from the slim index without storing them", async () => {
    const venueId = "totally-fake-venue-xyz";
    const res = await POST(post({ venueId, drinkCategory: "beer", priceGbp: 4.2 }));

    expect(res.status).toBe(400);
    expect(await readCommunityPrices(venueId)).toEqual([]);
  });

  it("rejects non-pub anchor prices without storing them", async () => {
    const venueId = "bar-american-bar-savoy";
    const res = await POST(post({ venueId, drinkCategory: "beer", priceGbp: 8.5 }));

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toMatch(/Pick a venue from the map|unknown venue|not a pub/i);
    expect(await readCommunityPrices(venueId)).toEqual([]);
  });

  it("canonicalizes a legacy venue id before persistence", async () => {
    const res = await POST(
      post({ venueId: "legacy-price-pub", drinkCategory: "beer", priceGbp: 4.2 }),
    );

    expect(res.status).toBe(201);
    expect(await readCommunityPrices("legacy-price-pub")).toEqual([]);
    expect(await readCommunityPrices("venue-xjf3n0")).toHaveLength(1);
  });

  it("answers 503 (retryable), not 400, when the venue index is unavailable", async () => {
    venueIndexState.unavailable = true;
    const venueId = "venue-xjf3n0";
    const res = await POST(post({ venueId, drinkCategory: "beer", priceGbp: 4.2 }));

    expect(res.status).toBe(503);
    const data = (await res.json()) as PriceBody;
    expect(data.error).toContain("try again");
    // Nothing was stored while the membership check could not run.
    expect(await readCommunityPrices(venueId)).toEqual([]);
  });
});

describe("POST /api/price-submit measures the serving (F-2)", () => {
  it("stamps the paired Pint Drop with the measure the drinker picked", async () => {
    const res = await POST(
      post({
        venueId: "venue-xjf3n0",
        drinkCategory: "beer",
        priceGbp: 5.5,
        measure: "pint",
      }),
    );
    expect(res.status).toBe(201);
    expect(listVisiblePintDrops("venue-xjf3n0")).toMatchObject([
      { priceGbp: 5.5, measure: "pint" },
    ]);
  });

  it("reads an absent measure as a pint, so an older client is unchanged", async () => {
    const res = await POST(
      post({ venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 4.2 }),
    );
    expect(res.status).toBe(201);
    expect(listVisiblePintDrops("venue-xjf3n0")).toMatchObject([
      { priceGbp: 4.2, measure: "pint" },
    ]);
  });

  it("keeps a half OUT of the community price lane and stores it as a half", async () => {
    const res = await POST(
      post({
        venueId: "venue-xjf3n0",
        drinkCategory: "beer",
        priceGbp: 2.6,
        measure: "half",
      }),
    );
    expect(res.status).toBe(201);
    const data = (await res.json()) as PriceBody & { measure?: string };
    expect(data.ok).toBe(true);
    // No community price exists for a half: `community_prices` carries no
    // measure column, so its beer chip may only ever mean a pint.
    expect(data.price).toBeNull();
    expect(data.measure).toBe("half");
    expect(await readCommunityPrices("venue-xjf3n0")).toEqual([]);
    // The figure is kept, dated, on the pub's own drop list with its serving.
    expect(listVisiblePintDrops("venue-xjf3n0")).toMatchObject([
      { priceGbp: 2.6, measure: "half" },
    ]);
  });

  it("carries the free label an `other` measure was given", async () => {
    const res = await POST(
      post({
        venueId: "venue-xjf3n0",
        drinkCategory: "beer",
        priceGbp: 3.1,
        measure: "other",
        measureLabel: "Schooner",
      }),
    );
    expect(res.status).toBe(201);
    expect(listVisiblePintDrops("venue-xjf3n0")).toMatchObject([
      { priceGbp: 3.1, measure: "other", measureLabel: "Schooner" },
    ]);
  });

  it("refuses a half whose write failed, and writes no price behind it", async () => {
    oneTapState.forcedOutcome = {
      ok: false,
      kind: "storage",
      message: "Could not save your pint drop right now.",
    };
    const res = await POST(
      post({
        venueId: "venue-xjf3n0",
        drinkCategory: "beer",
        priceGbp: 2.6,
        measure: "half",
      }),
    );
    expect(res.status).toBe(503);
    expect(await readCommunityPrices("venue-xjf3n0")).toEqual([]);
    expect(listVisiblePintDrops("venue-xjf3n0")).toEqual([]);
  });

  it("asks nothing about a measure on a lane that pairs no Pint Drop", async () => {
    const res = await POST(
      post({
        venueId: "venue-xjf3n0",
        drinkCategory: "cocktail",
        priceGbp: 12,
        measure: "half",
      }),
    );
    expect(res.status).toBe(201);
    const data = (await res.json()) as PriceBody;
    expect(data.price?.priceGbp).toBe(12);
    expect(listVisiblePintDrops("venue-xjf3n0")).toEqual([]);
  });
});

// Captain 5 Nov 2026: every price at this door arrives with its bill, and the
// bill is read after the answer against the rows it names.
describe("POST /api/price-submit hands its bill to the bill check", () => {
  beforeEach(() => {
    billChecks.keyed = true;
    billChecks.schedule.mockClear();
    __resetBillChecks();
  });

  function scheduled(): Record<string, unknown>[] {
    return billChecks.schedule.mock.calls.map(([run]) => run as Record<string, unknown>);
  }

  it("keeps one drop, one bill check and a visible price for concurrent same-millisecond submissions", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-11-05T19:30:00.000Z"));
    const create = memoryPintDropStore.create;
    let arrivals = 0;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { release = resolve; });
    const createSpy = vi.spyOn(memoryPintDropStore, "create").mockImplementation(async (...args) => {
      arrivals += 1;
      if (arrivals === 2) release();
      await ready;
      return create(...args);
    });
    try {
      const body = { venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 5.5, measure: "pint" };
      const responses = await Promise.all([
        POST(post(body, jpegFile("first.jpg"))),
        POST(post(body, jpegFile("second.jpg"))),
      ]);
      expect(responses.map((response) => response.status)).toEqual([201, 201]);
      const answers = await Promise.all(responses.map((response) => response.json()));
      expect(answers.filter((answer) => answer.billCheck === "reading")).toHaveLength(1);
      const drops = listVisiblePintDrops(body.venueId);
      expect(drops).toHaveLength(1);
      expect(scheduled()).toHaveLength(1);
      expect(scheduled()[0]).toMatchObject({ pintDropId: defined(drops[0]).id });
      expect(await readCommunityPrices(body.venueId)).toMatchObject([{ priceGbp: 5.5 }]);
    } finally {
      createSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("keeps the creator's stored photos and community price after concurrent identical submissions", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-11-05T19:30:00.000Z"));
    const memoryCreate = memoryPintDropStore.create;
    const rows = new Map<string, Record<string, unknown>>();
    const objects = new Map<string, ArrayBuffer>();
    const uploads: string[] = [];
    const client = createClient("https://storage.test", "test-key", {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        if (url.pathname === "/rest/v1/rpc/create_one_tap_price_pair_atomic") {
          const args = await request.json();
          const row = args.p_drop;
          const result = await memoryCreate({
            id: row.id, venueId: row.venue_id, handle: row.handle,
            drink: row.drink, measure: row.measure, priceGbp: row.price_gbp,
            passedDownNote: row.passed_down_note, era: row.era,
            visibility: row.visibility, provenance: row.provenance, status: row.status,
            createdAt: row.created_at, authorityKey: row.authority_key,
          }, { pint: null, venue: null, receipt: null }, {
            communityPrice: { actor: args.p_actor, submittedAt: Date.parse(args.p_submitted_at) },
          });
          if (result.created) rows.set(result.id, { ...row, id: result.id });
          return Response.json({ status: "saved", created: result.created, price: result.communityPrice, drop: rows.get(result.id) });
        }
        if (url.pathname.startsWith("/storage/v1/object/sign/pint-drops/")) {
          return Response.json({ signedURL: `${url.pathname}?token=test` });
        }
        if (url.pathname.startsWith("/storage/v1/object/pint-drops/") && request.method === "POST") {
          const key = url.pathname.slice("/storage/v1/object/pint-drops/".length);
          const form = await request.formData();
          const file = defined([...form.values()].find((value): value is File => value instanceof File));
          const bytes = await file.arrayBuffer();
          uploads.push(key);
          if (objects.has(key)) return Response.json({ message: "The resource already exists" }, { status: 409 });
          objects.set(key, bytes);
          return Response.json({ Key: key });
        }
        if (url.pathname === "/storage/v1/object/pint-drops" && request.method === "DELETE") {
          const body = await request.json() as { prefixes: string[] };
          for (const key of body.prefixes) objects.delete(key);
          return Response.json([]);
        }
        throw new Error(`Unexpected storage request: ${request.method} ${url.pathname}`);
      } },
    });
    const adminSpy = vi.spyOn(supabase, "requireSupabaseAdmin").mockReturnValue(client);
    let arrivals = 0;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { release = resolve; });
    const createSpy = vi.spyOn(memoryPintDropStore, "create").mockImplementation(async (...args) => {
      arrivals += 1;
      if (arrivals === 2) release();
      await ready;
      return supabasePintDropStore.create(...args);
    });
    try {
      const body = { venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 5.5, measure: "pint" };
      const requests = await Promise.all(["red", "blue"].map(async (background) => {
        const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background } }).jpeg().toBuffer();
        const photo = new File([new Uint8Array(bytes)], `${background}.jpg`, { type: "image/jpeg" });
        const form = await post(body, photo).formData();
        form.set("pint_photo", photo);
        return new Request("http://localhost/api/price-submit", { method: "POST", body: form });
      }));
      const responses = await Promise.all(requests.map((request) => POST(request)));
      expect(responses.map((response) => response.status)).toEqual([201, 201]);
      expect(rows.size).toBe(1);
      expect(uploads).toHaveLength(4);
      expect(new Set(uploads).size).toBe(4);
      const stored = defined([...rows.values()][0]);
      expect(objects.size).toBe(2);
      expect(objects.has(String(stored.pint_photo_key))).toBe(true);
      expect(objects.has(String(stored.receipt_photo_key))).toBe(true);
      expect(scheduled()).toHaveLength(1);
      const run = defined(scheduled()[0]);
      expect(run.pintDropId).toBe(stored.id);
      const bill = run.photo as File;
      expect(["red.jpg", "blue.jpg"]).toContain(bill.name);
      const pixels = await sharp(Buffer.from(defined(objects.get(String(stored.receipt_photo_key))))).raw().toBuffer();
      expect(defined(pixels[0]) > defined(pixels[2])).toBe(bill.name === "red.jpg");
      expect(await readCommunityPrices(body.venueId)).toMatchObject([{ priceGbp: 5.5 }]);
    } finally {
      createSpy.mockRestore();
      adminSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("keeps different same-millisecond prices in separate drops without rollback", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-11-05T19:30:00.000Z"));
    const create = memoryPintDropStore.create;
    let arrivals = 0;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { release = resolve; });
    const createSpy = vi.spyOn(memoryPintDropStore, "create").mockImplementation(async (...args) => {
      arrivals += 1;
      if (arrivals === 2) release();
      await ready;
      return create(...args);
    });
    try {
      const body = { venueId: "venue-xjf3n0", drinkCategory: "beer", measure: "pint" };
      const responses = await Promise.all([5.5, 6.5].map((priceGbp) => POST(post({ ...body, priceGbp }))));
      expect(responses.map((response) => response.status)).toEqual([201, 201]);
      const drops = listVisiblePintDrops(body.venueId);
      expect(drops).toHaveLength(2);
      expect(new Set(drops.map((drop) => drop.id)).size).toBe(2);
      expect(drops.map((drop) => drop.priceGbp).sort()).toEqual([5.5, 6.5]);
      expect(scheduled()).toHaveLength(2);
      for (const run of scheduled()) {
        expect(drops.find((drop) => drop.id === run.pintDropId)?.priceGbp).toBe(run.priceGbp);
      }
      const prices = await readCommunityPrices(body.venueId);
      expect(prices).toHaveLength(1);
      expect([5.5, 6.5]).toContain(defined(prices[0]).priceGbp);
    } finally {
      createSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("names the community price AND its paired Pint Drop on a pint of beer", async () => {
    const res = await POST(post({ venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 5.5 }));
    expect(res.status).toBe(201);
    const data = (await res.json()) as { billCheck?: string; price?: { id?: string } };
    expect(data.billCheck).toBe("reading");
    const [drop] = listVisiblePintDrops("venue-xjf3n0");
    expect(drop?.priceEvidence).toBe("unchecked");
    expect(scheduled()).toEqual([
      expect.objectContaining({
        venueId: "venue-xjf3n0",
        priceGbp: 5.5,
        drink: "Beer",
        measure: "pint",
        communityPriceSubmittedAt: expect.any(Number),
        communityPriceId: data.price?.id,
        pintDropId: drop?.id,
        photo: expect.any(File),
      }),
    ]);
  });

  it("names the drop alone on a half, which writes no community price", async () => {
    const res = await POST(
      post({ venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 2.6, measure: "half" }),
    );
    expect(res.status).toBe(201);
    expect(((await res.json()) as { billCheck?: string }).billCheck).toBe("reading");
    const [run] = scheduled();
    expect(run).toMatchObject({ priceGbp: 2.6, drink: "Beer", measure: "half", pintDropId: listVisiblePintDrops("venue-xjf3n0")[0]?.id });
    expect(run).not.toHaveProperty("communityPriceId");
  });

  it("names the community price alone on a drink that pairs no Pint Drop", async () => {
    const res = await POST(post({ venueId: "venue-xjf3n0", drinkCategory: "cocktail", priceGbp: 12 }));
    expect(res.status).toBe(201);
    const data = (await res.json()) as { billCheck?: string; price?: { id?: string } };
    expect(data.billCheck).toBe("reading");
    const [run] = scheduled();
    expect(run).toMatchObject({ priceGbp: 12, communityPriceId: data.price?.id });
    expect(run).not.toHaveProperty("pintDropId");
  });

  it.each([["beer", 5.5], ["beer", 7.5], ["cocktail", 5.5], ["cocktail", 7.5]] as const)("does not bind the new bill to a newer community %s observation at £%s", async (drinkCategory, newerPrice) => {
    const body = { venueId: "venue-xjf3n0", drinkCategory, priceGbp: 5.5 };
    const contributor = await resolveContributionIdentity(post(body));
    if (!contributor.ok) throw new Error("Contributor was not authorised");
    const newer = await memoryCommunityPriceStore.submit({
      ...body,
      priceGbp: newerPrice,
      actor: contributor.actor,
      contributorHandle: contributor.handle,
    }, Date.now() + 60_000);
    expect(newer.price?.priceGbp).toBe(newerPrice);
    const response = await POST(post(body));
    expect(response.status).toBe(drinkCategory === "beer" ? 503 : 201);
    expect(await readCommunityPrices(body.venueId)).toEqual([expect.objectContaining({ priceGbp: newerPrice })]);
    expect(billChecks.schedule).not.toHaveBeenCalled();
    expect(listVisiblePintDrops(body.venueId)).toEqual([]);
  });

  it("reads nothing, and says nothing about reading, on a keyless deployment", async () => {
    billChecks.keyed = false;
    const res = await POST(post({ venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 5.5 }));
    expect(res.status).toBe(201);
    expect(await res.json()).not.toHaveProperty("billCheck");
    expect(billChecks.schedule).not.toHaveBeenCalled();
  });

  it("reads nothing when the paired drop did not land", async () => {
    oneTapState.forcedOutcome = { ok: false, kind: "storage", message: "Could not save your pint drop right now." };
    const res = await POST(post({ venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 5.5 }));
    expect(res.status).toBe(503);
    expect(billChecks.schedule).not.toHaveBeenCalled();
  });

  it.each(["pint", "half"])("reuses a bill-free %s drop only when no community observation is needed", async (measure) => {
    const { POST: postDrop } = await import("@/app/api/pint-drops/route");
    const form = new FormData();
    form.set("venueId", "venue-xjf3n0");
    form.set("drink", "Beer");
    form.set("handle", "default_contributor");
    form.set("measure", measure);
    form.set("priceGbp", "5.50");
    const prior = await postDrop(new Request("http://localhost/api/pint-drops", { method: "POST", body: form }));
    expect(prior.status).toBe(201);
    billChecks.schedule.mockClear();
    expect((await POST(post({ venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 5.5, measure }))).status).toBe(201);
    expect(billChecks.schedule).toHaveBeenCalledTimes(measure === "pint" ? 1 : 0);
    expect(listVisiblePintDrops("venue-xjf3n0")).toHaveLength(measure === "pint" ? 2 : 1);
  });

  it.each([
    { measure: "pint", elapsed: 1_000 },
    { measure: "pint", elapsed: 6_000 },
    { measure: "half", elapsed: 1_000 },
    { measure: "other", elapsed: 1_000 },
  ])("keeps the original observation, check and photo on a $measure repeat after $elapsed ms", async ({ measure, elapsed }) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-05T19:30:00.000Z"));
    try {
      const body = { venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 5.5, measure, measureLabel: "330ml" };
      const first = await POST(post(body, jpegFile("original.jpg")));
      expect(first.status).toBe(201);
      const firstBody = (await first.json()) as PriceBody;
      const [run] = billChecks.schedule.mock.calls[0] as [BillCheckRun];
      expect(run.measure).toBe(measure);
      if (measure === "other") expect(run.measureLabel).toBe("330ml");
      const stored = listVisiblePintDrops("venue-xjf3n0")[0] as PersistableDrop;
      stored.receiptPhotoKey = `${stored.venueId}/${stored.id}/receipt.jpg`;
      const originalPhotoKey = stored.receiptPhotoKey;
      const check = await memoryBillCheckStore.record({
        pintDropId: run.pintDropId,
        communityPriceId: run.communityPriceId,
        communityPriceSubmittedAt: run.communityPriceSubmittedAt,
        billHash: createHash("sha256").update(Buffer.from(await run.photo.arrayBuffer())).digest("hex"),
        venueId: run.venueId,
        priceGbp: run.priceGbp,
        result: "mismatch",
        lines: [{ name: "Beer", priceGbp: 6.5 }],
      });
      const replacement = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9, 1])], "replacement.jpg", { type: "image/jpeg" });
      vi.setSystemTime(Date.parse("2026-11-05T19:30:00.000Z") + elapsed);
      const again = await POST(post(body, replacement));
      expect(again.status).toBe(201);
      const againBody = (await again.json()) as PriceBody;
      expect(againBody).not.toHaveProperty("billCheck");
      expect(againBody.price?.submittedAt).toBe(firstBody.price?.submittedAt);
      expect(billChecks.schedule).toHaveBeenCalledTimes(1);
      expect(run.photo.name).toBe("original.jpg");
      expect(listVisiblePintDrops("venue-xjf3n0")).toHaveLength(1);
      expect((listVisiblePintDrops("venue-xjf3n0")[0] as PersistableDrop).receiptPhotoKey).toBe(originalPhotoKey);
      expect(await memoryBillCheckStore.listMismatchesForReview()).toEqual([check]);
      expect(await readCommunityPrices(body.venueId)).toEqual(measure === "pint" ? [
        expect.objectContaining({ priceGbp: 5.5, submittedAt: Date.parse("2026-11-05T19:30:00.000Z") }),
      ] : []);
      const hidden = await moderateBillCheck(new Request("http://localhost/api/admin/bill-checks", {
        method: "POST",
        body: JSON.stringify({ id: check.id, decision: "hidden" }),
      }));
      expect(hidden.status).toBe(200);
      expect(listVisiblePintDrops(body.venueId)).toEqual([]);
      expect(await readCommunityPrices(body.venueId)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([0, 86_400_000])("reads a new bill beside a direct drop and a community observation aged %s ms", async (age) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const startedAt = Date.parse("2026-11-05T19:30:00.000Z");
    vi.setSystemTime(startedAt);
    try {
      const body = { venueId: "venue-xjf3n0", drinkCategory: "beer" as const, priceGbp: 5.5, measure: "pint" };
      const contributor = await resolveContributionIdentity(post(body));
      if (!contributor.ok) throw new Error("Contributor was not authorised");
      await memoryCommunityPriceStore.submit({
        ...body,
        actor: contributor.actor,
        contributorHandle: contributor.handle,
      }, startedAt - age);
      const { POST: postDrop } = await import("@/app/api/pint-drops/route");
      const form = new FormData();
      form.set("venueId", body.venueId);
      form.set("drink", "Beer");
      form.set("handle", contributor.handle);
      form.set("measure", "pint");
      form.set("priceGbp", "5.50");
      expect((await postDrop(new Request("http://localhost/api/pint-drops", { method: "POST", body: form }))).status).toBe(201);
      const direct = defined(listVisiblePintDrops(body.venueId)[0]);
      vi.setSystemTime(startedAt + 1_000);
      const response = await POST(post(body, jpegFile("new-bill.jpg")));
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ billCheck: "reading", price: { submittedAt: startedAt + 1_000 } });
      expect(listVisiblePintDrops(body.venueId)).toHaveLength(2);
      expect(listVisiblePintDrops(body.venueId)).toContainEqual(direct);
      expect(scheduled()).toHaveLength(1);
      const run = defined(scheduled()[0]);
      expect(run).toMatchObject({ communityPriceSubmittedAt: startedAt + 1_000, photo: expect.objectContaining({ name: "new-bill.jpg" }) });
      expect(run.pintDropId).not.toBe(direct.id);
      expect(listVisiblePintDrops(body.venueId).some((drop) => drop.id === run.pintDropId)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the original bill check after a same-millisecond five, six, five replay", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse("2026-11-05T19:30:00.000Z"));
    try {
      const body = { venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 5, measure: "pint" };
      expect((await POST(post(body, jpegFile("first.jpg")))).status).toBe(201);
      expect((await POST(post({ ...body, priceGbp: 6 }, jpegFile("correction.jpg")))).status).toBe(201);
      const originalChecks = [...scheduled()];
      expect(originalChecks).toHaveLength(2);
      const originalDrops = structuredClone(listVisiblePintDrops(body.venueId));
      const replay = await POST(post(body, jpegFile("retry.jpg")));
      expect(replay.status).toBe(201);
      const result = await replay.json();
      expect(result).not.toHaveProperty("billCheck");
      expect(result).toMatchObject({ price: { priceGbp: 5, submittedAt: Date.parse("2026-11-05T19:30:00.000Z") } });
      expect(scheduled()).toEqual(originalChecks);
      expect(listVisiblePintDrops(body.venueId)).toEqual(originalDrops);
      expect(await readCommunityPrices(body.venueId)).toMatchObject([{ priceGbp: 6 }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the replay date when another reporter has a newer matching figure", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const startedAt = Date.parse("2026-11-05T19:30:00.000Z");
    vi.setSystemTime(startedAt);
    try {
      const body = { venueId: "venue-xjf3n0", drinkCategory: "beer" as const, priceGbp: 5, measure: "pint" };
      expect((await POST(post(body))).status).toBe(201);
      await memoryCommunityPriceStore.submit({ ...body, actor: "profile:another", contributorHandle: "another" }, startedAt + 500);
      vi.setSystemTime(startedAt + 1_000);
      const response = await POST(post(body));
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ price: { priceGbp: 5, submittedAt: startedAt } });
      expect(await readCommunityPrices(body.venueId)).toMatchObject([{ priceGbp: 5, submittedAt: startedAt + 500 }]);
      expect(listVisiblePintDrops(body.venueId)).toHaveLength(1);
      expect(scheduled()).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("checks a fresh bill after A then B then A and hides only the checked submission", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const startedAt = Date.parse("2026-11-05T19:30:00.000Z");
    vi.setSystemTime(startedAt);
    try {
      const body = { venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 5.5, measure: "pint" };
      expect((await POST(post(body, jpegFile("first.jpg")))).status).toBe(201);
      vi.setSystemTime(startedAt + 1_000);
      expect((await POST(post({ ...body, priceGbp: 6.5 }, jpegFile("correction.jpg")))).status).toBe(201);
      vi.setSystemTime(startedAt + 2_000);
      const response = await POST(post(body, jpegFile("latest.jpg")));
      expect(response.status).toBe(201);
      expect(((await response.json()) as PriceBody).price?.submittedAt).toBe(startedAt + 2_000);
      expect(scheduled()).toHaveLength(3);
      const runs = billChecks.schedule.mock.calls.map(([run]) => run as BillCheckRun);
      const first = defined(runs[0]);
      const correction = defined(runs[1]);
      const latest = defined(runs[2]);
      expect(new Set([first.pintDropId, correction.pintDropId, latest.pintDropId]).size).toBe(3);
      expect(latest.photo.name).toBe("latest.jpg");
      expect(latest.communityPriceSubmittedAt).toBe(startedAt + 2_000);
      expect(listVisiblePintDrops(body.venueId)).toHaveLength(3);
      const earlierDrops = listVisiblePintDrops(body.venueId).filter((drop) => drop.id !== latest.pintDropId)
        .map((drop) => structuredClone(drop));
      vi.setSystemTime(startedAt + 3_000);
      const retry = await POST(post(body, jpegFile("retry.jpg")));
      expect(retry.status).toBe(201);
      expect(await retry.json()).not.toHaveProperty("billCheck");
      expect(scheduled()).toHaveLength(3);
      expect(listVisiblePintDrops(body.venueId)).toHaveLength(3);
      const check = await memoryBillCheckStore.record({
        pintDropId: latest.pintDropId,
        communityPriceId: latest.communityPriceId,
        communityPriceSubmittedAt: latest.communityPriceSubmittedAt,
        billHash: createHash("sha256").update(Buffer.from(await latest.photo.arrayBuffer())).digest("hex"),
        venueId: latest.venueId,
        priceGbp: latest.priceGbp,
        result: "mismatch",
        lines: [{ name: "Beer", priceGbp: 6.5 }],
      });
      const hidden = await moderateBillCheck(new Request("http://localhost/api/admin/bill-checks", {
        method: "POST",
        body: JSON.stringify({ id: check.id, decision: "hidden" }),
      }));
      expect(hidden.status).toBe(200);
      expect(listVisiblePintDrops(body.venueId).some((drop) => drop.id === latest.pintDropId)).toBe(false);
      expect(listVisiblePintDrops(body.venueId)).toEqual(earlierDrops);
      expect(await readCommunityPrices(body.venueId)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    { priceGbp: 6.5, elapsed: 1_000 },
    { priceGbp: 5.5, elapsed: 6_001 },
  ])("records a new observation for £$priceGbp after $elapsed ms", async ({ priceGbp, elapsed }) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const startedAt = Date.parse("2026-11-05T19:30:00.000Z");
    vi.setSystemTime(startedAt);
    try {
      const body = { venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 5.5, measure: "pint" };
      expect((await POST(post(body))).status).toBe(201);
      vi.setSystemTime(startedAt + elapsed);
      const response = await POST(post({ ...body, priceGbp }));
      expect(response.status).toBe(201);
      expect(((await response.json()) as PriceBody).price).toMatchObject({
        priceGbp,
        submittedAt: startedAt + elapsed,
      });
      expect(scheduled()).toHaveLength(2);
      expect(scheduled()[1]).toMatchObject({ communityPriceSubmittedAt: startedAt + elapsed });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("POST /api/price-submit venue signals", () => {
  function postSignal(
    body: Record<string, unknown>,
    forwardedFor = "203.0.113.10",
  ): Request {
    return new Request("http://localhost/api/price-submit", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": forwardedFor,
      },
      body: JSON.stringify({ kind: "venue-signal", ...body }),
    });
  }

  it("records a signal through the existing route with server metadata", async () => {
    const response = await POST(
      postSignal({
        venueId: "venue-xjf3n0",
        signalKey: "character",
        signalValue: "rough",
        submittedAt: 1,
        corroborations: 99,
        source: "editorial",
      }),
    );
    expect(response.status).toBe(201);
    const body = (await response.json()) as PriceBody;
    expect(body.ok).toBe(true);
    expect(body.trustReconciliation).toBeUndefined();
    expect(trustSyncState.calls).toBe(0);
    expect(body.signal).toMatchObject({
      venueId: "venue-xjf3n0",
      signalKey: "character",
      signalValue: "rough",
      source: "community",
      corroborations: 1,
    });
    expect(body.signal!.submittedAt).toBeGreaterThan(1);
  });

  it("rejects a value belonging to another signal question", async () => {
    const response = await POST(
      postSignal({
        venueId: "venue-xjf3n0",
        signalKey: "character",
        signalValue: "step-free",
      }),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Pick what you noticed.");
  });

  it("needs two independent actors before the response is corroborated", async () => {
    const submission = {
      venueId: "venue-xjf3n0",
      signalKey: "step-free-venue",
      signalValue: "step-free",
    };
    const first = (await (
      await POST(postSignal(submission, "203.0.113.11"))
    ).json()) as PriceBody;
    await authorizeContributor("user-signal-second", "signal_second");
    const second = (await (
      await POST(postSignal(submission, "203.0.113.12"))
    ).json()) as PriceBody;

    expect(first.signal?.corroborations).toBe(1);
    expect(second.signal?.corroborations).toBe(2);
    expect(second.signal?.establishedCandidate?.signalValue).toBe("step-free");
  });

  it("shares the existing per-venue write budget", async () => {
    for (let index = 0; index < 9; index += 1) {
      const response = await POST(
        postSignal({
          venueId: "venue-1f5ygjb",
          signalKey: "character",
          signalValue: index % 2 === 0 ? "rough" : "posh",
        }),
      );
      expect(response.status, `submission ${index + 1}`).toBe(
        index < 8 ? 201 : 429,
      );
    }
  });
});

// UK base pubs live outside the curated venue index by design, but they ARE a
// submission target ("No price yet - be the first"). The route checks their
// ids against the committed base shard pack (lib/ukBaseIndex.ts) instead —
// membership somewhere real, never shape alone.
describe("POST /api/price-submit UK base pubs", () => {
  async function realBaseId(): Promise<string> {
    const result = await getUkBaseIdIndex();
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw new Error("base index unavailable");
    const first = result.ids.values().next().value;
    expect(typeof first).toBe("string");
    return first as string;
  }

  it("accepts a submission for a committed base pub (201) stamped community", async () => {
    const venueId = await realBaseId();
    const res = await POST(post({ venueId, drinkCategory: "beer", priceGbp: 4.2 }));
    expect(res.status).toBe(201);
    const data = (await res.json()) as PriceBody;
    expect(data.ok).toBe(true);
    expect(data.price?.source).toBe("community");
  });

  it("accepts a base pub while the unrelated curated index is unavailable", async () => {
    venueIndexState.unavailable = true;
    const venueId = await realBaseId();

    const res = await POST(post({ venueId, drinkCategory: "beer", priceGbp: 4.2 }));

    expect(res.status).toBe(201);
  });

  it("rejects a well-formed but non-existent venue-uk id (400) without storing", async () => {
    const venueId = `${UK_BASE_ID_PREFIX}n0000000000`;
    const res = await POST(post({ venueId, drinkCategory: "beer", priceGbp: 4.2 }));
    expect(res.status).toBe(400);
    const data = (await res.json()) as PriceBody;
    expect(data.error).toContain("Pick a venue");
    expect(await readCommunityPrices(venueId)).toEqual([]);
  });

  it("answers 503 (retryable) for a base id when the base index is unavailable", async () => {
    ukBaseIndexState.unavailable = true;
    const venueId = `${UK_BASE_ID_PREFIX}n266819667`;
    const res = await POST(post({ venueId, drinkCategory: "beer", priceGbp: 4.2 }));
    expect(res.status).toBe(503);
    expect(await readCommunityPrices(venueId)).toEqual([]);
  });

  it("still rejects a curated-shaped id absent from the slim index (400), untouched by the base branch", async () => {
    const venueId = "totally-fake-venue-xyz";
    const res = await POST(post({ venueId, drinkCategory: "beer", priceGbp: 4.2 }));
    expect(res.status).toBe(400);
    expect(await readCommunityPrices(venueId)).toEqual([]);
  });
});

describe("GET /api/price-submit", () => {
  it("distinguishes complete absence, an old public price and an unknown venue in the shared read", async () => {
    const venueId = "venue-60y3sa";
    const query = `?scope=public-price-presence&venueId=${venueId}&venueId=venue-not-in-index`;
    const empty = await GET(get(query));
    expect(await empty.json()).toEqual({ presence: { [venueId]: "absent", "venue-not-in-index": "unknown" } });
    addPintDrop({ id: "old-public-price", venueId, handle: "drinker", drink: "Lager", priceGbp: 5,
      passedDownNote: "", era: "", provenance: "contributor", status: "visible", createdAt: "2020-01-01T00:00:00Z" });
    const priced = await GET(get(query));
    expect(await priced.json()).toEqual({ presence: { [venueId]: "present", "venue-not-in-index": "unknown" } });
    expect(priced.headers.get("cache-control")).toContain("no-store");
  });

  it("returns provisional visibility only for requested base ids", async () => {
    const result = await getUkBaseIdIndex();
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw new Error("base index unavailable");
    const [marked, empty] = [...result.ids].slice(0, 2);
    expect(marked).toBeTruthy();
    expect(empty).toBeTruthy();
    await POST(
      post({ venueId: marked, drinkCategory: "beer", priceGbp: 4.2 }),
    );

    const response = await GET(
      get(
        `?scope=provisional-base&venueId=${encodeURIComponent(defined(marked))}&venueId=${encodeURIComponent(defined(empty))}`,
      ),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      venueIds: string[];
      degraded?: boolean;
    };
    expect(body).toEqual({ venueIds: [marked] });
    expect(JSON.stringify(body)).not.toContain("priceGbp");
  });

  it("budgets the provisional base read like the paths that write (429)", async () => {
    // The one unauthenticated read here that pages the store per request, and
    // answers no-store so nothing is shared between callers. It gets the same
    // per-actor plumbing every mutating branch on this route uses.
    let limited: Response | null = null;
    for (let index = 0; index < 200 && limited === null; index += 1) {
      const response = await GET(
        get(`?scope=provisional-base&venueId=venue-uk-n${index}`),
      );
      if (response.status === 429) limited = response;
      else expect(response.status, `read ${index + 1}`).toBe(200);
    }
    expect(limited).not.toBeNull();
    if (!limited) throw new Error("budget never refused a read");
    // And it NAMES the window. The durable limiter records a hit even when it
    // refuses one, so a client left to guess retries into its own lockout.
    const retryAfter = Number(limited.headers.get("Retry-After"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(300);
    expect(((await limited.json()) as { error: string }).error).toContain(
      "slow down",
    );
  });

  it("rejects curated ids and an over-limit provisional base request", async () => {
    expect(
      (
        await GET(
          get("?scope=provisional-base&venueId=venue-xjf3n0"),
        )
      ).status,
    ).toBe(400);

    const query = Array.from(
      { length: MAX_PROVISIONAL_BASE_VENUE_IDS + 1 },
      (_, index) => `venueId=venue-uk-n${index}`,
    ).join("&");
    expect(
      (await GET(get(`?scope=provisional-base&${query}`))).status,
    ).toBe(400);
  });

  it("records soft-drink, alcohol-free and coffee on the same venue", async () => {
    const venueId = "venue-xjf3n0";
    for (const entry of [
      { drinkCategory: "soft-drink", priceGbp: 2.8 },
      { drinkCategory: "alcohol-free", priceGbp: 4.6 },
      { drinkCategory: "coffee", priceGbp: 2.5 },
    ] as const) {
      const res = await POST(post({ venueId, ...entry }));
      expect(res.status, entry.drinkCategory).toBe(201);
      const data = (await res.json()) as PriceBody;
      expect(data.ok).toBe(true);
      expect(data.price).toMatchObject({
        venueId,
        drinkCategory: entry.drinkCategory,
        priceGbp: entry.priceGbp,
        source: "community",
      });
    }

    const prices = await readCommunityPrices(venueId);
    expect(
      prices.map((row) => row.drinkCategory).sort(),
    ).toEqual(["alcohol-free", "coffee", "soft-drink"]);
    expect(prices.find((row) => row.drinkCategory === "coffee")?.priceGbp).toBe(
      2.5,
    );

    // Pint Drops are a pint-only surface (pin colour, cheapest-pint buckets,
    // the Confirmed standing, the Pint Index). None of these non-beer
    // submissions may pair into it.
    expect(listVisiblePintDrops(venueId)).toHaveLength(0);
  });

  it("returns the no-alcohol category index without beer rows", async () => {
    const venueId = "venue-xjf3n0";
    await POST(post({
      venueId,
      drinkCategory: "soft-drink",
      priceGbp: 3.2,
    }));
    await POST(post({
      venueId,
      drinkCategory: "beer",
      priceGbp: 6.2,
    }));

    const response = await GET(get("?lens=no-alcohol"));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      prices: Array<{ venueId: string; drinkCategory: string }>;
      degraded?: boolean;
      truncated?: boolean;
    };
    expect(body.prices).toEqual([
      expect.objectContaining({ venueId, drinkCategory: "soft-drink" }),
    ]);
    expect(body.truncated).toBe(false);
    expect(JSON.stringify(body)).not.toContain("actor");
  });

  it("returns only the requested drink category across venues", async () => {
    const venueId = "venue-xjf3n0";
    await POST(post({ venueId, drinkCategory: "whisky", priceGbp: 6 }));
    await POST(post({ venueId, drinkCategory: "wine", priceGbp: 8 }));

    const response = await GET(get("?drinkCategory=whisky"));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      prices: Array<{ venueId: string; drinkCategory: string }>;
      truncated?: boolean;
    };
    expect(body.prices).toEqual([
      expect.objectContaining({ venueId, drinkCategory: "whisky" }),
    ]);
    expect(body.truncated).toBe(false);
  });

  it("reads back the freshest community price per drink category", async () => {
    const venueId = "venue-3h52h";
    await POST(post({ venueId, drinkCategory: "beer", priceGbp: 4.2 }));
    await POST(post({ venueId, drinkCategory: "wine", priceGbp: 8.5 }));

    const res = await GET(get(`?venueId=${venueId}`));
    expect(res.status).toBe(200);
    const data = (await res.json()) as { prices: Array<{ drinkCategory: string }> };
    expect(data.prices.map((row) => row.drinkCategory).sort()).toEqual(["beer", "wine"]);
    expect(data).not.toHaveProperty("degraded");
  });

  it("refuses a non-beer price whose bill is not a photo, and writes nothing", async () => {
    // Only a beer price pairs a Pint Drop, whose upload sniffs the bytes. A
    // wine price used to take any non-empty file as its bill.
    const venueId = "venue-1f5ygjb";
    const send = (receipt: File) => {
      const form = new FormData();
      form.set("venueId", venueId);
      form.set("drinkCategory", "wine");
      form.set("priceGbp", "8");
      form.set("receipt_photo", receipt);
      return POST(new Request("http://localhost/api/price-submit", { method: "POST", body: form }));
    };

    const mislabelled = await send(new File([new Uint8Array([0x78])], "bill.jpg", { type: "image/jpeg" }));
    expect(mislabelled.status).toBe(400);
    expect(await mislabelled.json()).toMatchObject({ code: "INVALID_REQUEST" });
    const notAnImage = await send(new File(["receipt"], "bill.txt", { type: "text/plain" }));
    expect(notAnImage.status).toBe(400);

    const read = await GET(get(`?venueId=${venueId}`));
    const data = (await read.json()) as { prices: Array<{ drinkCategory: string }> };
    expect(data.prices.filter((row) => row.drinkCategory === "wine")).toEqual([]);

    expect((await send(jpegFile("bill.jpg"))).status).toBe(201);
  });

  it("reads venue signals beside prices from the same route", async () => {
    await POST(
      post({
        kind: "venue-signal",
        venueId: "venue-xjf3n0",
        signalKey: "people-eating",
        signalValue: "eating",
      }),
    );

    const response = await GET(get("?venueId=venue-xjf3n0"));
    expect(response.status).toBe(200);
    const body = (await response.json()) as PriceBody;
    expect(body.signals).toEqual([
      expect.objectContaining({
        venueId: "venue-xjf3n0",
        signalKey: "people-eating",
        signalValue: "eating",
        source: "community",
        corroborations: 1,
      }),
    ]);
    // The id rides along so a wrong answer has a flag handle, the same way a
    // wrong figure does. Hiding it stays a moderator's call.
    expect(body.signals?.[0]?.id).toBeTruthy();
  });

  it("takes a reader's flag on a venue signal, and hides nothing", async () => {
    await POST(
      post({
        kind: "venue-signal",
        venueId: "venue-xjf3n0",
        signalKey: "step-free-venue",
        signalValue: "step-free",
      }),
    );
    const listed = (await (
      await GET(get("?venueId=venue-xjf3n0"))
    ).json()) as PriceBody;
    const id = listed.signals?.[0]?.id;
    expect(id).toBeTruthy();

    const flagged = await POST(post({ action: "report", id, reason: "wrong" }));
    expect(flagged.status).toBe(200);

    const after = (await (
      await GET(get("?venueId=venue-xjf3n0"))
    ).json()) as PriceBody;
    expect(after.signals).toHaveLength(1);
  });

  it("reads a legacy venue id from its canonical storage key", async () => {
    await POST(
      post({ venueId: "legacy-price-pub", drinkCategory: "beer", priceGbp: 4.2 }),
    );

    const res = await GET(get("?venueId=legacy-price-pub"));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      prices: [{ drinkCategory: "beer", priceGbp: 4.2 }],
    });
  });

  it("is honest-empty when canonical venue data is unavailable", async () => {
    await POST(
      post({ venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 4.2 }),
    );
    venueIndexState.unavailable = true;

    const res = await GET(get("?venueId=venue-xjf3n0"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ prices: [] });
  });

  it("is honest-empty (200) for a missing or unknown venue, never a 500", async () => {
    expect((await GET(get(""))).status).toBe(200);
    expect(await (await GET(get(""))).json()).toEqual({ prices: [] });
    expect(await (await GET(get("?venueId=nobody-here"))).json()).toEqual({ prices: [] });
  });

  it("adds a degraded signal without changing the fail-soft prices payload", async () => {
    readBackState.statusOverride = { prices: [], degraded: true };

    const res = await GET(get("?venueId=venue-3h52h"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      prices: [],
      signals: [],
      degraded: true,
    });
  });
});

// The corroboration count the POST answers with is what promotes a submission
// from the pub's sheet onto the map, so the route has to state it - and has to
// derive it, never accept it. Identity here is the authenticated profile id, so
// changing IP cannot manufacture another voice.
describe("POST /api/price-submit corroboration", () => {
  async function submitAs(account: string, body: unknown): Promise<Response> {
    await authorizeContributor(`user-${account}`, `handle_${account}`);
    return POST(post(body));
  }

  async function priceOf(res: Response) {
    expect(res.status).toBe(201);
    return ((await res.json()) as PriceBody).price;
  }

  // A REAL venue id per case: the route checks slim-index membership before
  // anything else, so a made-up id would 400 and never exercise the count.
  // Drawn from the far end of the index so these can never collide with the
  // cross-venue rate-limit case above, which consumes the first 31 ids.
  async function realVenueId(offset: number): Promise<string> {
    const ids = [...(await getVenueIndex()).values()]
      .filter((venue) => isPubVenueKind(venue.kind))
      .map((venue) => venue.id);
    expect(ids.length).toBeGreaterThan(31 + offset);
    return defined(ids[ids.length - 1 - offset]);
  }

  it("answers a first report with one voice - the tap landed, the map did not move", async () => {
    const venueId = await realVenueId(0);
    const price = await priceOf(
      await submitAs("one_a", { venueId, drinkCategory: "beer", priceGbp: 4.2 }),
    );
    expect(price?.corroborations).toBe(1);
  });

  it("answers the second independent agreeing report with two", async () => {
    const venueId = await realVenueId(1);
    await submitAs("two_a", { venueId, drinkCategory: "beer", priceGbp: 4.2 });
    const price = await priceOf(
      await submitAs("two_b", { venueId, drinkCategory: "beer", priceGbp: 4.5 }),
    );
    // The response is the submitter's own figure, now backed by two accounts.
    expect(price?.priceGbp).toBe(4.5);
    expect(price?.corroborations).toBe(2);
    expect(await readPriceTrustImpact("user-two_a")).toEqual({
      status: "ready",
      observationsLogged: 1,
      pricesTrustedNow: 1,
      lifetimeTrustUnlocks: 1,
    });
    expect(await readPriceTrustImpact("user-two_b")).toMatchObject({
      lifetimeTrustUnlocks: 1,
    });
  });

  it("does not credit a third agreeing report with a new unlock", async () => {
    const venueId = await realVenueId(6);
    await submitAs("late_a", { venueId, drinkCategory: "beer", priceGbp: 4.2 });
    await submitAs("late_b", { venueId, drinkCategory: "beer", priceGbp: 4.2 });
    await submitAs("late_c", { venueId, drinkCategory: "beer", priceGbp: 4.3 });
    expect(await readPriceTrustImpact("user-late_c")).toEqual({
      status: "ready",
      observationsLogged: 1,
      pricesTrustedNow: 0,
      lifetimeTrustUnlocks: 0,
    });
    expect(await readPriceTrustImpact("user-late_a")).toMatchObject({
      lifetimeTrustUnlocks: 1,
    });
  });

  it("keeps one voice when the same account logs again", async () => {
    const venueId = await realVenueId(2);
    await submitAs("three_a", { venueId, drinkCategory: "beer", priceGbp: 4.2 });
    const price = await priceOf(
      await submitAs("three_a", { venueId, drinkCategory: "beer", priceGbp: 4.3 }),
    );
    expect(price?.corroborations).toBe(1);
  });

  it("keeps one voice when a second contributor contradicts rather than agrees", async () => {
    const venueId = await realVenueId(3);
    await submitAs("four_a", { venueId, drinkCategory: "beer", priceGbp: 4.2 });
    const price = await priceOf(
      await submitAs("four_b", { venueId, drinkCategory: "beer", priceGbp: 7.5 }),
    );
    expect(price?.corroborations).toBe(1);
  });

  it("refuses a client-supplied corroboration count outright", async () => {
    const venueId = await realVenueId(4);
    const price = await priceOf(
      await POST(
        post({
          venueId,
          drinkCategory: "beer",
          priceGbp: 4.2,
          corroborations: 99,
        }),
      ),
    );
    // A body that could set this could repaint the map from one account, which
    // is exactly the hole the threshold closes.
    expect(price?.corroborations).toBe(1);
  });

  it("states the count on the read path too, so a reload agrees with the tap", async () => {
    const venueId = await realVenueId(5);
    await submitAs("seven_a", { venueId, drinkCategory: "beer", priceGbp: 4.2 });
    await submitAs("seven_b", { venueId, drinkCategory: "beer", priceGbp: 4.2 });

    const data = (await (await GET(get(`?venueId=${venueId}`))).json()) as {
      prices: Array<{ corroborations?: number }>;
    };
    expect(data.prices[0]?.corroborations).toBe(2);
  });

  it("keeps the corroborated figure when a third contributor disagrees", async () => {
    // Contributors A and B agree on £4.20; C logs a fresh £9.00.
    const venueId = await realVenueId(6);
    await submitAs("nine_a", { venueId, drinkCategory: "beer", priceGbp: 4.2 });
    await submitAs("nine_b", { venueId, drinkCategory: "beer", priceGbp: 4.2 });
    const cPrice = await priceOf(
      await submitAs("nine_c", { venueId, drinkCategory: "beer", priceGbp: 9 }),
    );

    // C's receipt figure is their own £9.00 at one voice - but the candidate
    // that decides the map is still the corroborated £4.20, so a lone
    // disagreement can neither repaint the map nor un-paint it.
    expect(cPrice?.priceGbp).toBe(9);
    expect(cPrice?.corroborations).toBe(1);
    expect(cPrice?.mapCandidate?.priceGbp).toBe(4.2);
    expect(cPrice?.mapCandidate?.corroborations).toBe(2);

    // The read path agrees: sheet row freshest-wins, candidate best-backed.
    const data = (await (await GET(get(`?venueId=${venueId}`))).json()) as {
      prices: Array<{
        priceGbp: number;
        corroborations?: number;
        mapCandidate?: { priceGbp: number; corroborations: number };
      }>;
    };
    expect(data.prices[0]?.priceGbp).toBe(9);
    expect(data.prices[0]?.corroborations).toBe(1);
    expect(data.prices[0]?.mapCandidate?.priceGbp).toBe(4.2);
    expect(data.prices[0]?.mapCandidate?.corroborations).toBe(2);
  });

  it("carries the corroborated candidate through a lost read-back race", async () => {
    // A rival contributor's £9.00 became the freshest row between this
    // write and the read-back. The fallback must still answer the submitter's
    // OWN figure at one cautious voice - never the rival's price - but the
    // corroborated candidate rides along so this client's map does not
    // transiently un-paint.
    const venueId = await realVenueId(7);
    readBackState.override = [
      {
        venueId,
        drinkCategory: "beer",
        priceGbp: 9,
        submittedAt: 5_000,
        source: "community",
        corroborations: 1,
        mapCandidate: { priceGbp: 4.2, submittedAt: 4_000, corroborations: 2 },
      },
    ];
    const price = await priceOf(
      await submitAs("twelve_a", { venueId, drinkCategory: "beer", priceGbp: 4.5 }),
    );
    expect(price?.priceGbp).toBe(4.5);
    expect(price?.corroborations).toBe(1);
    expect(price?.mapCandidate).toEqual({
      priceGbp: 4.2,
      submittedAt: 4_000,
      corroborations: 2,
    });
  });

  it("invents no candidate when the read-back race ends in a degraded read", async () => {
    const venueId = await realVenueId(8);
    readBackState.override = [];
    const price = await priceOf(
      await submitAs("thirteen_a", { venueId, drinkCategory: "beer", priceGbp: 4.5 }),
    );
    // Absent stays absent: the submitter's own figure at one voice, and no
    // fabricated map candidate a degraded read cannot vouch for.
    expect(price?.priceGbp).toBe(4.5);
    expect(price?.corroborations).toBe(1);
    expect(price?.mapCandidate).toBeUndefined();
  });
});

describe("POST /api/price-submit second-drinker confirmation", () => {
  // The write lane the venue sheet's "Still £4.50?" door feeds. What the body
  // says about a confirmation comes from lib/pintDropSecondDrinker.ts and is
  // pinned here for the three cases the door turns on: the same account
  // repeating itself, a different account agreeing, and a retry after a mint.
  async function submitAs(account: string, body: unknown): Promise<Response> {
    await authorizeContributor(`user-${account}`, `handle_${account}`);
    return POST(post(body));
  }

  async function realVenueId(offset: number): Promise<string> {
    const ids = [...(await getVenueIndex()).values()]
      .filter((venue) => isPubVenueKind(venue.kind))
      .map((venue) => venue.id);
    expect(ids.length).toBeGreaterThan(31 + offset);
    return defined(ids[ids.length - 1 - offset]);
  }

  type ConfirmationBody = PriceBody & {
    confirmationOutcome?: {
      status: string;
      confirmation?: { confirmationId: string; basis: string; confirmingDropId?: string };
      dropIds?: string[];
    };
  };

  it("refuses a new price with no photo of the bill, and says why in one line", async () => {
    // Captain 7 Sept 2026: "whenever a person is submitting a new price, they
    // have to take a picture of the bill". The rule is the SERVER'S, so a
    // client that forgets is refused rather than trusted.
    const venueId = await realVenueId(22);
    await authorizeContributor("user-noproof", "handle_noproof");
    const res = await POST(
      new Request("http://localhost/api/price-submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId, drinkCategory: "beer", priceGbp: 4.5 }),
      }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe(RECEIPT_REQUIRED_LINE);
    expect(listVisiblePintDrops(venueId)).toHaveLength(0);
  });

  it("takes the price when the bill rides with it, and keeps the pint photo optional", async () => {
    const venueId = await realVenueId(23);
    await authorizeContributor("user-withproof", "handle_withproof");
    const form = new FormData();
    form.set("venueId", venueId);
    form.set("drinkCategory", "beer");
    form.set("priceGbp", "4.5");
    form.set("receipt_photo", jpegFile("bill.jpg"));
    const res = await POST(
      new Request("http://localhost/api/price-submit", { method: "POST", body: form }),
    );
    expect(res.status).toBe(201);
    expect(listVisiblePintDrops(venueId)).toHaveLength(1);
  });

  it("tells one account reporting two figures that its pub now holds two prices", async () => {
    const venueId = await realVenueId(20);
    // A second REPORT, not a second tap: a different figure, so the
    // duplicate-tap window (D10) leaves it alone. Since 7 Sept 2026 the drop
    // lane's agreement is EXACT, so £4.50 and £4.60 are two prices rather than
    // one repeated report, and the outcome says so - with ONE drinker behind
    // them, because both carry this account's own authority key.
    await submitAs("solo", { venueId, drinkCategory: "beer", priceGbp: 4.5 });
    // The first figure's bill has been read and shows it (captain 5 Nov 2026):
    // a split is read over a price that stands on its bill, never over two
    // prices still waiting on theirs.
    const { grantPintDropReceipt } = await import("@/lib/pintDrops");
    const [first] = listVisiblePintDrops(venueId);
    expect(grantPintDropReceipt(defined(first).id)).toBe(true);
    const res = await submitAs("solo", { venueId, drinkCategory: "beer", priceGbp: 4.6 });
    expect(res.status).toBe(201);
    const body = (await res.json()) as ConfirmationBody;
    expect(body.confirmationOutcome).toEqual({
      status: "price_disagrees",
      prices: [4.5, 4.6],
      reporters: 1,
    });
    expect(listVisiblePintDrops(venueId).every((row) => !row.confirmation)).toBe(true);
  });

  it("still tells the same account a REPEATED figure confirms nothing", async () => {
    const venueId = await realVenueId(21);
    await submitAs("solo", { venueId, drinkCategory: "beer", priceGbp: 4.5 });
    // The daily cap refuses a same-day repeat at the route, so the earlier day's
    // row is placed directly and the pass is asked as that account.
    const { addPintDrop } = await import("@/lib/pintDrops");
    const { pintDropAuthorityKey } = await import("@/lib/pintDropAuthority.server");
    const key = pintDropAuthorityKey(venueId, "user-solo");
    addPintDrop({
      id: `repeat-${venueId}`,
      venueId,
      handle: "solo",
      drink: "Beer",
      priceGbp: 4.5,
      passedDownNote: "",
      era: "",
      provenance: "contributor",
      status: "visible",
      visibility: "public",
      createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
      authorityKey: key,
    });
    // Both £4.50 rows carry ONE key, so the pass has no independent pair.
    const { runSecondReporterPass } = await import("@/lib/pintDropConfirm.server");
    const current = listVisiblePintDrops(venueId).find((row) => row.id !== `repeat-${venueId}`);
    expect(await runSecondReporterPass(venueId, Date.now(), key, current?.id)).toEqual({
      status: "same_reporter",
    });
  });

  // BATTLE TEST D10. Three taps on Log it in one tick sent three POSTs, all
  // 201, and wrote three `pint_drops` rows 21 ms apart. The client latch stops
  // the taps; this is the half that survives a retry or a second tab, so an
  // identical submission inside the window pairs no second drop.
  it("writes ONE drop for an identical submission repeated at once", async () => {
    const venueId = await realVenueId(21);
    const first = await submitAs("burst", { venueId, drinkCategory: "beer", priceGbp: 5.9 });
    expect(first.status).toBe(201);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const again = await submitAs("burst", { venueId, drinkCategory: "beer", priceGbp: 5.9 });
      // The drinker still sees the success their first tap earned.
      expect(again.status).toBe(201);
    }
    expect(listVisiblePintDrops(venueId)).toHaveLength(1);
  });

  it("mints for a different account, naming the confirming drop, on both rows", async () => {
    const venueId = await realVenueId(21);
    await submitAs("first", { venueId, drinkCategory: "beer", priceGbp: 4.5 });
    const res = await submitAs("second", { venueId, drinkCategory: "beer", priceGbp: 4.5 });
    expect(res.status).toBe(201);
    const body = (await res.json()) as ConfirmationBody;
    expect(body.confirmationOutcome?.status).toBe("confirmed");
    expect(body.confirmationOutcome?.confirmation).toMatchObject({
      basis: "second_reporter",
    });
    const rows = listVisiblePintDrops(venueId);
    expect(rows).toHaveLength(2);
    const ids = new Set(rows.map((row) => row.confirmation?.confirmationId));
    expect(ids).toEqual(new Set([body.confirmationOutcome?.confirmation?.confirmationId]));
    const confirming = body.confirmationOutcome?.confirmation?.confirmingDropId;
    expect(rows.map((row) => row.id)).toContain(confirming);
    expect(body.confirmationOutcome?.dropIds).toHaveLength(2);
  });

  it("answers a retry with the confirmation on file, and mints no second", async () => {
    const venueId = await realVenueId(22);
    await submitAs("first", { venueId, drinkCategory: "beer", priceGbp: 4.5 });
    const minted = (await (
      await submitAs("second", { venueId, drinkCategory: "beer", priceGbp: 4.5 })
    ).json()) as ConfirmationBody;
    const retry = await submitAs("second", { venueId, drinkCategory: "beer", priceGbp: 4.5 });
    expect(retry.status).toBe(201);
    const body = (await retry.json()) as ConfirmationBody;
    expect(body.confirmationOutcome?.status).toBe("already_confirmed");
    expect(body.confirmationOutcome?.confirmation?.confirmationId).toBe(
      minted.confirmationOutcome?.confirmation?.confirmationId,
    );
    const ids = new Set(
      listVisiblePintDrops(venueId)
        .map((row) => row.confirmation?.confirmationId)
        .filter(Boolean),
    );
    expect(ids.size).toBe(1);
  });

  it("carries no outcome when no Pint Drop was paired", async () => {
    const venueId = await realVenueId(23);
    const res = await submitAs("coffee", { venueId, drinkCategory: "coffee", priceGbp: 3.2 });
    expect(res.status).toBe(201);
    const body = (await res.json()) as ConfirmationBody;
    expect(body.confirmationOutcome).toBeUndefined();
  });
});

describe("POST /api/price-submit report", () => {
  /** As a device makes it: a priced body carries the bill, a report does not. */
  function reportAs(ip: string, body: unknown): Request {
    const fields = (body ?? {}) as Record<string, unknown>;
    if (!priceNeedsReceipt(fields.priceGbp)) {
      return new Request("http://localhost/api/price-submit", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": ip },
        body: JSON.stringify(body),
      });
    }
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined || value === null) continue;
      form.set(key, String(value));
    }
    form.set("receipt_photo", jpegFile("bill.jpg"));
    return new Request("http://localhost/api/price-submit", {
      method: "POST",
      headers: { "x-forwarded-for": ip },
      body: form,
    });
  }

  async function logOne(ip: string): Promise<string> {
    const res = await POST(
      reportAs(ip, { venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 4.2 }),
    );
    expect(res.status).toBe(201);
    const id = (await res.json()).price?.id as string | undefined;
    expect(id).toBeTruthy();
    return id!;
  }

  it("flags an observation without hiding it", async () => {
    const id = await logOne("20.0.0.1");
    const res = await POST(reportAs("20.0.0.2", { action: "report", id, reason: "way off" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    // A flag is not a takedown - only a moderator hides (F10).
    expect(await readCommunityPrices("venue-xjf3n0")).toHaveLength(1);
  });

  it("404s an id it does not know and 400s a missing one", async () => {
    expect((await POST(reportAs("20.0.0.3", { action: "report", id: "nope" }))).status).toBe(404);
    expect((await POST(reportAs("20.0.0.4", { action: "report" }))).status).toBe(400);
  });

  it("rate-limits a second report of the same row by the same device", async () => {
    const id = await logOne("20.0.0.5");
    expect((await POST(reportAs("20.0.0.6", { action: "report", id }))).status).toBe(200);
    expect((await POST(reportAs("20.0.0.6", { action: "report", id }))).status).toBe(429);
  });

  it("never reads the report branch as a price submission", async () => {
    const id = await logOne("20.0.0.7");
    // No venueId, no price, no category: a report body that fell through to the
    // submit path would 400 on the validator instead of landing as a flag.
    const res = await POST(reportAs("20.0.0.8", { action: "report", id }));
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);
  });
});
