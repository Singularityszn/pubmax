import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Signed-in check-ins and saved-pubs each ask resolveMessageHandle and
// gateHandleAction, and each of those asks callerUserId. One Request must
// verify its bearer once. A second Request verifies again, including when it
// carries the same token or the first verification failed.

const authState = vi.hoisted(() => ({
  getUser: vi.fn(),
}));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => false,
    requiresSupabaseStore: () => false,
    getSupabaseAdmin: () => ({ auth: { getUser: authState.getUser } }),
    requireSupabaseAdmin: () => ({
      storage: { from: () => ({ upload: async () => ({ error: null }) }) },
    }),
  };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

import { POST as postCheckIn } from "@/app/api/check-ins/route";
import { POST as postRoundAction } from "@/app/api/rounds/[code]/route";
import { POST as postRound } from "@/app/api/rounds/route";
import { POST as postSavedPub } from "@/app/api/saved-pubs/route";
import {
  __resetMemoryAdultSelfAssertions,
  memoryAdultSelfAssertionStore,
} from "@/lib/adultSelfAssertionStore";
import { callerUserId } from "@/lib/authServer";
import { __resetMemoryCheckIns } from "@/lib/checkInStore";
import { __resetCommunityPrices } from "@/lib/communityPriceStore";
import { __resetMemoryIdentityHandles } from "@/lib/identityHandleStore";
import { __resetPintDrops, listVisiblePintDrops } from "@/lib/pintDrops";
import {
  __resetMemoryPrivateIdentities,
  memoryPrivateIdentityStore,
} from "@/lib/privateIdentityStore";
import { __resetMemoryProfiles } from "@/lib/profileStore";
import type { RoundState } from "@/lib/rounds";
import { __resetMemoryRounds } from "@/lib/roundsStore";
import { __resetMemorySavedPubs } from "@/lib/savedPubsStore";
import { getVenueIndex } from "@/lib/venueIndex";
import { isPubVenueKind } from "@/lib/venueKindFilters";

const CHECK_INS = "http://localhost/api/check-ins";
const ROUNDS = "http://localhost/api/rounds";
const SAVED_PUBS = "http://localhost/api/saved-pubs";

let venueId = "";
let pubId = "";

function verifiedUser(id: string) {
  return {
    data: {
      user: { id, email: `${id}@example.com`, created_at: "2026-01-01T00:00:00Z" },
    },
    error: null,
  };
}

function bearer(url: string, token: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

/** A priced Round spend carries the photo of the bill, as every price door does. */
function billedBearer(url: string, token: string, body: unknown): Request {
  const form = new FormData();
  form.set("payload", JSON.stringify(body));
  form.set(
    "receipt_photo",
    new File([new Uint8Array(Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC",
      "base64",
    ))], "bill.png", {
      type: "image/png",
    }),
  );
  return new Request(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: form,
  });
}

beforeAll(async () => {
  const index = await getVenueIndex();
  venueId = [...index.keys()][0] ?? "";
  pubId = [...index.values()].find((venue) => isPubVenueKind(venue.kind))?.id ?? "";
});

beforeEach(() => {
  __resetMemoryAdultSelfAssertions();
  __resetMemoryCheckIns();
  __resetCommunityPrices();
  __resetMemoryIdentityHandles();
  __resetPintDrops();
  __resetMemoryPrivateIdentities();
  __resetMemoryProfiles();
  __resetMemoryRounds();
  __resetMemorySavedPubs();
  authState.getUser.mockReset();
});

