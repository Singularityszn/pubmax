import { afterEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";

// Mock the Supabase admin so toDTO/deletePhotos exercise Storage without a live
// project. createSignedUrl returns deterministic test URLs.
const removeMock = vi.fn(async () => ({ data: [], error: null }));
const createSignedUrl = vi.fn(async (key: string) => ({
  data: { signedUrl: `https://cdn.test/signed/pint-drops/${key}` },
  error: null,
}));
const createSignedUrls = vi.fn(async (keys: string[]) => ({
  data: keys.map((path) => ({
    path,
    signedUrl: `https://cdn.test/signed/pint-drops/${path}`,
    error: null,
  })),
  error: null,
}));
const rpcMock = vi.fn();
const reviewRowsRef = { rows: [] as Record<string, unknown>[] };
// Table insert mock (create() → admin().from(TABLE).insert(row)). Each test sets
// its own resolved value(s); a from() call returns a fresh object every time so
// the two inserts of a resilience retry each hit the queued mock in order.
const insertMock = vi.fn();
const updateMock = vi.fn((values: Record<string, unknown>) => {
  void values;
  return {
    eq: vi.fn(() => ({
      select: vi.fn(async () => ({ data: [{ id: "x" }], error: null })),
    })),
  };
});
const selectChain = {
  eq: vi.fn(),
  in: vi.fn(),
  neq: vi.fn(),
  gt: vi.fn(),
  gte: vi.fn(),
  not: vi.fn(),
  is: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
  maybeSingle: vi.fn(async (): Promise<{ data: Record<string, unknown> | null; error: null }> => (
    { data: { status: "visible" }, error: null }
  )),
  then: (
    resolve: (value: { data: Record<string, unknown>[]; error: null }) => unknown,
    reject?: (reason: unknown) => unknown,
  ) => Promise.resolve({ data: reviewRowsRef.rows, error: null }).then(resolve, reject),
};
selectChain.eq.mockReturnValue(selectChain);
selectChain.in.mockReturnValue(selectChain);
selectChain.neq.mockReturnValue(selectChain);
selectChain.gt.mockReturnValue(selectChain);
selectChain.gte.mockReturnValue(selectChain);
selectChain.not.mockReturnValue(selectChain);
selectChain.is.mockReturnValue(selectChain);
selectChain.order.mockReturnValue(selectChain);
selectChain.limit.mockReturnValue(selectChain);
const mockAdmin = () => ({
  from: () => ({
    insert: insertMock,
    select: vi.fn(() => selectChain),
    update: updateMock,
  }),
  storage: { from: () => ({ createSignedUrl, createSignedUrls, remove: removeMock }) },
  rpc: rpcMock,
});
vi.mock("@/lib/supabase", () => ({
  getSupabaseAdmin: () => mockAdmin(),
  requireSupabaseAdmin: () => mockAdmin(),
  STORAGE_BUCKET: "pint-drops",
  // Keyless, so the seams these tests do not drive (profiles, withdrawal) stay
  // in process memory.
  isSupabaseConfigured: () => false,
  requiresSupabaseStore: () => false,
}));

import { toDTO, deletePhotos, memoryPintDropStore, supabasePintDropStore, PintDropDailyCapError, PintDropReplayConflictError } from "@/lib/pintDropsStore";

import type { PersistableDrop } from "@/lib/pintDropsStore";

import { __resetPintDrops } from "@/lib/pintDrops";
import { defined } from "@/__tests__/helpers/defined";




afterEach(() => {
  __resetPintDrops();
  reviewRowsRef.rows = [];
  vi.clearAllMocks();
});

function drop(overrides: Partial<PersistableDrop> = {}): PersistableDrop {
  return {
    id: "d1",
    venueId: "the-crown",
    handle: "ale",
    drink: "",
    priceGbp: 4.2,
    passedDownNote: "",
    era: "",
    provenance: "contributor",
    status: "visible",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("Pint Drop creation ownership", () => {
  const noPhotos = { pint: null, venue: null, receipt: null };

  it("stores one memory row and reports one creator for concurrent identical ids", async () => {
    const input = drop({ id: "bound-drop", authorityKey: "account-a" });
    const results = await Promise.all([
      memoryPintDropStore.create(input, noPhotos),
      memoryPintDropStore.create(input, noPhotos),
    ]);
    expect(results.map((result) => result.created).sort()).toEqual([false, true]);
    expect(await memoryPintDropStore.listForModerationByIds([input.id])).toHaveLength(1);
    expect((await memoryPintDropStore.listConfirmationCandidates(input.venueId)).filter(
      (row) => row.id === input.id,
    )).toHaveLength(1);
  });

  it("replays concurrent capped memory creates instead of refusing the saved drop", async () => {
    const input = drop({ id: "capped-retry", authorityKey: "account-a" });
    const results = await Promise.all([
      memoryPintDropStore.create(input, noPhotos, { underDailyPriceCap: true }),
      memoryPintDropStore.create(input, noPhotos, { underDailyPriceCap: true }),
    ]);
    expect(results.map((result) => result.created).sort()).toEqual([false, true]);
    expect(await memoryPintDropStore.listForModerationByIds([input.id])).toHaveLength(1);
  });

  it("still caps concurrent distinct memory creates", async () => {
    const input = drop({ id: "capped-first", authorityKey: "account-a" });
    const results = await Promise.allSettled([
      memoryPintDropStore.create(input, noPhotos, { underDailyPriceCap: true }),
      memoryPintDropStore.create({ ...input, id: "capped-second" }, noPhotos, { underDailyPriceCap: true }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await memoryPintDropStore.listForModerationByIds(["capped-first", "capped-second"])).toHaveLength(1);
  });

  it.each([4.2, null])("replays an account's memory drop after a handle change (price: %s)", async (priceGbp) => {
    const input = drop({ id: "renamed-retry", authorityKey: "account-a", priceGbp });
    await memoryPintDropStore.create(input, noPhotos);
    const renamed = { ...input, handle: "new-handle" };
    expect(await memoryPintDropStore.findCreated(renamed, noPhotos)).toMatchObject({ id: input.id });
    expect(await memoryPintDropStore.create(renamed, noPhotos, { underDailyPriceCap: true }))
      .toMatchObject({ id: input.id, handle: "ale", created: false });
  });

  it("refuses a demo drop replay under another handle", async () => {
    const input = drop({ id: "demo-retry" });
    await memoryPintDropStore.create(input, noPhotos);
    const changed = { ...input, handle: "another-drinker" };
    expect(await memoryPintDropStore.findCreated(changed, noPhotos)).toBe("conflict");
    await expect(memoryPintDropStore.create(changed, noPhotos)).rejects.toThrow();
  });

  it.each([
    { venueId: "another-pub" },
    { authorityKey: "account-b" },
    { priceGbp: 7 },
  ])("refuses a memory id collision with different fields %j", async (changed) => {
    const input = drop({ id: "bound-drop", authorityKey: "account-a" });
    await memoryPintDropStore.create(input, noPhotos);
    await expect(memoryPintDropStore.create({ ...input, ...changed }, noPhotos)).rejects.toThrow();
    expect(await memoryPintDropStore.listForModerationByIds([input.id])).toMatchObject([input]);
  });

  it.each([
    { drink: "Stout" },
    { measure: "half" },
    { measure: "other", measureLabel: "Glass" },
    { passedDownNote: "A different memory" },
    { era: "1990s" },
    { visibility: "friends" },
    { vibeTags: ["cheap"] },
    { leaveByIso: "2026-01-01T00:30:00.000Z" },
    { lastTrainDecision: "settle_up_now" },
  ] satisfies Partial<PersistableDrop>[])("rejects changed retry details in both stores: %j", async (changed) => {
    const input = drop({ id: "payload-retry", authorityKey: "account-a" });
    await memoryPintDropStore.create(input, noPhotos);
    const retry = { ...input, ...changed };
    expect(await memoryPintDropStore.findCreated(retry, noPhotos)).toBe("conflict");
    await expect(memoryPintDropStore.create(retry, noPhotos)).rejects.toThrow(PintDropReplayConflictError);

    insertMock.mockReset();
    insertMock.mockResolvedValue({ error: { code: "23505", message: "duplicate key" } });
    const lookup = vi.spyOn(selectChain, "maybeSingle").mockResolvedValue({
      data: {
        id: input.id, venue_id: input.venueId, handle: input.handle, authority_key: input.authorityKey,
        price_gbp: 4.2, drink: "", passed_down_note: "", era: "", status: "visible",
        created_at: input.createdAt,
      }, error: null,
    });
    try {
      expect(await supabasePintDropStore.findCreated(retry, noPhotos)).toBe("conflict");
      await expect(supabasePintDropStore.create(retry, noPhotos)).rejects.toThrow(PintDropReplayConflictError);
    } finally {
      lookup.mockRestore();
    }
  });

  it.each([
    ["pint", "pint_photo_key"],
    ["venue", "venue_photo_key"],
    ["receipt", "receipt_photo_key"],
  ] as const)("matches %s photo presence in memory and durable replay paths", async (slot, column) => {
    const input = drop({ id: "photo-retry", authorityKey: "account-a" });
    const photos = { ...noPhotos, [slot]: new File(["first bytes"], "first.jpg") };
    const retryPhotos = { ...noPhotos, [slot]: new File(["other bytes"], "other.jpg") };
    await memoryPintDropStore.create(input, photos);
    expect(await memoryPintDropStore.findCreated(input, retryPhotos)).toMatchObject({ id: input.id });
    await expect(memoryPintDropStore.create(input, retryPhotos, { underDailyPriceCap: true }))
      .resolves.toMatchObject({ created: false });
    expect(await memoryPintDropStore.findCreated(input, noPhotos)).toBe("conflict");
    await expect(memoryPintDropStore.create(input, noPhotos, { underDailyPriceCap: true }))
      .rejects.toThrow(PintDropReplayConflictError);
    const bare = { ...input, id: "bare-retry", priceGbp: null };
    await memoryPintDropStore.create(bare, noPhotos);
    expect(await memoryPintDropStore.findCreated(bare, photos)).toBe("conflict");
    await expect(memoryPintDropStore.create(bare, photos)).rejects.toThrow(PintDropReplayConflictError);

    const stored = {
      id: input.id, venue_id: input.venueId, handle: input.handle, authority_key: input.authorityKey,
      price_gbp: input.priceGbp, status: "visible", created_at: input.createdAt,
      [column]: `the-crown/photo-retry/${slot}.jpg`,
    };
    const lookup = vi.spyOn(selectChain, "maybeSingle").mockResolvedValue({ data: stored, error: null });
    insertMock.mockReset();
    insertMock.mockResolvedValue({ error: { code: "23505", message: "duplicate key" } });
    try {
      expect(await supabasePintDropStore.findCreated(input, retryPhotos)).toMatchObject({ id: input.id });
      expect(await supabasePintDropStore.findCreated(input, noPhotos)).toBe("conflict");
      await expect(supabasePintDropStore.create(input, noPhotos)).rejects.toThrow(PintDropReplayConflictError);
      reviewRowsRef.rows = [{ created_at: input.createdAt }];
      await expect(supabasePintDropStore.create(input, noPhotos, { underDailyPriceCap: true }))
        .rejects.toThrow(PintDropReplayConflictError);
      await expect(supabasePintDropStore.create(input, retryPhotos, { underDailyPriceCap: true }))
        .resolves.toMatchObject({ created: false });
      lookup.mockResolvedValue({ data: { ...stored, [column]: null }, error: null });
      expect(await supabasePintDropStore.findCreated(input, photos)).toBe("conflict");
      await expect(supabasePintDropStore.create(input, photos, { underDailyPriceCap: true }))
        .rejects.toThrow(PintDropReplayConflictError);
    } finally {
      lookup.mockRestore();
    }
  });

  it("matches durable defaults and equivalent timestamps on a retry", async () => {
    const input = drop({
      id: "normalised-retry", authorityKey: "account-a", vibeTags: ["cheap", "riverside"],
      leaveByIso: "2026-01-01T00:30:00.000Z", lastTrainDecision: "settle_up_now",
    });
    const lookup = vi.spyOn(selectChain, "maybeSingle").mockResolvedValueOnce({
      data: {
        id: input.id, venue_id: input.venueId, handle: "old-handle", authority_key: input.authorityKey,
        price_gbp: 4.2, status: "visible", created_at: input.createdAt, measure: "pint",
        visibility: "public", vibe_tags: ["riverside", "cheap"],
        leave_by_iso: "2026-01-01T00:30:00+00:00", last_train_decision: "settle_up_now",
      }, error: null,
    });
    try {
      expect(await supabasePintDropStore.findCreated(input, noPhotos)).toMatchObject({ id: input.id });
    } finally {
      lookup.mockRestore();
    }
  });

  it.each([
    ["memory", memoryPintDropStore],
    ["Supabase", supabasePintDropStore],
  ] as const)(
    "%s caps a new observation after a price-submit row without price_day", async (_backend, store) => {
      const input = drop({ id: "new-keyed-price", authorityKey: "account-a" });
      if (store === memoryPintDropStore) {
        await store.create({ ...input, id: "price-submit-row" }, noPhotos);
      }
      reviewRowsRef.rows = [{ id: "price-submit-row", created_at: input.createdAt, price_day: null }];
      const lookup = vi.spyOn(selectChain, "maybeSingle").mockResolvedValueOnce({ data: null, error: null });
      try {
        await expect(store.create(input, noPhotos, { underDailyPriceCap: true }))
          .rejects.toThrow(PintDropDailyCapError);
        expect(insertMock).not.toHaveBeenCalled();
      } finally {
        lookup.mockRestore();
      }
    },
  );

  it("recognises a durable replay after the cap read sees the first save", async () => {
    const input = drop({ id: "cap-read-race", authorityKey: "account-a" });
    reviewRowsRef.rows = [{ created_at: input.createdAt }];
    const lookup = vi.spyOn(selectChain, "maybeSingle").mockResolvedValueOnce({
      data: {
        id: input.id, venue_id: input.venueId, handle: input.handle, authority_key: input.authorityKey,
        price_gbp: 4.2, status: "visible", created_at: input.createdAt,
      }, error: null,
    });
    try {
      await expect(supabasePintDropStore.create(input, noPhotos, { underDailyPriceCap: true }))
        .resolves.toMatchObject({ id: input.id, created: false });
      expect(insertMock).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });

  it.each(["pint_drops_pkey", "visit_reports_pkey", "pint_drops_priced_day_unique_idx"])("returns the stored durable drop and bill after a %s conflict", async (constraint) => {
    insertMock.mockReset();
    insertMock.mockResolvedValue({ error: { code: "23505", message: `duplicate key violates "${constraint}"` } });
    const lookup = vi.spyOn(selectChain, "maybeSingle").mockResolvedValueOnce({
      data: {
        id: "bound-drop", venue_id: "the-crown", handle: "ale", authority_key: "account-a",
        price_gbp: 4.2, status: "visible", drink: "Beer", provenance: "contributor",
        created_at: "2026-01-01T00:00:00.000Z", passed_down_note: "Original submission",
        receipt_photo_key: "the-crown/bound-drop/receipt.jpg",
      },
      error: null,
    });
    try {
      const receipt = await sharp({ create: { width: 1, height: 1, channels: 3, background: "white" } })
        .png().toBuffer();
      const result = await supabasePintDropStore.create(
        drop({
          id: "bound-drop", authorityKey: "account-a", handle: "new-handle",
          drink: "Beer", passedDownNote: "Original submission",
        }), { ...noPhotos, receipt: new File([new Uint8Array(receipt)], "bill.png", { type: "image/png" }) },
        { underDailyPriceCap: true },
      );
      expect(result).toMatchObject({
        id: "bound-drop", priceGbp: 4.2, created: false, passedDownNote: "Original submission",
        receiptPhotoUrl: "https://cdn.test/signed/pint-drops/the-crown/bound-drop/receipt.jpg",
      });
      expect(removeMock).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });

  it("reports one durable creator when concurrent inserts collide", async () => {
    const rows: Record<string, unknown>[] = [];
    insertMock.mockReset();
    insertMock.mockImplementation(async (row: Record<string, unknown>) => {
      if (rows.length) return { error: { code: "23505", message: 'duplicate key violates "pint_drops_pkey"' } };
      rows.push(structuredClone(row));
      return { error: null };
    });
    const lookup = vi.spyOn(selectChain, "maybeSingle").mockImplementation(async () => ({
      data: defined(rows[0]), error: null,
    }));
    try {
      const input = drop({ id: "bound-drop", authorityKey: "account-a" });
      const results = await Promise.all([
        supabasePintDropStore.create(input, noPhotos),
        supabasePintDropStore.create(input, noPhotos),
      ]);
      expect(results.map((result) => result.created).sort()).toEqual([false, true]);
      expect(results.map((result) => result.id)).toEqual(["bound-drop", "bound-drop"]);
      expect(rows).toHaveLength(1);
      expect(removeMock).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });

  it("stores stars in the drop insert and returns those stars on a durable replay", async () => {
    let stored: Record<string, unknown> | null = null;
    insertMock.mockImplementation(async (row: Record<string, unknown>) => {
      stored = structuredClone(row);
      return { error: null };
    });
    const lookup = vi.spyOn(selectChain, "maybeSingle").mockImplementation(async () => ({ data: stored, error: null }));
    try {
      const input = drop({ id: "rated-drop", rating: 4 });
      expect(await supabasePintDropStore.create(input, noPhotos)).toMatchObject({ rating: 4, created: true });
      expect(stored).toMatchObject({ rating: 4 });
      expect(await supabasePintDropStore.findCreated(input, noPhotos)).toMatchObject({ id: "rated-drop", rating: 4 });
      expect(await supabasePintDropStore.findCreated({ ...input, rating: 2 }, noPhotos)).toBe("conflict");
    } finally {
      lookup.mockRestore();
      insertMock.mockReset();
    }
  });

  it.each(["42703", "PGRST204"])("reports stored stars honestly during schema lag (%s)", async (code) => {
    const rows: Record<string, unknown>[] = [];
    insertMock.mockImplementation(async (row: Record<string, unknown>) => {
      if ("rating" in row) return { error: { code, message: 'column "rating" does not exist' } };
      rows.push(structuredClone(row));
      return { error: null };
    });
    const lookup = vi.spyOn(selectChain, "maybeSingle").mockImplementation(async () => ({ data: rows[0] ?? null, error: null }));
    try {
      const input = drop({ id: "lagged-stars", rating: 4 });
      const saved = await supabasePintDropStore.create(input, noPhotos);
      expect(saved.rating).toBeUndefined();
      expect(rows).toHaveLength(1);
      expect(rows[0]).not.toHaveProperty("rating");
      const replay = await supabasePintDropStore.findCreated(input, noPhotos);
      expect(replay).toMatchObject({ id: "lagged-stars" });
      expect(replay).not.toHaveProperty("rating");
    } finally {
      lookup.mockRestore();
      insertMock.mockReset();
    }
  });

  it("fails the whole rated drop on an insert outage", async () => {
    insertMock.mockResolvedValue({ error: { code: "08006", message: "connection lost" } });
    try {
      await expect(supabasePintDropStore.create(drop({ rating: 4 }), noPhotos)).rejects.toThrow("connection lost");
    } finally {
      insertMock.mockReset();
    }
  });

  it("finds a keyed durable drop for a retry, and names a changed one a conflict", async () => {
    const stored = {
      id: "bound-drop", venue_id: "the-crown", handle: "ale", authority_key: "account-a",
      price_gbp: 4.2, status: "visible", drink: "Beer", provenance: "contributor",
      created_at: "2026-01-01T00:00:00.000Z",
    };
    const lookup = vi.spyOn(selectChain, "maybeSingle")
      .mockResolvedValueOnce({ data: stored, error: null })
      .mockResolvedValueOnce({ data: stored, error: null })
      .mockResolvedValueOnce({ data: null, error: null });
    try {
      const input = drop({ id: "bound-drop", authorityKey: "account-a", handle: "new-handle", drink: "Beer" });
      expect(await supabasePintDropStore.findCreated(input, noPhotos)).toMatchObject({ id: "bound-drop", priceGbp: 4.2 });
      expect(await supabasePintDropStore.findCreated({ ...input, priceGbp: 7 }, noPhotos)).toBe("conflict");
      expect(await supabasePintDropStore.findCreated(input, noPhotos)).toBeNull();
      expect(insertMock).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });

  it.each([
    { venue_id: "another-pub" },
    { authority_key: "account-b" },
    { price_gbp: 7 },
  ])("refuses a durable id collision with different fields %j", async (changed) => {
    insertMock.mockReset();
    insertMock.mockResolvedValue({ error: { code: "23505", message: 'duplicate key violates "pint_drops_pkey"' } });
    const lookup = vi.spyOn(selectChain, "maybeSingle").mockResolvedValueOnce({
      data: {
        id: "bound-drop", venue_id: "the-crown", handle: "ale", authority_key: "account-a",
        price_gbp: 4.2, status: "visible", ...changed,
      },
      error: null,
    });
    try {
      await expect(supabasePintDropStore.create(
        drop({ id: "bound-drop", authorityKey: "account-a" }), noPhotos,
      )).rejects.toThrow(PintDropReplayConflictError);
    } finally {
      lookup.mockRestore();
    }
  });

  it("refuses a durable demo replay under another handle", async () => {
    insertMock.mockReset();
    insertMock.mockResolvedValue({ error: { code: "23505", message: "duplicate key" } });
    const lookup = vi.spyOn(selectChain, "maybeSingle").mockResolvedValue({
      data: { id: "demo-retry", venue_id: "the-crown", handle: "ale", price_gbp: 4.2, status: "visible" },
      error: null,
    });
    try {
      const input = drop({ id: "demo-retry", handle: "another-drinker" });
      expect(await supabasePintDropStore.findCreated(input, noPhotos)).toBe("conflict");
      await expect(supabasePintDropStore.create(input, noPhotos)).rejects.toThrow(PintDropReplayConflictError);
    } finally {
      lookup.mockRestore();
    }
  });
});

