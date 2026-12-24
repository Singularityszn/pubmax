import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Hermetic tests for BOTH backends of the venue-operator claims store. Memory is
// exercised directly; the Supabase backend runs against an in-memory fluent mock
// of the admin client (no network), proving the durable path's upsert-on-pair,
// verification lifecycle, preview schema-miss fallback, and production
// fail-closed writes.

import { resetVenueAliasesForTests, setVenueAliasesPathForTests } from "@/lib/venueAliases";
import {
  __resetVenueOperators,
  memoryVenueOperatorStore,
  supabaseVenueOperatorStore,
} from "@/lib/venueOperatorsStore";
import type { OperatorClaimFields, OperatorDecision, OperatorVerificationState } from "@/lib/venueOperators";

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  rows: [] as Row[],
  schemaMiss: false,
  failWrites: false,
  failReads: false,
  beforeInsert: null as (() => Promise<void>) | null,
}));

vi.mock("@/lib/supabase", () => {
  const TABLE_MISSING = "Could not find the table 'public.venue_operators'";

  function makeQuery() {
    const state: {
      op: "select" | "insert" | "update" | null;
      insertRow: Row | null;
      patch: Row | null;
      filters: { col: string; value?: unknown; values?: readonly unknown[] }[];
      single: boolean;
    } = { op: null, insertRow: null, patch: null, filters: [], single: false };

    const matches = (r: Row) =>
      state.filters.every((f) => (f.values ? f.values.includes(r[f.col]) : r[f.col] === f.value));

    const result = async () => {
      if (db.schemaMiss) return { data: null, error: { message: TABLE_MISSING } };
      if (db.failReads && state.op === "select") return { data: null, error: { message: "read unavailable" } };
      const rows = db.rows.filter(matches);
      if (state.op === "insert") {
        if (db.failWrites) return { data: null, error: { message: "insert boom" } };
        const beforeInsert = db.beforeInsert;
        db.beforeInsert = null;
        await beforeInsert?.();
        const row = state.insertRow!;
        const dup = db.rows.find(
          (r) => r.account_id === row.account_id && r.venue_id === row.venue_id,
        );
        if (dup) return { data: null, error: { code: "23505", message: "duplicate" } };
        db.rows.push({ ...row });
        return { data: null, error: null };
      }
      if (state.op === "update") {
        if (db.failWrites) return { data: null, error: { message: "update boom" } };
        rows.forEach((r) => Object.assign(r, state.patch));
        return { data: rows.map((r) => ({ id: r.id })), error: null };
      }
      if (state.single) return { data: rows[0] ?? null, error: null };
      return { data: rows, error: null };
    };

    const q: Record<string, unknown> = {
      select() {
        if (!state.op) state.op = "select";
        return q;
      },
      insert(row: Row) {
        state.op = "insert";
        state.insertRow = row;
        return q;
      },
      update(patch: Row) {
        state.op = "update";
        state.patch = patch;
        return q;
      },
      eq(col: string, value: unknown) {
        state.filters.push({ col, value });
        return q;
      },
      in(col: string, values: readonly unknown[]) {
        state.filters.push({ col, values });
        return q;
      },
      order() {
        return q;
      },
      maybeSingle() {
        state.single = true;
        return Promise.resolve(result());
      },
      then(onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
        return Promise.resolve(result()).then(onFulfilled, onRejected);
      },
    };
    return q;
  }

  return {
    isSupabaseConfigured: () => true,
    requireSupabaseAdmin: () => ({ from: () => makeQuery() }),
  };
});

const fields = (over: Partial<OperatorClaimFields> = {}): OperatorClaimFields => ({
  accountId: "acct-1",
  venueId: "venue-1",
  evidenceKind: "email-domain",
  evidenceNote: "manager@thepub.co.uk on the pub's domain",
  ...over,
});

const stepsTo: Record<OperatorVerificationState, OperatorDecision[]> = {
  pending: [],
  verified: ["verified"],
  rejected: ["rejected"],
  revoked: ["verified", "revoked"],
};

