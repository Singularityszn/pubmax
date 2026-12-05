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

import {
  validatePhoto,
  magicBytesOk,
  toDTO,
  toDTOWithPhotos,
  deletePhotos,
  pintDropReportCountFromRow,
  memoryPintDropStore,
  supabasePintDropStore,
  MAX_PUBLIC_DROPS,
  UncheckedPriceNotStorableError,
  PintDropDailyCapError,
  PintDropReplayConflictError,
} from "@/lib/pintDropsStore";
import { UPLOAD_PHOTO_MAX_BYTES, UPLOAD_PHOTO_MAX_LABEL } from "@/lib/uploadBodyLimit";
import type { PersistableDrop } from "@/lib/pintDropsStore";
import { replayBeforeCap } from "@/lib/pintDropReplay";
import {
  addPintDrop,
  __resetPintDrops,
  REPORT_HIDE_THRESHOLD,
  type PintDropReportIdentity,
} from "@/lib/pintDrops";
import { defined } from "@/__tests__/helpers/defined";
import { billTable } from "@/__tests__/helpers/billTable";
import {
  __resetMemoryIdentityHandles,
  memoryIdentityHandleStore,
  supabaseIdentityHandleStore,
} from "@/lib/identityHandleStore";
import { __resetMemoryProfiles } from "@/lib/profileStore";

function verifiedReportIdentity(actorHash: string): PintDropReportIdentity {
  return { kind: "verified_account", actorHash };
}

function anonymousReportIdentity(actorHash: string): PintDropReportIdentity {
  return { kind: "anonymous_ip", actorHash };
}

afterEach(() => {
  __resetPintDrops();
  reviewRowsRef.rows = [];
  vi.clearAllMocks();
});

// Pure validation only — no live Supabase. These run in the same node env as
// the rest of the suite (no keys required).
describe("validatePhoto", () => {
  it("accepts a valid jpeg under the size cap", () => {
    expect(validatePhoto("image/jpeg", 2 * 1024 * 1024)).toBeNull();
  });

  it("accepts png and webp", () => {
    expect(validatePhoto("image/png", 1000)).toBeNull();
    expect(validatePhoto("image/webp", 1000)).toBeNull();
  });

  it("rejects a non-image type", () => {
    expect(validatePhoto("application/pdf", 1000)).toMatch(/JPEG, PNG, or WebP/);
  });

  it("rejects a file over the wire's own ceiling", () => {
    // The figure is the platform's, read from lib/uploadBodyLimit.ts: a cap
    // typed here would be the 5 MB promise nothing could keep.
    expect(validatePhoto("image/jpeg", UPLOAD_PHOTO_MAX_BYTES + 1)).toMatch(
      new RegExp(UPLOAD_PHOTO_MAX_LABEL),
    );
    expect(validatePhoto("image/jpeg", UPLOAD_PHOTO_MAX_BYTES)).toBeNull();
  });
});

// Content-sniff the real signature so a mislabelled/crafted file can't pass the
// MIME check. Pure over Uint8Array — no File needed.
describe("magicBytesOk", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const webp = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  ]);

  it("accepts real JPEG/PNG/WebP signatures", () => {
    expect(magicBytesOk(jpeg, "image/jpeg")).toBe(true);
    expect(magicBytesOk(png, "image/png")).toBe(true);
    expect(magicBytesOk(webp, "image/webp")).toBe(true);
  });

  it("rejects a signature that does not match the declared MIME", () => {
    // A PNG-signatured buffer claiming to be a JPEG.
    expect(magicBytesOk(png, "image/jpeg")).toBe(false);
    // RIFF header but not a WEBP container (audio/other RIFF).
    const riffNotWebp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45,
    ]);
    expect(magicBytesOk(riffNotWebp, "image/webp")).toBe(false);
  });

  it("rejects a spoofed/garbage buffer and an unknown MIME", () => {
    const junk = new Uint8Array([0x00, 0x01, 0x02, 0x03]);
    expect(magicBytesOk(junk, "image/jpeg")).toBe(false);
    expect(magicBytesOk(jpeg, "application/pdf")).toBe(false);
  });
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

