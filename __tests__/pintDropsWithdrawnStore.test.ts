// The Supabase Pint Drop store is the seam every server-rendered venue surface
// reads (the ledger and bar-tab pages pick it directly), so withdrawal is
// proved here against its public reads: a withdrawn author's named and
// anonymous drops leave the venue read and the legacy lane, while the author's
// own read (the account export) keeps them whole.

import { afterEach, describe, expect, it, vi } from "vitest";

const table = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));

vi.mock("@/lib/storeBackend", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storeBackend")>();
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "neq", "in", "not", "gte", "lt", "order", "limit", "range"]) {
    chain[method] = () => chain;
  }
  chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve({ data: table.rows, error: null }).then(resolve, reject);
  return { ...actual, admin: () => ({ from: () => chain }) };
});

import {
  __resetMemoryProfileWithdrawals,
  __setMemoryProfileWithdrawn,
} from "@/lib/accountPublicAccess.server";
import { supabaseDutyCensusStore } from "@/lib/dutyCensusStore.server";
import { supabasePintDropStore } from "@/lib/pintDropsStore";
import { __resetMemoryProfiles, __seedMemoryOwnedProfile } from "@/lib/profileStore";

function row(
  id: string,
  handle: string,
  visibility: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    venue_id: "withdrawal-test-venue",
    handle,
    drink: "",
    price_gbp: 4.2,
    passed_down_note: "",
    era: "",
    provenance: "contributor",
    status: "visible",
    visibility,
    created_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

afterEach(() => {
  __resetMemoryProfileWithdrawals();
  __resetMemoryProfiles();
  table.rows = [];
});

describe("supabasePintDropStore withdrawal", () => {
  it.each([
    { count: 499, complete: true },
    { count: 500, complete: false },
  ])("marks a $count-row history complete=$complete before anonymous rows are filtered", async ({ count, complete }) => {
    table.rows = Array.from({ length: count }, (_, index) => row(
      `drop-${index}`, "alice", index < 2 ? "public" : "anonymous",
    ));

    const history = await supabasePintDropStore.listVisibleHistory(
      "withdrawal-test-venue", { handle: "reader" }, "alice",
    );

    expect(history.complete).toBe(complete);
    expect(history.drops.map((drop) => drop.id).sort()).toEqual(["drop-0", "drop-1"]);
  });

  it("withholds a withdrawn author's named and anonymous drops from venue reads", async () => {
    __setMemoryProfileWithdrawn(__seedMemoryOwnedProfile("karansdad", "user-karansdad").id, true);
    table.rows = [
      row("named", "karansdad", "public"),
      row("anon", "karansdad", "anonymous"),
      row("alice", "alice", "public"),
    ];

    const venue = await supabasePintDropStore.listVisible("withdrawal-test-venue");
    expect(venue.map((drop) => drop.id)).toEqual(["alice"]);

    table.rows = [row("legacy-named", "karansdad", "legacy"), row("legacy-alice", "alice", "legacy")];
    const legacy = await supabasePintDropStore.listLegacyForVenue("withdrawal-test-venue");
    expect(legacy.map((drop) => drop.id)).toEqual(["legacy-alice"]);
  });

  it("keeps the withdrawn author's own drops in their export read", async () => {
    __setMemoryProfileWithdrawn(__seedMemoryOwnedProfile("karansdad", "user-karansdad").id, true);
    table.rows = [row("named", "karansdad", "public"), row("anon", "karansdad", "anonymous")];

    const own = await supabasePintDropStore.listVisible(
      "withdrawal-test-venue",
      { handle: "karansdad" },
      "karansdad",
    );
    expect(own.map((drop) => drop.id).sort()).toEqual(["anon", "named"]);
  });

  it("leaves a withdrawn author's drops out of the duty census count", async () => {
    __setMemoryProfileWithdrawn(__seedMemoryOwnedProfile("karansdad", "user-karansdad").id, true);
    const inCensus = { created_at: "2026-11-20T19:00:00.000Z" };
    table.rows = [
      row("named", "karansdad", "public", inCensus),
      row("anon", "karansdad", "anonymous", inCensus),
      row("alice", "alice", "public", inCensus),
      row("bob", "bob", "anonymous", inCensus),
      row("friends", "carol", "friends", inCensus),
      row("unpriced", "dave", "public", { ...inCensus, price_gbp: null }),
    ];

    await expect(supabaseDutyCensusStore.count()).resolves.toBe(2);
    const observations = await supabaseDutyCensusStore.observations(Date.parse("2027-02-01T12:00:00Z"));
    expect(observations.map((drop) => drop.id)).not.toContain("anon");
    expect(observations.map((drop) => drop.id)).not.toContain("named");
    expect(observations.map((drop) => drop.id)).toContain("bob");
  });
});
