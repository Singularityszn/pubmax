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

import { validatePhoto, magicBytesOk, toDTO, toDTOWithPhotos, deletePhotos, pintDropReportCountFromRow, memoryPintDropStore, supabasePintDropStore, MAX_PUBLIC_DROPS, PintDropDailyCapError, PintDropReplayConflictError } from "@/lib/pintDropsStore";
import { UPLOAD_PHOTO_MAX_BYTES, UPLOAD_PHOTO_MAX_LABEL } from "@/lib/uploadBodyLimit";
import { publicPricedDropsByVenue } from "@/lib/publicPintDropPrices.server";
import type { PersistableDrop } from "@/lib/pintDropsStore";
import { replayBeforeCap } from "@/lib/pintDropReplay";
import { addPintDrop, __resetPintDrops, REPORT_HIDE_THRESHOLD, type PintDropReportIdentity } from "@/lib/pintDrops";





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

it.each([
  ["a new log", () => supabasePintDropStore.create(drop(), { pint: null, venue: null, receipt: null })],
  ["a confirmation", () => supabasePintDropStore.confirm(["d1"], { confirmationId: "c1", confirmedAt: "2026-01-01T00:00:00.000Z", basis: "second_reporter" })],
  ["a hide or restore", () => supabasePintDropStore.moderate("d1", "hidden")],
  ["a report that can hide it", () => supabasePintDropStore.report("d1", undefined, verifiedReportIdentity("actor"))],
  ["a checked bill", () => supabasePintDropStore.grantBillMatch("d1")],
])("%s takes the old prices off the pub page at once, also those read during the write", async (_, write) => {
  // A build gives the page its own copy of the module.
  vi.resetModules();
  const page = await import("@/lib/heldLoggedPrices");
  const read = (rows: string) => page.heldLoggedPrices(async () => rows);
  await read("before");
  const writing = write().catch(() => null);
  expect(await read("during")).toBe("during");
  await writing;
  expect(await read("after")).toBe("after");
  expect(await read("within the minute")).toBe("after");
});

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
    const publicRows = await publicPricedDropsByVenue("all");
    expect(publicRows.get("the-crown")?.map(drop => drop.id)).toEqual([hiddenId === "a" ? "b" : "a"]);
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

describe("signed photo URL reuse", () => {
  const signedAt = Date.parse("2026-12-16T20:00:00.000Z");

  it("reuses a feed photo URL on the next read instead of signing it again", async () => {
    reviewRowsRef.rows = [{
      id: "reuse-feed", venue_id: "venue-16pnwmm", handle: "ale", drink: "", price_gbp: 4.2, provenance: "contributor",
      status: "visible", visibility: "public", created_at: "2026-12-16T19:00:00.000Z", pint_photo_key: "reuse/feed/pint.jpg",
    }];
    const read = async () => (await supabasePintDropStore.listVisibleHistory()).drops.find((d) => d.id === "reuse-feed");

    const first = await read();
    const second = await read();

    expect(first?.pintPhotoUrl).toBe("https://cdn.test/signed/pint-drops/reuse/feed/pint.jpg");
    expect(second?.pintPhotoUrl).toBe(first?.pintPhotoUrl);
    expect(createSignedUrls).toHaveBeenCalledTimes(1);
  });

  it("signs again once 30 minutes or less of the hour remain", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const photo = drop({ pintPhotoKey: "reuse/expiry/pint.jpg" });
      vi.setSystemTime(signedAt);
      await toDTOWithPhotos(photo);
      vi.setSystemTime(signedAt + 29 * 60_000);
      await toDTOWithPhotos(photo);
      expect(createSignedUrl).toHaveBeenCalledTimes(1);

      vi.setSystemTime(signedAt + 30 * 60_000);
      await toDTOWithPhotos(photo);
      expect(createSignedUrl).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives a hidden drop no URL even while its photo URL is held", async () => {
    const keys = { pintPhotoKey: "reuse/hidden/pint.jpg", venuePhotoKey: "reuse/hidden/venue.png" };
    expect((await toDTOWithPhotos(drop(keys))).pintPhotoUrl).not.toBeNull();

    const hidden = await toDTOWithPhotos(drop({ ...keys, status: "hidden" }));

    expect(hidden.pintPhotoUrl).toBeNull();
    expect(hidden.venuePhotoUrl).toBeNull();
    expect(createSignedUrl).toHaveBeenCalledTimes(2);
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

