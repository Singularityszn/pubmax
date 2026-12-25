import { beforeEach, describe, expect, it } from "vitest";

import {
  __resetVenueCorrections,
  memoryVenueCorrectionsStore as store,
} from "@/lib/venueCorrectionsStore";

const ALICE = "a1111111-1111-4111-8111-111111111111";
const BOB = "b1111111-1111-4111-8111-111111111111";

beforeEach(() => {
  __resetVenueCorrections();
});

describe("venue corrections store (memory)", () => {
  it("round trips a note: created open, read back in the queue, decided once", async () => {
    const created = await store.create(
      { venueId: "venue-crown", kind: "closed", note: "Boarded up since May.", ownerUserId: ALICE },
      Date.parse("2026-10-30T20:00:00Z"),
    );
    expect(created).toMatchObject({
      venueId: "venue-crown",
      kind: "closed",
      note: "Boarded up since May.",
      ownerUserId: ALICE,
      status: "open",
      createdAt: "2026-10-30T20:00:00.000Z",
      resolvedAt: null,
      resolvedBy: null,
    });

    expect((await store.listForReview("open")).map((row) => row.id)).toEqual([created.id]);
    expect(await store.getById(created.id)).toEqual(created);

    expect(await store.decide(created.id, "resolved", "admin", Date.parse("2026-10-31T09:00:00Z"))).toBe(true);
    const decided = await store.getById(created.id);
    expect(decided).toMatchObject({ status: "resolved", resolvedBy: "admin", resolvedAt: "2026-10-31T09:00:00.000Z" });
    expect(await store.listForReview("open")).toEqual([]);
    expect((await store.listForReview("resolved")).map((row) => row.id)).toEqual([created.id]);

    // A second verdict on a decided note is a no-op, not a flip.
    expect(await store.decide(created.id, "dismissed", "admin")).toBe(false);
    expect((await store.getById(created.id))?.status).toBe("resolved");
  });

  it("lists the queue newest first and an owner's own rows only", async () => {
    const older = await store.create({ venueId: "venue-a", kind: "hours", note: "", ownerUserId: ALICE }, 1_000);
    const newer = await store.create({ venueId: "venue-b", kind: "other", note: "", ownerUserId: BOB }, 2_000);
    expect((await store.listForReview("open")).map((row) => row.id)).toEqual([newer.id, older.id]);
    const alice = await store.listForOwner(ALICE);
    expect(alice.status).toBe("ready");
    expect(alice.corrections.map((row) => row.id)).toEqual([older.id]);
  });
});