describe("confirmation candidate history", () => {
  it("includes an older memory candidate beyond 500 newer drops", async () => {
    for (let i = 0; i <= 500; i++) {
      addPintDrop(drop({ id: `history-${i}`, visibility: "public", createdAt: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString() }));
    }
    const rows = await memoryPintDropStore.listConfirmationCandidates("the-crown");
    expect(rows).toHaveLength(501);
    expect(rows.at(-1)?.id).toBe("history-0");
  });

  it("reads durable candidates beyond the first page", async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => ({
      id: String(i).padStart(5, "0"), venue_id: "the-crown", handle: "ale", drink: "Lager",
      price_gbp: 4.2, created_at: "2026-01-01T00:00:00.000Z", provenance: "contributor",
      status: "visible", visibility: "public",
    }));
    let cursor = "";
    selectChain.gt.mockImplementation((_column, value) => { cursor = value; return selectChain; });
    selectChain.then = (resolve, reject) => Promise.resolve({ data: rows.filter((row) => row.id > cursor).slice(0, 1000), error: null }).then(resolve, reject);
    try {
      const candidates = await supabasePintDropStore.listConfirmationCandidates("the-crown");
      expect(candidates).toHaveLength(1001);
      expect(candidates.some((row) => row.id === "01000")).toBe(true);
    } finally {
      selectChain.gt.mockReturnValue(selectChain);
      selectChain.then = (resolve, reject) => Promise.resolve({ data: reviewRowsRef.rows, error: null }).then(resolve, reject);
    }
  });
});

describe("public confirmation reads require the pair (F13)", () => {
  const now = Date.parse("2026-09-03T20:00:00.000Z");
  const confirmation = {
    confirmationId: "pair-confirmation",
    confirmedAt: new Date(now - 60_000).toISOString(),
    basis: "second_reporter" as const,
    confirmingDropId: "b",
  };

  it.each(["a", "b"])("removes both public readings when %s is hidden and restores them together", async (hiddenId) => {
    for (const id of ["a", "b"]) {
      addPintDrop(drop({ id, confirmation, drink: "Lager", visibility: "public" }));
    }
    expect((await memoryPintDropStore.listConfirmedDrops(now)).map((row) => row.id).sort()).toEqual(["a", "b"]);
    expect(await memoryPintDropStore.listConfirmedVenueIds(["the-crown"], now)).toEqual(new Set(["the-crown"]));
    await memoryPintDropStore.moderate(hiddenId, "hidden");
    expect(await memoryPintDropStore.listConfirmedDrops(now)).toEqual([]);
    expect(await memoryPintDropStore.listConfirmedVenueIds(["the-crown"], now)).toEqual(new Set());
    await memoryPintDropStore.moderate(hiddenId, "visible");
    expect((await memoryPintDropStore.listConfirmedDrops(now)).map((row) => row.id).sort()).toEqual(["a", "b"]);
    expect(await memoryPintDropStore.listConfirmedVenueIds(["the-crown"], now)).toEqual(new Set(["the-crown"]));
  });

  it.each([
    { visibility: "friends" as const },
    { visibility: "legacy" as const },
    { measure: "half" as const },
    { priceGbp: null },
  ])("does not count an ineligible peer: %o", async (overrides) => {
    addPintDrop(drop({ id: "a", confirmation, drink: "Lager", visibility: "public" }));
    addPintDrop(drop({ id: "b", confirmation, drink: "Lager", visibility: "public", ...overrides }));
    expect(await memoryPintDropStore.listConfirmedDrops(now)).toEqual([]);
    expect(await memoryPintDropStore.listConfirmedVenueIds(["the-crown"], now)).toEqual(new Set());
  });

  it("keeps a memory moderator confirmation without a peer", async () => {
    addPintDrop(drop({ id: "solo", confirmation: { ...confirmation, basis: "moderator" }, visibility: "public" }));
    expect((await memoryPintDropStore.listConfirmedDrops(now)).map((row) => row.id)).toEqual(["solo"]);
    expect(await memoryPintDropStore.listConfirmedVenueIds(["the-crown"], now)).toEqual(new Set(["the-crown"]));
  });

  function row(id: string, basis = "second_reporter") {
    return {
      id, venue_id: "the-crown", handle: id, drink: "Lager", price_gbp: 4.2,
      created_at: "2026-09-02T20:00:00.000Z", provenance: "contributor", status: "visible", visibility: "public",
      confirmation_id: confirmation.confirmationId, confirmed_at: confirmation.confirmedAt, confirmation_basis: basis,
      confirming_drop_id: "b",
    };
  }

  it.each(["a", "b"])("rejects a durable orphan %s at both public read boundaries", async (id) => {
    reviewRowsRef.rows = [row(id)];
    expect(await supabasePintDropStore.listConfirmedDrops(now)).toEqual([]);
    expect(await supabasePintDropStore.listConfirmedVenueIds(["the-crown"], now)).toEqual(new Set());
  });

  it("reads every confirmed drop beyond the former 5000 row cap", async () => {
    const rows = Array.from({ length: 5001 }, (_, index) => row(String(index).padStart(5, "0"), "moderator"));
    let cursor = "";
    selectChain.gt.mockImplementation((_column, value) => { cursor = value; return selectChain; });
    selectChain.then = (resolve, reject) => Promise.resolve({ data: rows.filter((item) => String(item.id) > cursor).slice(0, 1000), error: null }).then(resolve, reject);
    try {
      expect(await supabasePintDropStore.listConfirmedDrops(now)).toHaveLength(5001);
    } finally {
      selectChain.gt.mockReturnValue(selectChain);
      selectChain.then = (resolve, reject) => Promise.resolve({ data: reviewRowsRef.rows, error: null }).then(resolve, reject);
    }
  });

  it("reads confirmed venues beyond the first page", async () => {
    const rows = Array.from({ length: 1001 }, (_, index) => ({
      ...row(String(index).padStart(5, "0"), "moderator"),
      venue_id: index === 1000 ? "other-pub" : "the-crown",
    }));
    let cursor = "";
    selectChain.gt.mockImplementation((_column, value) => { cursor = value; return selectChain; });
    selectChain.then = (resolve, reject) => Promise.resolve({ data: rows.filter((item) => item.id > cursor).slice(0, 1000), error: null }).then(resolve, reject);
    try {
      expect(await supabasePintDropStore.listConfirmedVenueIds(["the-crown", "other-pub"], now)).toEqual(new Set(["the-crown", "other-pub"]));
    } finally {
      selectChain.gt.mockReturnValue(selectChain);
      selectChain.then = (resolve, reject) => Promise.resolve({ data: reviewRowsRef.rows, error: null }).then(resolve, reject);
    }
  });

  it("keeps a complete durable pair and an independent moderator confirmation", async () => {
    reviewRowsRef.rows = [row("a"), row("b"), { ...row("solo", "moderator"), venue_id: "other-pub" }];
    expect((await supabasePintDropStore.listConfirmedDrops(now)).map((drop) => drop.id)).toEqual(["a", "b", "solo"]);
    expect(await supabasePintDropStore.listConfirmedVenueIds(["the-crown", "other-pub"], now)).toEqual(new Set(["the-crown", "other-pub"]));
  });


});

