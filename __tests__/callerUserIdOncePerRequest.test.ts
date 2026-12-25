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

import { POST as postRoundAction } from "@/app/api/rounds/[code]/route";
import { POST as postRound } from "@/app/api/rounds/route";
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

const ROUNDS = "http://localhost/api/rounds";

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
  pubId = [...index.values()].find((venue) => isPubVenueKind(venue.kind))?.id ?? "";
});

beforeEach(() => {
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
  it("verifies each request once when saving a private Round spend and explicitly sharing its price", async () => {
    authState.getUser.mockResolvedValue(verifiedUser("user-round"));
    await expect(
      memoryPrivateIdentityStore.completeOnboarding({
        userId: "user-round",
        handle: "q2round",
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
});
