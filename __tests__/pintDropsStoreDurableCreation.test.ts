import { afterEach, describe, expect, it, vi } from "vitest";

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

import { memoryPintDropStore, supabasePintDropStore, UncheckedPriceNotStorableError } from "@/lib/pintDropsStore";

import type { PersistableDrop } from "@/lib/pintDropsStore";

import { addPintDrop, __resetPintDrops } from "@/lib/pintDrops";
import { defined } from "@/__tests__/helpers/defined";
import { billTable } from "@/__tests__/helpers/billTable";
import { __resetMemoryIdentityHandles, memoryIdentityHandleStore, supabaseIdentityHandleStore } from "@/lib/identityHandleStore";
import { __resetMemoryProfiles } from "@/lib/profileStore";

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

// Additive-column rollout safety (migration 0005): create() must survive a live
// DB where the `vibe_tags` column isn't applied yet. Normal path includes the
// column; a missing-column error triggers ONE retry without it and still succeeds.
describe("supabasePintDropStore.create (vibe_tags rollout resilience)", () => {
  const noPhotos = { pint: null, venue: null, receipt: null };

  it("missing measure columns: a HALF is refused rather than stored as a pint", async () => {
    insertMock.mockReset();
    // Dropping the column here would publish £2.60 for a half as a pint price -
    // battle test D04 reintroduced by a retry. The refusal is the whole point.
    insertMock.mockResolvedValueOnce({
      error: {
        code: "PGRST204",
        message:
          "Could not find the 'measure' column of 'visit_reports' in the schema cache",
      },
    });

    await expect(
      supabasePintDropStore.create(
        drop({ measure: "half", priceGbp: 2.6 }) as Parameters<
          typeof supabasePintDropStore.create
        >[0],
        noPhotos,
      ),
    ).rejects.toThrow(/migration 0147/);
    expect(insertMock).toHaveBeenCalledTimes(1);
  });

  // Captain decision 9 (1 Nov 2026), migration 0218. The store EARNS a priced
  // drop's evidence from what arrived, and a typed price with no bill is the
  // one row a missing column may not quietly drop the word from.
  it("stamps a priced drop sent without a bill as unchecked, whatever the caller claimed", async () => {
    insertMock.mockReset();
    insertMock.mockResolvedValueOnce({ error: null });
    const dto = await supabasePintDropStore.create(
      drop({ priceEvidence: "receipt" }) as Parameters<typeof supabasePintDropStore.create>[0],
      noPhotos,
    );
    expect(defined(insertMock.mock.calls[0])[0]).toHaveProperty("price_evidence", "unchecked");
    expect(dto.priceEvidence).toBe("unchecked");
  });

  it("missing evidence column: an UNCHECKED price is refused, never saved as if billed", async () => {
    insertMock.mockReset();
    insertMock.mockResolvedValueOnce({
      error: {
        code: "PGRST204",
        message: "Could not find the 'price_evidence' column of 'pint_drops' in the schema cache",
      },
    });
    await expect(
      supabasePintDropStore.create(
        drop() as Parameters<typeof supabasePintDropStore.create>[0],
        noPhotos,
      ),
    ).rejects.toBeInstanceOf(UncheckedPriceNotStorableError);
    expect(insertMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a priced unchecked drop", "unchecked", 5.5, true],
    ["an unpriced drop", "unchecked", null, false],
    ["an already checked drop", "receipt", 5.5, false],
    ["a drop without evidence", null, 5.5, false],
  ] as const)("grants receipt only when eligible: %s", async (_name, evidence, price, grants) => {
    const target = { id: "drop-1", price_evidence: evidence, price_gbp: price, status: "visible" };
    const other = { id: "drop-2", price_evidence: "unchecked", price_gbp: 5.5, status: "visible" };
    const before = { ...other };
    const rows = [target, other];
    const update = (values: Record<string, unknown>) => billTable(rows).update(values);
    updateMock.mockImplementationOnce(update as never).mockImplementationOnce(update as never);
    expect(await supabasePintDropStore.grantBillMatch("drop-1")).toBe(grants);
    expect(target).toEqual({
      id: "drop-1", price_evidence: grants ? "receipt" : evidence, price_gbp: price, status: "visible",
    });
    expect(other).toEqual(before);
    expect(await supabasePintDropStore.grantBillMatch("drop-1")).toBe(false);
    expect(other).toEqual(before);
  });
});

// A Pint Drop keeps the handle text it was posted under, and a rename does not
// rewrite it. The author reads follow the ACCOUNT through its handle history,
// so a renamed author keeps their older drops in their passport geography and
// counts, and nobody becomes their author by presenting the old handle.
describe("rename-safe author reads", () => {
  const OLD = "rename_alpha_28";
  const NEW = "rename_beta_28";
  const OTHER = "rename_gamma_28";

  function authored(
    id: string,
    venueId: string,
    handle: string,
    visibility: PersistableDrop["visibility"],
    createdAt: string,
  ) {
    addPintDrop(drop({ id, venueId, handle, visibility, createdAt }));
  }

  afterEach(() => {
    __resetMemoryIdentityHandles();
    __resetMemoryProfiles();
    vi.restoreAllMocks();
  });

  async function renamedAuthor() {
    expect((await memoryIdentityHandleStore.claim("owner-a", OLD)).ok).toBe(true);
    authored("old-public", "venue-eltcmh", OLD, "public", "2026-01-01T00:00:00.000Z");
    authored("old-friends", "venue-wrpmzq", OLD, "friends", "2026-01-02T00:00:00.000Z");
    expect(await memoryIdentityHandleStore.rename("owner-a", NEW)).toMatchObject({
      ok: true,
      previousHandle: OLD,
    });
    authored("new-public", "venue-1pfnt71", NEW, "public", "2026-02-01T00:00:00.000Z");
  }

  it("keeps renamed anonymous drops private while the current owner can export them", async () => {
    await renamedAuthor();
    authored("old-anonymous", "venue-eltcmh", OLD, "anonymous", "2026-01-03T00:00:00.000Z");
    authored("new-anonymous", "venue-1pfnt71", NEW, "anonymous", "2026-02-02T00:00:00.000Z");

    for (const requested of [OLD, NEW]) {
      for (const viewer of [undefined, { handle: OLD }, { handle: OTHER }]) {
        const visible = await memoryPintDropStore.listVisible(undefined, viewer, requested, null);
        expect(visible.map((entry) => entry.id).sort()).toEqual(["new-public", "old-public"]);
      }
      const own = await memoryPintDropStore.listVisible(undefined, { handle: NEW }, requested, null);
      expect(own.map((entry) => entry.id).sort()).toEqual([
        "new-anonymous", "new-public", "old-anonymous", "old-friends", "old-public",
      ]);
    }
    // The owner's own "somewhere new" read keeps a pub known only from an anonymous drop.
    authored("only-anonymous", "venue-wrpmzq-anon", NEW, "anonymous", "2026-02-03T00:00:00.000Z");
    for (const requested of [OLD, NEW]) {
      expect(await memoryPintDropStore.listOwnVenueIds(requested)).toContain("venue-wrpmzq-anon");
    }
    expect(await memoryPintDropStore.listVisibleAuthorVenueIds(NEW, { handle: NEW }, null)).not.toContain("venue-wrpmzq-anon");
    expect(await memoryPintDropStore.listOwnVenueIds(OTHER)).toEqual([]);
  });

  it("never gives the old drops to a different account", async () => {
    await renamedAuthor();

    // The alias history reserves the old handle for the account that wore it.
    expect(await memoryIdentityHandleStore.claim("owner-b", OLD)).toMatchObject({
      ok: false,
      code: "taken",
    });
    expect((await memoryIdentityHandleStore.claim("owner-b", OTHER)).ok).toBe(true);

    // The other account's own author read holds none of the renamed account's drops.
    await expect(
      memoryPintDropStore.listVisible(undefined, { handle: OTHER }, OTHER, null),
    ).resolves.toEqual([]);
    await expect(
      memoryPintDropStore.listVisibleAuthorVenueIds(OTHER, { handle: OTHER }, null),
    ).resolves.toEqual([]);

    // A viewer who presents the OLD handle is not the author, so the friends
    // drop stays the account's own.
    const asOldHandle = await memoryPintDropStore.listVisible(undefined, { handle: OLD }, OLD, null);
    expect(asOldHandle.map((d) => d.id).sort()).toEqual(["new-public", "old-public"]);
    await expect(
      memoryPintDropStore.listVisibleAuthorVenueIds(NEW, { handle: OLD }, null),
    ).resolves.toEqual(["venue-1pfnt71", "venue-eltcmh"]);
  });

  it("matches every worn handle in the Supabase author reads", async () => {
    vi.spyOn(supabaseIdentityHandleStore, "wornHandles").mockResolvedValue({
      currentHandle: NEW,
      handles: [NEW, OLD],
    });
    const row = (id: string, venueId: string, handle: string, visibility: string) => ({
      id,
      venue_id: venueId,
      handle,
      drink: "",
      price_gbp: 4.2,
      passed_down_note: "",
      era: "",
      provenance: "contributor",
      status: "visible",
      visibility,
      created_at: "2026-01-01T00:00:00.000Z",
    });
    reviewRowsRef.rows = [
      row("old-public", "venue-eltcmh", OLD, "public"),
      row("old-friends", "venue-wrpmzq", OLD, "friends"),
      row("new-public", "venue-1pfnt71", NEW, "public"),
      // The mock answers every filter with every row: the store's own match
      // must still keep a handle the account never wore out of the read.
      row("other-public", "venue-1pfnt71", OTHER, "public"),
    ];

    await expect(
      supabasePintDropStore.listVisibleAuthorVenueIds(NEW, { handle: NEW }, null),
    ).resolves.toEqual(["venue-1pfnt71", "venue-eltcmh", "venue-wrpmzq"]);
    expect(selectChain.in).toHaveBeenCalledWith("handle", [NEW, OLD].sort());

    const own = await supabasePintDropStore.listVisible(undefined, { handle: NEW }, NEW, null);
    expect(own.map((d) => d.id).sort()).toEqual(["new-public", "old-friends", "old-public"]);

    const asOldHandle = await supabasePintDropStore.listVisible(undefined, { handle: OLD }, NEW, null);
    expect(asOldHandle.map((d) => d.id).sort()).toEqual(["new-public", "old-public"]);
  });
});