describe("replayBeforeCap", () => {
  const noPhotos = { pint: null, venue: null, receipt: null };

  it("replays stored stars and refuses replacing them under the same key", () => {
    const existing = drop({ rating: 4 });
    expect(replayBeforeCap(existing, drop({ rating: 4 }), noPhotos)?.rating).toBe(4);
    expect(() => replayBeforeCap(existing, drop({ rating: 2 }), noPhotos)).toThrow(PintDropReplayConflictError);
    expect(() => replayBeforeCap(existing, drop(), noPhotos)).toThrow(PintDropReplayConflictError);
    expect(replayBeforeCap(drop(), drop({ rating: 4 }), noPhotos)?.rating).toBeUndefined();
  });

  it("allows a new observation only when the cap permits it", () => {
    const input = drop();
    expect(replayBeforeCap(undefined, input, noPhotos)).toBeUndefined();
    expect(() => replayBeforeCap(undefined, input, noPhotos, true)).toThrow(PintDropDailyCapError);
  });

  it.each([false, true])("replays an account's saved observation before the cap (%s)", (capped) => {
    const existing = drop({ authorityKey: "account-a" });
    const retry = drop({ authorityKey: "account-a", handle: "renamed", createdAt: "2026-01-02T00:00:00.000Z" });
    expect(replayBeforeCap(existing, retry, noPhotos, capped)).toBe(existing);
  });

  it.each([false, true])("refuses changed details before the cap (%s)", (capped) => {
    const existing = drop();
    const retry = drop({ passedDownNote: "Changed note" });
    expect(() => replayBeforeCap(existing, retry, noPhotos, capped)).toThrow(PintDropReplayConflictError);
  });

  it.each([
    ["pint", "pintPhotoKey"],
    ["venue", "venuePhotoKey"],
    ["receipt", "receiptPhotoKey"],
  ] as const)("matches %s photo presence without comparing bytes", (slot, key) => {
    const input = drop();
    const photos = { ...noPhotos, [slot]: new File(["different bytes"], "retry.jpg") };
    const existing = drop({ [key]: "stored/photo.jpg" });
    expect(replayBeforeCap(existing, input, photos, true)).toBe(existing);
    expect(() => replayBeforeCap(existing, input, noPhotos)).toThrow(PintDropReplayConflictError);
    expect(() => replayBeforeCap(input, input, photos)).toThrow(PintDropReplayConflictError);
  });
});

