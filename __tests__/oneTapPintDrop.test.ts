import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetCommunityPrices,
  memoryCommunityPriceStore,
  moderateCommunityPrice,
  reportCommunityPrice,
  readCommunityPrices,
  submitCommunityPrice,
} from "@/lib/communityPriceStore";
import {
  writeOneTapPintDrop,
} from "@/lib/oneTapPintDrop.server";
import * as dropMemory from "@/lib/pintDrops";
import { __resetPintDrops, listVisiblePintDrops } from "@/lib/pintDrops";
import { PhotoRefusalError, UNREADABLE_PHOTO_REFUSAL } from "@/lib/pintDropsStore";

// The store stays the real in-memory one until a test scripts a failure, so
// every existing case here keeps exercising the write it was written for.
const storeFailure = vi.hoisted(() => ({ error: null as Error | null }));

vi.mock("@/lib/pintDropsStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDropsStore")>();
  const store = {
    ...actual.memoryPintDropStore,
    create: async (...args: Parameters<typeof actual.memoryPintDropStore.create>) => {
      if (storeFailure.error) throw storeFailure.error;
      return actual.memoryPintDropStore.create(...args);
    },
  };
  return { ...actual, memoryPintDropStore: store, pintDropsStore: () => store };
});

beforeEach(async () => {
  storeFailure.error = null;
  __resetCommunityPrices();
  __resetPintDrops();
});

describe("writeOneTapPintDrop", () => {
  it("refuses to pair a non-beer category into the pint-only drop lane", async () => {
    await expect(
      writeOneTapPintDrop({
        venueId: "venue-xjf3n0",
        handle: "karan",
        drinkCategory: "coffee",
        priceGbp: 2.5,
        measure: "pint",
      }),
    ).rejects.toThrow(/only pairs beer/);
    expect(listVisiblePintDrops("venue-xjf3n0")).toHaveLength(0);
  });

  it("commits both records with the request figure", async () => {
    const now = Date.now();
    const outcome = await writeOneTapPintDrop({
      venueId: "venue-xjf3n0", handle: "karan", drinkCategory: "beer",
      priceGbp: 4.2, measure: "pint",
    }, undefined, { actor: "profile:test", submittedAt: now });
    expect(outcome).toMatchObject({ ok: true, created: true, price: { priceGbp: 4.2, submittedAt: now } });
    expect(await readCommunityPrices("venue-xjf3n0")).toMatchObject([{ priceGbp: 4.2 }]);
    expect(listVisiblePintDrops("venue-xjf3n0")).toMatchObject([{ priceGbp: 4.2, measure: "pint", priceEvidence: "unchecked" }]);
  });

  it("refuses an older request without minting a drop from the newer price", async () => {
    const now = Date.now();
    await submitCommunityPrice({ venueId: "venue-xjf3n0", drinkCategory: "beer", priceGbp: 8, actor: "profile:test" }, now + 1000);
    const outcome = await writeOneTapPintDrop({
      venueId: "venue-xjf3n0", handle: "karan", drinkCategory: "beer", priceGbp: 5, measure: "pint",
    }, undefined, { actor: "profile:test", submittedAt: now });
    expect(outcome).toMatchObject({ ok: false, kind: "superseded" });
    expect(await readCommunityPrices("venue-xjf3n0")).toMatchObject([{ priceGbp: 8 }]);
    expect(listVisiblePintDrops("venue-xjf3n0")).toEqual([]);
  });

  it.each([
    { venueId: "another-venue" }, { handle: "another_drinker" }, { priceGbp: 7 }, { measure: "half" as const },
  ])("refuses a conflicting derived id with %j", async (change) => {
    const input = { venueId: "venue-xjf3n0", handle: "karan", drinkCategory: "beer" as const, priceGbp: 5, measure: "pint" as const };
    const pairing = { actor: "profile:test", submittedAt: Date.now() };
    const first = await writeOneTapPintDrop(input, undefined, pairing);
    if (!first.ok) throw new Error("The first pair was not saved.");
    const stored = dropMemory.findPintDropsByIds([first.drop.id]).get(first.drop.id);
    if (!stored) throw new Error("The first drop was not stored.");
    Object.assign(stored, change);
    expect(await writeOneTapPintDrop({ ...input, priceGbp: 6 }, undefined, pairing)).toMatchObject({ ok: true, created: true });
    const priceBefore = await readCommunityPrices(input.venueId);
    const dropsBefore = structuredClone(dropMemory.findPintDropsByIds([first.drop.id]));
    expect(await writeOneTapPintDrop(input, undefined, pairing)).toMatchObject({ ok: false, kind: "storage" });
    expect(await readCommunityPrices(input.venueId)).toEqual(priceBefore);
    expect(dropMemory.findPintDropsByIds([first.drop.id])).toEqual(dropsBefore);
    expect(listVisiblePintDrops(input.venueId)).toHaveLength(2);
  });

  it("preserves a moderator's hide, note and reports when pairing fails", async () => {
    const venueId = "venue-xjf3n0";
    const { price } = await submitCommunityPrice({ venueId, drinkCategory: "beer", priceGbp: 4.2, actor: "profile:test" });
    await reportCommunityPrice(price!.id!, "Wrong price", "reporter");
    await moderateCommunityPrice(price!.id!, true, "Moderator decision");
    const before = await memoryCommunityPriceStore.listForReview();
    storeFailure.error = new PhotoRefusalError(UNREADABLE_PHOTO_REFUSAL);
    const outcome = await writeOneTapPintDrop({
      venueId, handle: "karan", drinkCategory: "beer", priceGbp: 4.5, measure: "pint",
    }, undefined, { actor: "profile:test", submittedAt: Date.now() });
    expect(outcome).toMatchObject({ ok: false, kind: "invalid_photo" });
    expect(await memoryCommunityPriceStore.listForReview()).toEqual(before);
    expect(await readCommunityPrices(venueId)).toEqual([]);
  });
});