describe("one auth.getUser per Request", () => {
  it("verifies a signed-in check-in once and a signed-in save once", async () => {
    authState.getUser.mockImplementation(async (token: string) =>
      verifiedUser(token === "token-save" ? "user-save" : "user-checkin"),
    );
    await memoryAdultSelfAssertionStore.record("user-checkin");

    const checkIn = await postCheckIn(
      bearer(CHECK_INS, "token-checkin", { handle: "q2checkin", areaSlug: "shoreditch" }),
    );
    expect(checkIn.status).toBe(201);
    expect(authState.getUser).toHaveBeenCalledTimes(1);
    expect(authState.getUser).toHaveBeenCalledWith("token-checkin");

    authState.getUser.mockClear();
    const saved = await postSavedPub(
      bearer(SAVED_PUBS, "token-save", {
        handle: "q2save",
        venueId,
        listType: "Want to Visit",
      }),
    );
    expect(saved.status).toBe(200);
    expect(authState.getUser).toHaveBeenCalledTimes(1);
    expect(authState.getUser).toHaveBeenCalledWith("token-save");
  });

  it("verifies each request once when saving a private Round spend and explicitly sharing its price", async () => {
    authState.getUser.mockResolvedValue(verifiedUser("user-round"));
    await expect(
      memoryPrivateIdentityStore.completeOnboarding({
        userId: "user-round",
        handle: "q2round",
        dateOfBirth: "1990-01-01",
      }),
    ).resolves.toMatchObject({ ok: true });
    const created = await postRound(
      bearer(ROUNDS, "token-round", { handle: "q2round" }),
    );
    expect(created.status).toBe(201);
    const { round } = (await created.json()) as RoundState;
    const roundUrl = `${ROUNDS}/${round.code}`;
    const ctx = { params: Promise.resolve({ code: round.code }) };
    const stop = await postRoundAction(
      bearer(roundUrl, "token-round", {
        action: "addStop",
        handle: "q2round",
        venueId: pubId,
      }),
      ctx,
    );
    expect(stop.status).toBe(200);

    authState.getUser.mockClear();
    const spend = await postRoundAction(
      billedBearer(roundUrl, "token-round", {
        action: "recordSpend",
        handle: "q2round",
        payerHandle: "q2round",
        venueId: pubId,
        clientRef: "q2-round-spend",
        items: [{ drinkName: "Guinness", drinkCategory: "beer", priceGbp: 6.2 }],
      }),
      ctx,
    );
    expect(spend.status).toBe(200);
    const diary = ((await spend.json()) as RoundState).spends[0]!;
    expect(diary.items[0]).toMatchObject({ promotionStatus: "diary_only" });
    expect(listVisiblePintDrops(pubId)).toHaveLength(0);
    expect(authState.getUser).toHaveBeenCalledTimes(1);
    expect(authState.getUser).toHaveBeenCalledWith("token-round");

    authState.getUser.mockClear();
    const shared = await postRoundAction(
      bearer(roundUrl, "token-round", {
        action: "sharePrice", handle: "q2round", spendId: diary.id, lineIndex: 0, measure: "pint",
      }),
      ctx,
    );
    expect(shared.status).toBe(200);
    expect(listVisiblePintDrops(pubId)).toMatchObject([{ drink: "Guinness", priceGbp: 6.2 }]);
    expect(authState.getUser).toHaveBeenCalledTimes(1);
    expect(authState.getUser).toHaveBeenCalledWith("token-round");
  });

  it("verifies two different Requests even when they carry the same token", async () => {
    authState.getUser.mockResolvedValue(verifiedUser("user-shared"));
    const first = bearer(CHECK_INS, "same-token", { handle: "q2first" });
    const second = bearer(CHECK_INS, "same-token", { handle: "q2second" });

    await expect(callerUserId(first)).resolves.toBe("user-shared");
    await expect(callerUserId(first)).resolves.toBe("user-shared");
    expect(authState.getUser).toHaveBeenCalledTimes(1);

    await expect(callerUserId(second)).resolves.toBe("user-shared");
    expect(authState.getUser).toHaveBeenCalledTimes(2);
    expect(authState.getUser).toHaveBeenNthCalledWith(1, "same-token");
    expect(authState.getUser).toHaveBeenNthCalledWith(2, "same-token");
  });

  it("remembers a failed verification for that Request only", async () => {
    authState.getUser.mockResolvedValue({
      data: { user: null },
      error: { status: 401, code: "bad_jwt" },
    });
    const first = bearer(CHECK_INS, "expired-token", { handle: "q2bad" });
    const second = bearer(CHECK_INS, "expired-token", { handle: "q2bad" });

    await expect(callerUserId(first)).resolves.toBeNull();
    await expect(callerUserId(first)).resolves.toBeNull();
    expect(authState.getUser).toHaveBeenCalledTimes(1);

    await expect(callerUserId(second)).resolves.toBeNull();
    expect(authState.getUser).toHaveBeenCalledTimes(2);
  });

  it("shares one in-flight verification when the same Request is asked twice at once", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    authState.getUser.mockImplementation(async () => {
      await gate;
      return verifiedUser("user-slow");
    });
    const request = bearer(CHECK_INS, "slow-token", { handle: "q2slow" });

    const first = callerUserId(request);
    const second = callerUserId(request);
    expect(authState.getUser).toHaveBeenCalledTimes(1);
    release();

    await expect(first).resolves.toBe("user-slow");
    await expect(second).resolves.toBe("user-slow");
    expect(authState.getUser).toHaveBeenCalledTimes(1);
  });
});