describe("toDTO", () => {
  it("uses the verified ledger count instead of the mixed legacy count", () => {
    expect(pintDropReportCountFromRow({ report_count: 9, verified_report_count: 1 })).toBe(1);
    expect(pintDropReportCountFromRow({ report_count: 1, verified_report_count: 0 })).toBe(0);
    expect(pintDropReportCountFromRow({ report_count: 2 })).toBe(2);
  });
  it("maps storage keys to signed URLs and never leaks the keys", async () => {
    const dto = await toDTOWithPhotos(
      drop({ pintPhotoKey: "the-crown/d1/pint.jpg", venuePhotoKey: "the-crown/d1/venue.png" }),
    );
    expect(dto.pintPhotoUrl).toBe("https://cdn.test/signed/pint-drops/the-crown/d1/pint.jpg");
    expect(dto.venuePhotoUrl).toBe("https://cdn.test/signed/pint-drops/the-crown/d1/venue.png");
    expect(dto).not.toHaveProperty("pintPhotoKey");
    expect(dto).not.toHaveProperty("venuePhotoKey");
  });

  it("emits null URLs when a drop has no photos", () => {
    const dto = toDTO(drop());
    expect(dto.pintPhotoUrl).toBeNull();
    expect(dto.venuePhotoUrl).toBeNull();
  });

  it("returns null URLs for a hidden drop even when keys exist", () => {
    const dto = toDTO(
      drop({ status: "hidden", pintPhotoKey: "the-crown/d1/pint.jpg", venuePhotoKey: "the-crown/d1/venue.png" }),
    );
    expect(dto.pintPhotoUrl).toBeNull();
    expect(dto.venuePhotoUrl).toBeNull();
  });

  // Report-count transparency (safe): a visible drop with reports exposes ONLY
  // the bare count — never reasons, reporter metadata, or moderator notes.
  it("exposes reportCount on a visible reported drop, but no reasons/metadata", () => {
    const dto = toDTO(
      drop({
        reportCount: 1,
        reportReason: "wrong price",
        reportedAt: "2026-01-02T00:00:00.000Z",
        moderatorNote: "reviewed, kept",
        moderatedAt: "2026-01-02T00:00:00.000Z",
      }),
    );
    expect(dto.reportCount).toBe(1);
    // The reporter trail and moderator metadata never leave the server.
    expect(dto).not.toHaveProperty("reportReason");
    expect(dto).not.toHaveProperty("reportedAt");
    expect(dto).not.toHaveProperty("moderatorNote");
    expect(dto).not.toHaveProperty("moderatedAt");
  });

  it("omits reportCount when a visible drop has zero reports", () => {
    expect(toDTO(drop())).not.toHaveProperty("reportCount");
    expect(toDTO(drop({ reportCount: 0 }))).not.toHaveProperty("reportCount");
  });

  it("never exposes reportCount on a hidden drop", () => {
    // A hidden drop is not publicly visible; leaking its count would confirm a
    // takedown. (Public reads never return hidden drops anyway.)
    expect(toDTO(drop({ status: "hidden", reportCount: 5 }))).not.toHaveProperty("reportCount");
  });

  // Vibe tags are public, safe content — the DTO surfaces them. Exposing them
  // must not open any moderation leak.
  it("exposes vibeTags on a drop that has them", () => {
    const dto = toDTO(drop({ vibeTags: ["cheap", "riverside"] }));
    expect(dto.vibeTags).toEqual(["cheap", "riverside"]);
  });

  it("omits vibeTags entirely on a drop without them (backward-compatible)", () => {
    expect(toDTO(drop())).not.toHaveProperty("vibeTags");
  });

  it("exposes vibeTags but still leaks no report/moderation metadata", () => {
    const dto = toDTO(
      drop({
        vibeTags: ["cheap"],
        reportCount: 1,
        reportReason: "wrong price",
        reportedAt: "2026-01-02T00:00:00.000Z",
        moderatorNote: "reviewed, kept",
        moderatedAt: "2026-01-02T00:00:00.000Z",
      }),
    );
    expect(dto.vibeTags).toEqual(["cheap"]);
    expect(dto.reportCount).toBe(1); // the one sanctioned transparency field
    expect(dto).not.toHaveProperty("reportReason");
    expect(dto).not.toHaveProperty("reportedAt");
    expect(dto).not.toHaveProperty("moderatorNote");
    expect(dto).not.toHaveProperty("moderatedAt");
  });

  it("publishes a priced drop's evidence, and omits it where there is none", () => {
    expect(toDTO(drop({ priceEvidence: "unchecked" })).priceEvidence).toBe("unchecked");
    expect(toDTO(drop({ priceEvidence: "receipt" })).priceEvidence).toBe("receipt");
    expect(toDTO(drop())).not.toHaveProperty("priceEvidence");
  });
});