beforeEach(() => {
  db.rows = [];
  db.schemaMiss = false;
  db.failWrites = false;
  db.failReads = false;
  db.beforeInsert = null;
  __resetVenueOperators();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe.each([
  ["memory", memoryVenueOperatorStore],
  ["supabase", supabaseVenueOperatorStore],
])("a moderator decision (%s)", (_name, store) => {
  it("does not verify evidence the moderator did not read", async () => {
    const seen = await store.claim(fields(), Date.parse("2026-11-01T12:00:00.000Z"));
    const refiled = await store.claim(fields({ evidenceNote: "swapped" }), Date.parse("2026-11-01T12:05:00.000Z"));

    expect(await store.setState(seen.id, "verified", seen.createdAt)).toBe(false);
    expect(await store.isVerifiedOperator("acct-1", "venue-1")).toBe(false);
    expect(await store.setState(seen.id, "verified", refiled.createdAt)).toBe(true);
  });

  it("does not overwrite another moderator's decision", async () => {
    const claim = await store.claim(fields());
    expect(await store.setState(claim.id, "rejected", claim.createdAt)).toBe(true);
    expect(await store.setState(claim.id, "verified", claim.createdAt)).toBe(false);
    expect((await store.getForAccountVenue("acct-1", "venue-1"))?.verificationState).toBe("rejected");
  });
});

describe("memoryVenueOperatorStore", () => {
  it("files a pending claim and reads it back for the account+venue", async () => {
    const dto = await memoryVenueOperatorStore.claim(fields());
    expect(dto.verificationState).toBe("pending");
    const found = await memoryVenueOperatorStore.getForAccountVenue("acct-1", "venue-1");
    expect(found?.evidenceKind).toBe("email-domain");
  });

  it("is idempotent per (account, venue): a re-claim reopens the same row", async () => {
    const first = await memoryVenueOperatorStore.claim(fields());
    await memoryVenueOperatorStore.setState(first.id, "rejected", first.createdAt, "no proof");
    const second = await memoryVenueOperatorStore.claim(
      fields({ evidenceNote: "new evidence" }),
    );
    expect(second.id).toBe(first.id);
    expect(second.verificationState).toBe("pending"); // reopened
    const queue = await memoryVenueOperatorStore.listForReview("pending");
    expect(queue).toHaveLength(1);
  });

  it("never demotes a verified operator who claims again", async () => {
    const first = await memoryVenueOperatorStore.claim(fields());
    await memoryVenueOperatorStore.setState(first.id, "verified", first.createdAt);
    const again = await memoryVenueOperatorStore.claim(fields({ evidenceNote: "again" }));
    expect(again.verificationState).toBe("verified");
    expect(await memoryVenueOperatorStore.isVerifiedOperator("acct-1", "venue-1")).toBe(true);
    expect(await memoryVenueOperatorStore.listForReview("pending")).toHaveLength(0);
  });

  it("isVerifiedOperator is false until the owner verifies, then true", async () => {
    const dto = await memoryVenueOperatorStore.claim(fields());
    expect(await memoryVenueOperatorStore.isVerifiedOperator("acct-1", "venue-1")).toBe(false);
    await memoryVenueOperatorStore.setState(dto.id, "verified", dto.createdAt);
    expect(await memoryVenueOperatorStore.isVerifiedOperator("acct-1", "venue-1")).toBe(true);
  });

  it("a revoked operator is no longer verified", async () => {
    const dto = await memoryVenueOperatorStore.claim(fields());
    await memoryVenueOperatorStore.setState(dto.id, "verified", dto.createdAt);
    await memoryVenueOperatorStore.setState(dto.id, "revoked", dto.createdAt);
    expect(await memoryVenueOperatorStore.isVerifiedOperator("acct-1", "venue-1")).toBe(false);
  });

  it("setState on an unknown id is false", async () => {
    expect(await memoryVenueOperatorStore.setState("nope", "verified", new Date().toISOString())).toBe(false);
  });
});

describe("supabaseVenueOperatorStore", () => {
  it("lists only verified operator accounts and distinguishes an empty audience", async () => {
    const claim = await supabaseVenueOperatorStore.claim(fields());
    expect(await supabaseVenueOperatorStore.verifiedOperatorAccountIds("venue-1")).toEqual([]);
    await supabaseVenueOperatorStore.setState(claim.id, "verified", claim.createdAt);
    expect(await supabaseVenueOperatorStore.verifiedOperatorAccountIds("venue-1")).toEqual(["acct-1"]);
    expect(await supabaseVenueOperatorStore.verifiedOperatorAccountIds("venue-other")).toEqual([]);
  });

  it.each([
    ["pin verified, pub revoked", "verified", "revoked", []],
    ["pin revoked, pub verified", "revoked", "verified", ["acct-1"]],
    ["pin verified, no claim at the pub", "verified", null, ["acct-1"]],
  ] as const)("gives the audience of a joined pub the claim under its current id: %s", async (_name, pin, pub, audience) => {
    const PIN = "venue-uk-n1";
    const file = path.join(mkdtempSync(path.join(tmpdir(), "operator-ids-")), "aliases.json");
    writeFileSync(file, JSON.stringify({ aliases: { [PIN]: "venue-1" } }));
    for (const store of [supabaseVenueOperatorStore, memoryVenueOperatorStore]) {
      // The two claims date from before the join, when each id was its own pub.
      for (const [venueId, state] of [[PIN, pin], ["venue-1", pub]] as const) {
        if (!state) continue;
        const claim = await store.claim(fields({ venueId }));
        await store.setState(claim.id, "verified", claim.createdAt);
        if (state === "revoked") await store.setState(claim.id, "revoked", claim.createdAt);
      }
      setVenueAliasesPathForTests(file);
      expect(await store.verifiedOperatorAccountIds("venue-1")).toEqual(audience);
      expect(await store.isVerifiedOperator("acct-1", "venue-1")).toBe(audience.length > 0);
      resetVenueAliasesForTests();
    }
  });

  it.each(["read", "schema"])("preserves a failed %s lookup instead of reporting no operators", async (failure) => {
    db.failReads = failure === "read";
    db.schemaMiss = failure === "schema";
    await expect(supabaseVenueOperatorStore.verifiedOperatorAccountIds("venue-1")).rejects.toThrow();
  });

  it("inserts, reopens on re-claim, and verifies", async () => {
    const first = await supabaseVenueOperatorStore.claim(fields());
    expect(db.rows).toHaveLength(1);
    await supabaseVenueOperatorStore.setState(first.id, "rejected", first.createdAt);
    // Re-claim the same pair → update in place (no second row), reopened pending.
    const second = await supabaseVenueOperatorStore.claim(fields({ evidenceNote: "again" }));
    expect(db.rows).toHaveLength(1);
    expect(second.id).toBe(first.id);
    expect(second.verificationState).toBe("pending");
    await supabaseVenueOperatorStore.setState(second.id, "verified", second.createdAt);
    expect(await supabaseVenueOperatorStore.isVerifiedOperator("acct-1", "venue-1")).toBe(true);
  });

  it("never demotes a verified operator who claims again", async () => {
    const first = await supabaseVenueOperatorStore.claim(fields());
    await supabaseVenueOperatorStore.setState(first.id, "verified", first.createdAt);
    const again = await supabaseVenueOperatorStore.claim(fields({ evidenceNote: "again" }));
    expect(again.verificationState).toBe("verified");
    expect(db.rows[0]?.verification_state).toBe("verified");
    expect(await supabaseVenueOperatorStore.isVerifiedOperator("acct-1", "venue-1")).toBe(true);
  });

  it.each<OperatorVerificationState>(["pending", "rejected", "revoked", "verified"])(
    "returns the correct claim after an insert conflicts with a %s claim",
    async (state) => {
      const createdAt = "2026-11-01T12:00:00.000Z";
      const refiledAt = "2026-11-02T12:00:00.000Z";
      let claimId = "";
      let reviewedAt: string | undefined;
      db.beforeInsert = async () => {
        const first = await supabaseVenueOperatorStore.claim(
          fields({ evidenceKind: "phone", evidenceNote: "Original evidence" }),
          Date.parse(createdAt),
        );
        claimId = first.id;
        for (const step of stepsTo[state]) {
          await supabaseVenueOperatorStore.setState(first.id, step, first.createdAt, "Moderator decision");
        }
        reviewedAt = (await supabaseVenueOperatorStore.getForAccountVenue("acct-1", "venue-1"))?.reviewedAt;
      };

      const again = await supabaseVenueOperatorStore.claim(
        fields({ evidenceNote: "New evidence" }),
        Date.parse(refiledAt),
      );

      expect(again).toEqual({
        id: claimId,
        venueId: "venue-1",
        verificationState: state === "verified" ? "verified" : "pending",
        evidenceKind: state === "verified" ? "phone" : "email-domain",
        evidenceNote: state === "verified" ? "Original evidence" : "New evidence",
        createdAt: state === "verified" ? createdAt : refiledAt,
        reviewedAt: state === "verified" ? reviewedAt : null,
        reviewerNote: state === "verified" ? "Moderator decision" : null,
      });
      expect(db.rows).toHaveLength(1);
      expect(await supabaseVenueOperatorStore.getForAccountVenue("acct-1", "venue-1")).toMatchObject({
        id: again.id,
        verificationState: again.verificationState,
        evidenceKind: again.evidenceKind,
        evidenceNote: again.evidenceNote,
        reviewedAt: again.reviewedAt ?? undefined,
        reviewerNote: again.reviewerNote ?? undefined,
      });
    },
  );

  it("lists the review queue by state", async () => {
    await supabaseVenueOperatorStore.claim(fields({ accountId: "a", venueId: "v1" }));
    await supabaseVenueOperatorStore.claim(fields({ accountId: "b", venueId: "v2" }));
    expect(await supabaseVenueOperatorStore.listForReview("pending")).toHaveLength(2);
  });

  it("throws on a hard write failure (route maps that to 503)", async () => {
    db.failWrites = true;
    await expect(supabaseVenueOperatorStore.claim(fields())).rejects.toThrow();
  });

  it("fails soft to memory on a schema miss (table not yet applied)", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    db.schemaMiss = true;
    const dto = await supabaseVenueOperatorStore.claim(fields());
    expect(dto.verificationState).toBe("pending");
    // The memory fallback holds it; a durable read also fails soft to memory.
    expect(await memoryVenueOperatorStore.getForAccountVenue("acct-1", "venue-1")).not.toBeNull();
    expect(await supabaseVenueOperatorStore.getForAccountVenue("acct-1", "venue-1")).not.toBeNull();
  });

  it("refuses claim and moderation memory fallbacks in deployed production", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    db.schemaMiss = true;

    await expect(supabaseVenueOperatorStore.claim(fields())).rejects.toThrow(
      /refusing process-memory write fallback.*0048/,
    );
    expect(await memoryVenueOperatorStore.getForAccountVenue("acct-1", "venue-1")).toBeNull();

    const seeded = await memoryVenueOperatorStore.claim(fields());
    await expect(supabaseVenueOperatorStore.setState(seeded.id, "verified", seeded.createdAt)).rejects.toThrow(
      /refusing process-memory write fallback.*0048/,
    );
    expect(await memoryVenueOperatorStore.isVerifiedOperator("acct-1", "venue-1")).toBe(false);
  });

  it("keeps schema-miss reads fail-soft in deployed production", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const seeded = await memoryVenueOperatorStore.claim(fields());
    await memoryVenueOperatorStore.setState(seeded.id, "verified", seeded.createdAt);
    db.schemaMiss = true;

    expect(await supabaseVenueOperatorStore.getForAccountVenue("acct-1", "venue-1")).not.toBeNull();
    expect(await supabaseVenueOperatorStore.isVerifiedOperator("acct-1", "venue-1")).toBe(true);
  });

  it("answers a venue by its current id's claim, never an older one under a former id", async () => {
    // The Sportsman, E15: its base row's id now aliases to the curated venue.
    const claimRow = (id: string, venueId: string, state: string, createdAt: string) => ({
      id,
      account_id: "acct-1",
      venue_id: venueId,
      verification_state: state,
      evidence_kind: "phone",
      evidence_note: "",
      created_at: createdAt,
    });
    db.rows = [
      claimRow("base-claim", "venue-uk-n269255191", "rejected", "2026-09-01T00:00:00.000Z"),
      claimRow("curated-claim", "venue-sy8k64", "verified", "2026-10-01T00:00:00.000Z"),
    ];
    expect(await supabaseVenueOperatorStore.isVerifiedOperator("acct-1", "venue-sy8k64")).toBe(true);
    expect(
      (await supabaseVenueOperatorStore.getForAccountVenue("acct-1", "venue-uk-n269255191"))?.id,
    ).toBe("curated-claim");
    db.rows = db.rows.map((row) =>
      row.id === "curated-claim" ? { ...row, verification_state: "revoked" } : { ...row, verification_state: "verified" },
    );
    expect(await supabaseVenueOperatorStore.isVerifiedOperator("acct-1", "venue-sy8k64")).toBe(false);
  });

  it("isVerifiedOperator fails closed (false) on a read wobble", async () => {
    // No matching row + not schemaMiss → maybeSingle returns null, not verified.
    expect(await supabaseVenueOperatorStore.isVerifiedOperator("ghost", "venue-x")).toBe(false);
  });
});