describe("the memory store earns a priced drop's evidence from what arrived", () => {
  const bill = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "bill.jpg", { type: "image/jpeg" });

  it("stamps every price unchecked, bill or not, and nothing on a note", async () => {
    const billed = await memoryPintDropStore.create(drop({ id: "m-billed" }), {
      pint: null,
      venue: null,
      receipt: bill,
    });
    // A photo attached is not a bill read (captain 5 Nov 2026).
    expect(billed.priceEvidence).toBe("unchecked");
    const typed = await memoryPintDropStore.create(drop({ id: "m-typed", priceEvidence: "receipt" }), {
      pint: null,
      venue: null,
      receipt: null,
    });
    expect(typed.priceEvidence).toBe("unchecked");
    const note = await memoryPintDropStore.create(
      drop({ id: "m-note", priceGbp: null, passedDownNote: "Old local." }),
      { pint: null, venue: null, receipt: null },
    );
    expect(note.priceEvidence).toBeUndefined();
  });

  it("grants receipt once on a bill match, and never to a note or an unknown drop", async () => {
    await memoryPintDropStore.create(drop({ id: "m-match" }), { pint: null, venue: null, receipt: bill });
    expect(await memoryPintDropStore.grantBillMatch("m-match")).toBe(true);
    const [moderated] = await memoryPintDropStore.listForModerationByIds(["m-match", "m-unknown"]);
    expect(moderated?.priceEvidence).toBe("receipt");
    expect(await memoryPintDropStore.grantBillMatch("m-match")).toBe(false);
    await memoryPintDropStore.create(
      drop({ id: "m-note-2", priceGbp: null, passedDownNote: "Old local." }),
      { pint: null, venue: null, receipt: null },
    );
    expect(await memoryPintDropStore.grantBillMatch("m-note-2")).toBe(false);
    expect(await memoryPintDropStore.grantBillMatch("m-unknown")).toBe(false);
  });
});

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

describe("moderator Pint Drop review queue", () => {
  it("caps the memory queue and orders it by report age", async () => {
    for (let index = 0; index <= MAX_PUBLIC_DROPS; index += 1) {
      addPintDrop(
        drop({
          id: `reported-${index}`,
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, MAX_PUBLIC_DROPS - index)).toISOString(),
          reportedAt: new Date(Date.UTC(2026, 7, 1 + index)).toISOString(),
        }),
      );
    }

    const queue = await memoryPintDropStore.listForReview("reported");

    expect(queue).toHaveLength(MAX_PUBLIC_DROPS);
    expect(queue[0]?.id).toBe(`reported-${MAX_PUBLIC_DROPS}`);
    expect(queue.at(-1)?.id).toBe("reported-1");
    expect(queue.map((row) => row.id)).not.toContain("reported-0");
  });

  it("bounds the durable queue while preserving reported-at ordering", async () => {
    reviewRowsRef.rows = [
      drop({ id: "fresh-report", createdAt: "2026-01-01T00:00:00.000Z", reportedAt: "2026-08-23T12:00:00.000Z" }),
      drop({ id: "old-report", createdAt: "2026-08-23T12:00:00.000Z", reportedAt: "2026-08-23T11:00:00.000Z" }),
    ].map((row) => ({
      id: row.id,
      venue_id: row.venueId,
      handle: row.handle,
      drink: row.drink,
      price_gbp: row.priceGbp,
      passed_down_note: row.passedDownNote,
      era: row.era,
      provenance: row.provenance,
      status: row.status,
      created_at: row.createdAt,
      reported_at: row.reportedAt,
      report_reason: null,
      report_count: 1,
      moderated_at: null,
      moderator_note: null,
    }));

    const queue = await supabasePintDropStore.listForReview("reported");

    expect(queue.map((row) => row.id)).toEqual(["fresh-report", "old-report"]);
    expect(selectChain.limit).toHaveBeenCalledWith(MAX_PUBLIC_DROPS);
    expect(selectChain.order).toHaveBeenNthCalledWith(1, "reported_at", {
      ascending: false,
      nullsFirst: false,
    });
    expect(selectChain.order).toHaveBeenNthCalledWith(2, "created_at", { ascending: false });
  });
});

describe("deletePhotos", () => {
  it("removes the given keys and skips empty ones", async () => {
    removeMock.mockClear();
    await deletePhotos(["the-crown/d1/pint.jpg", "the-crown/d1/venue.png"]);
    expect(removeMock).toHaveBeenCalledWith(["the-crown/d1/pint.jpg", "the-crown/d1/venue.png"]);
  });

  it("no-ops (no Storage call) when there is nothing to delete", async () => {
    removeMock.mockClear();
    await deletePhotos([]);
    expect(removeMock).not.toHaveBeenCalled();
  });
});

// Migration 0017: the atomic, per-actor-unique report_pint_drop_v2 RPC. The
// route maps a false return to a 404, so the unknown-id path is a real
// contract, not a detail.
describe("supabasePintDropStore.report (atomic RPC)", () => {
  it("passes the actor hash + server-side hide threshold (one report can't hide content) and returns true on success", async () => {
    rpcMock.mockClear();
    rpcMock.mockResolvedValueOnce({ data: 1, error: null });
    const result = await supabasePintDropStore.report(
      "d1",
      "spam",
      verifiedReportIdentity("hash-1"),
    );
    expect(result).toBe(true);
    expect(rpcMock).toHaveBeenCalledWith("report_pint_drop_v2", {
      p_id: "d1",
      p_actor_hash: "hash-1",
      p_reason: "spam",
      p_hide_threshold: REPORT_HIDE_THRESHOLD,
    });
  });

  it("returns false for an unknown id (null data → 404 upstream)", async () => {
    rpcMock.mockClear();
    rpcMock.mockResolvedValueOnce({ data: null, error: null });
    expect(
      await supabasePintDropStore.report(
        "nope",
        undefined,
        verifiedReportIdentity("hash-1"),
      ),
    ).toBe(false);
  });

  it("fails closed when the per-account RPC is unavailable", async () => {
    rpcMock.mockClear();
    updateMock.mockClear();
    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { message: "report_pint_drop_v2 unavailable" },
    });

    await expect(
      supabasePintDropStore.report(
        "d1",
        "spam",
        verifiedReportIdentity("hash-1"),
      ),
    ).rejects.toThrow("report_pint_drop_v2 unavailable");
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith("report_pint_drop_v2", expect.any(Object));
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("records an anonymous report through the state-preserving RPC", async () => {
    rpcMock.mockClear();
    updateMock.mockClear();
    rpcMock.mockResolvedValueOnce({ data: true, error: null });

    expect(
      await supabasePintDropStore.report(
        "d1",
        "wrong price",
        anonymousReportIdentity("ip-hash"),
      ),
    ).toBe(true);
    expect(rpcMock).toHaveBeenCalledWith("report_pint_drop_anonymous", {
      p_id: "d1",
      p_actor_hash: "ip-hash",
      p_reason: "wrong price",
    });
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("maps an anonymous report for an unknown drop to false", async () => {
    rpcMock.mockClear();
    updateMock.mockClear();
    rpcMock.mockResolvedValueOnce({ data: false, error: null });

    expect(
      await supabasePintDropStore.report(
        "nope",
        "spam",
        anonymousReportIdentity("ip-hash"),
      ),
    ).toBe(false);
    expect(rpcMock).toHaveBeenCalledWith("report_pint_drop_anonymous", expect.any(Object));
    expect(updateMock).not.toHaveBeenCalled();
  });
});

// Additive-column rollout safety (migration 0005): create() must survive a live
// DB where the `vibe_tags` column isn't applied yet. Normal path includes the
// column; a missing-column error triggers ONE retry without it and still succeeds.
describe("supabasePintDropStore.create (vibe_tags rollout resilience)", () => {
  const noPhotos = { pint: null, venue: null, receipt: null };
  const dropWithTags = () =>
    drop({ id: "r1", vibeTags: ["cheap", "riverside"] }) as unknown as Parameters<
      typeof supabasePintDropStore.create
    >[0];

  it("normal path: first insert includes vibe_tags and does not retry", async () => {
    insertMock.mockReset();
    insertMock.mockResolvedValueOnce({ error: null });

    const dto = await supabasePintDropStore.create(dropWithTags(), noPhotos);

    expect(insertMock).toHaveBeenCalledTimes(1);
    // The single insert carries the vibe_tags column.
    const row = defined(insertMock.mock.calls[0])[0] as Record<string, unknown>;
    expect(row.vibe_tags).toEqual(["cheap", "riverside"]);
    // The returned DTO still surfaces the tags (public content).
    expect(dto.vibeTags).toEqual(["cheap", "riverside"]);
  });

  it("missing authority column keeps the drop provisional until migration 0117 lands", async () => {
    insertMock.mockReset();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const verifiedDrop = drop({
      id: "verified-r1",
      authorityKey: "authority-a",
    }) as Parameters<typeof supabasePintDropStore.create>[0];
    insertMock
      .mockResolvedValueOnce({
        error: {
          code: "PGRST204",
          message:
            "Could not find the 'authority_key' column of 'visit_reports' in the schema cache",
        },
      })
      .mockResolvedValueOnce({ error: null });

    const dto = await supabasePintDropStore.create(verifiedDrop, noPhotos);

    expect(insertMock).toHaveBeenCalledTimes(2);
    expect(defined(insertMock.mock.calls[0])[0]).toHaveProperty(
      "authority_key",
      "authority-a",
    );
    expect(defined(insertMock.mock.calls[1])[0]).not.toHaveProperty("authority_key");
    expect(dto.authorityKey).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("migration 0117"),
      expect.any(String),
    );
    warn.mockRestore();
  });

  it("missing-column (42703): retries WITHOUT vibe_tags and still succeeds", async () => {
    insertMock.mockReset();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // First attempt fails with the Postgres undefined_column error naming the
    // column; the retry (row minus vibe_tags) succeeds.
    insertMock
      .mockResolvedValueOnce({
        error: { code: "42703", message: 'column "vibe_tags" of relation "visit_reports" does not exist' },
      })
      .mockResolvedValueOnce({ error: null });

    const dto = await supabasePintDropStore.create(dropWithTags(), noPhotos);

    expect(insertMock).toHaveBeenCalledTimes(2);
    // First insert had vibe_tags; the retry omitted the key entirely.
    expect((defined(insertMock.mock.calls[0])[0] as Record<string, unknown>).vibe_tags).toEqual([
      "cheap",
      "riverside",
    ]);
    expect(defined(insertMock.mock.calls[1])[0] as Record<string, unknown>).not.toHaveProperty("vibe_tags");
    // A one-line warning names the pending migration (not silent).
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("migration 0005"), expect.any(String));
    // The drop still persists; the DTO is returned normally.
    expect(dto.id).toBe("r1");
    warn.mockRestore();
  });

  it("missing-column (PostgREST PGRST204): also retries without vibe_tags", async () => {
    insertMock.mockReset();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    insertMock
      .mockResolvedValueOnce({
        error: { code: "PGRST204", message: "Could not find the 'vibe_tags' column of 'visit_reports' in the schema cache" },
      })
      .mockResolvedValueOnce({ error: null });

    await supabasePintDropStore.create(dropWithTags(), noPhotos);

    expect(insertMock).toHaveBeenCalledTimes(2);
    expect(defined(insertMock.mock.calls[1])[0] as Record<string, unknown>).not.toHaveProperty("vibe_tags");
    warn.mockRestore();
  });

  it("missing measure columns: a PINT retries without them (fix task 11)", async () => {
    insertMock.mockReset();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    insertMock
      .mockResolvedValueOnce({
        error: {
          code: "42703",
          message: 'column "measure" of relation "visit_reports" does not exist',
        },
      })
      .mockResolvedValueOnce({ error: null });

    const dto = await supabasePintDropStore.create(
      drop({ measure: "pint" }) as Parameters<typeof supabasePintDropStore.create>[0],
      noPhotos,
    );

    expect(insertMock).toHaveBeenCalledTimes(2);
    expect(defined(insertMock.mock.calls[0])[0]).toHaveProperty("measure", "pint");
    expect(defined(insertMock.mock.calls[1])[0]).not.toHaveProperty("measure");
    expect(defined(insertMock.mock.calls[1])[0]).not.toHaveProperty("measure_label");
    // Nothing is lost: an absent measure reads as `pint` at every reader.
    expect(dto.measure).toBe("pint");
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("migration 0147"),
      expect.any(String),
    );
    warn.mockRestore();
  });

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

  // Review P3d (PR 2402): after the 0210 rollback narrows the measure CHECK,
  // an app that still offers the new sizes would lose the price. The store
  // retries ONCE as `other` with the size's own printed word as its label.
  it("a size the measure CHECK refuses (23514) is retried once as other with the size as its label", async () => {
    insertMock.mockReset();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    insertMock
      .mockResolvedValueOnce({
        error: {
          code: "23514",
          message: 'new row for relation "visit_reports" violates check constraint "pint_drops_measure_known"',
        },
      })
      .mockResolvedValueOnce({ error: null });

    const dto = await supabasePintDropStore.create(
      drop({ measure: "175ml", priceGbp: 8.5 }) as Parameters<typeof supabasePintDropStore.create>[0],
      noPhotos,
    );

    expect(insertMock).toHaveBeenCalledTimes(2);
    expect(defined(insertMock.mock.calls[0])[0]).toMatchObject({ measure: "175ml", measure_label: null });
    expect(defined(insertMock.mock.calls[1])[0]).toMatchObject({ measure: "other", measure_label: "175 ml", price_gbp: 8.5 });
    expect(dto).toMatchObject({ measure: "other", measureLabel: "175 ml" });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("ale");
    warn.mockRestore();
  });

  it("does not retry a CHECK refusal on any other constraint, nor a second refusal", async () => {
    insertMock.mockReset();
    insertMock.mockResolvedValueOnce({
      error: {
        code: "23514",
        message: 'new row for relation "visit_reports" violates check constraint "pint_drops_price_range"',
      },
    });
    await expect(
      supabasePintDropStore.create(
        drop({ measure: "175ml" }) as Parameters<typeof supabasePintDropStore.create>[0],
        noPhotos,
      ),
    ).rejects.toThrow(/pint_drops_price_range/);
    expect(insertMock).toHaveBeenCalledTimes(1);

    insertMock.mockReset();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const refused = {
      error: { code: "23514", message: 'violates check constraint "pint_drops_measure_known"' },
    };
    insertMock.mockResolvedValueOnce(refused).mockResolvedValueOnce(refused);
    await expect(
      supabasePintDropStore.create(
        drop({ measure: "bottle" }) as Parameters<typeof supabasePintDropStore.create>[0],
        noPhotos,
      ),
    ).rejects.toThrow(/pint_drops_measure_known/);
    expect(insertMock).toHaveBeenCalledTimes(2);

    insertMock.mockReset();
    insertMock.mockResolvedValueOnce({ error: { code: "57014", message: "canceling statement due to statement timeout" } });
    await expect(
      supabasePintDropStore.create(
        drop({ measure: "single" }) as Parameters<typeof supabasePintDropStore.create>[0],
        noPhotos,
      ),
    ).rejects.toThrow(/statement timeout/);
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

  it("writes no evidence on a drop with no price", async () => {
    insertMock.mockReset();
    insertMock.mockResolvedValueOnce({ error: null });
    const dto = await supabasePintDropStore.create(
      drop({ priceGbp: null, passedDownNote: "Old local." }) as Parameters<
        typeof supabasePintDropStore.create
      >[0],
      noPhotos,
    );
    expect(defined(insertMock.mock.calls[0])[0]).toHaveProperty("price_evidence", null);
    expect(dto.priceEvidence).toBeUndefined();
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

  it("missing evidence column: refuses an unchecked price even with its bill", async () => {
    insertMock.mockReset();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    insertMock
      .mockResolvedValueOnce({
        error: { code: "42703", message: 'column "price_evidence" of relation "pint_drops" does not exist' },
      })
      .mockResolvedValueOnce({ error: null });
    const { default: sharp } = await import("sharp");
    const jpeg = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#ffffff" } })
      .jpeg()
      .toBuffer();
    const bill = new File([new Uint8Array(jpeg)], "bill.jpg", { type: "image/jpeg" });
    await expect(supabasePintDropStore.create(
      drop() as Parameters<typeof supabasePintDropStore.create>[0],
      { pint: null, venue: null, receipt: bill },
    )).rejects.toBeInstanceOf(UncheckedPriceNotStorableError);
    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(defined(insertMock.mock.calls[0])[0]).toHaveProperty("price_evidence", "unchecked");
    warn.mockRestore();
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

  it("missing evidence column: a bill match grants nothing and does not throw", async () => {
    const chain = {
      eq: vi.fn(() => chain),
      not: vi.fn(() => chain),
      select: vi.fn(async () => ({
        data: null,
        error: { code: "42703", message: 'column "price_evidence" of relation "pint_drops" does not exist' },
      })),
    };
    updateMock.mockImplementationOnce((() => chain) as never);
    expect(await supabasePintDropStore.grantBillMatch("drop-1")).toBe(false);
  });

  it("missing evidence column: a row that is not unchecked retries without it", async () => {
    insertMock.mockReset();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    insertMock
      .mockResolvedValueOnce({
        error: { code: "42703", message: 'column "price_evidence" of relation "pint_drops" does not exist' },
      })
      .mockResolvedValueOnce({ error: null });
    await supabasePintDropStore.create(
      drop({ priceGbp: null, passedDownNote: "Old local." }) as Parameters<
        typeof supabasePintDropStore.create
      >[0],
      noPhotos,
    );
    expect(insertMock).toHaveBeenCalledTimes(2);
    expect(defined(insertMock.mock.calls[1])[0]).not.toHaveProperty("price_evidence");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("migration 0218"), expect.any(String));
    warn.mockRestore();
  });

  it("an unrelated insert error still throws (not swallowed as a missing column)", async () => {
    insertMock.mockReset();
    // A different missing column (not vibe_tags) must NOT be silently retried —
    // that would drop real data. The condition requires the vibe_tags name.
    insertMock.mockResolvedValueOnce({
      error: { code: "42703", message: 'column "handle" of relation "visit_reports" does not exist' },
    });

    await expect(supabasePintDropStore.create(dropWithTags(), noPhotos)).rejects.toThrow(
      /handle/,
    );
    expect(insertMock).toHaveBeenCalledTimes(1); // no retry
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

  it("keeps drops under both handles in the memory author reads", async () => {
    await renamedAuthor();

    const own = await memoryPintDropStore.listVisible(undefined, { handle: NEW }, NEW, null);
    expect(own.map((d) => d.id).sort()).toEqual(["new-public", "old-friends", "old-public"]);
    expect(own.every((d) => d.handle === NEW)).toBe(true);
    await expect(
      memoryPintDropStore.listVisibleAuthorVenueIds(NEW, { handle: NEW }, null),
    ).resolves.toEqual(["venue-1pfnt71", "venue-eltcmh", "venue-wrpmzq"]);
    // The old handle still names the same account.
    await expect(
      memoryPintDropStore.listVisibleAuthorVenueIds(OLD, { handle: NEW }, null),
    ).resolves.toEqual(["venue-1pfnt71", "venue-eltcmh", "venue-wrpmzq"]);
    // A stranger reads the public drops under both handles, never the friends one.
    await expect(
      memoryPintDropStore.listVisibleAuthorVenueIds(NEW, undefined, null),
    ).resolves.toEqual(["venue-1pfnt71", "venue-eltcmh"]);
  });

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
