import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const durable = vi.hoisted(() => ({
  enabled: false,
  data: [] as unknown[],
  count: 0 as number | null,
  error: null as { message: string } | null,
  calls: [] as unknown[][],
  pintData: [] as unknown[] | null,
  pintCount: 0 as number | null,
  pintError: null as { message: string } | null,
  pintCalls: [] as unknown[][],
}));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => durable.enabled,
    requiresSupabaseStore: () => false,
    requireSupabaseAdmin: () => ({ from: (table: string) => {
      const pint = table === "pint_drops";
      const calls = pint ? durable.pintCalls : durable.calls;
      calls.push(["from", table]);
      const query = {
        select: (...args: unknown[]) => { calls.push(["select", ...args]); return query; },
        eq: (...args: unknown[]) => { calls.push(["eq", ...args]); return query; },
        in: (...args: unknown[]) => { calls.push(["in", ...args]); return query; },
        not: (...args: unknown[]) => { calls.push(["not", ...args]); return query; },
        gte: (...args: unknown[]) => { calls.push(["gte", ...args]); return query; },
        limit: async (limit: number) => {
          calls.push(["limit", limit]);
          return pint
            ? { data: durable.pintData, count: durable.pintCount, error: durable.pintError }
            : { data: durable.data, count: durable.count, error: durable.error };
        },
      };
      return query;
    } }),
  };
});

import {
  __resetCommunityPrices,
  readCurrentCommunityPriceActorCoverage,
} from "@/lib/communityPriceStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import { pintDropAuthorityKey } from "@/lib/pintDropAuthority.server";
import { resetVenueAliasesForTests, setVenueAliasesPathForTests } from "@/lib/venueAliases";

const THIRTY_DAYS_MS = 30 * 86_400_000;

const NOW = Date.parse("2026-08-16T18:00:00.000Z");
const ACTOR = "profile:coverage-owner";
const ACCOUNT_ID = "account-coverage-owner";
let aliasDirectory: string | undefined;

async function installAliases(): Promise<void> {
  aliasDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "mission-coverage-aliases-"));
  const file = path.join(aliasDirectory, "aliases.json");
  await fs.writeFile(file, JSON.stringify({ aliases: { "venue-former": "venue-current" } }));
  setVenueAliasesPathForTests(file);
}

function durableRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    venue_id: "venue-current",
    drink_category: "beer",
    submitted_at: new Date(NOW).toISOString(),
    actor: ACTOR,
    ...overrides,
  };
}

function pintRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    venue_id: "venue-current",
    authority_key: pintDropAuthorityKey("venue-current", ACCOUNT_ID),
    price_gbp: 4.2,
    created_at: new Date(NOW).toISOString(),
    ...overrides,
  };
}

beforeEach(() => {
  durable.enabled = false;
  durable.data = [];
  durable.count = 0;
  durable.error = null;
  durable.calls = [];
  durable.pintData = [];
  durable.pintCount = 0;
  durable.pintError = null;
  durable.pintCalls = [];
  __resetPintDrops();
  __resetCommunityPrices();
});

afterEach(async () => {
  resetVenueAliasesForTests();
  __resetCommunityPrices();
  __resetPintDrops();
  if (aliasDirectory) await fs.rm(aliasDirectory, { recursive: true, force: true });
  aliasDirectory = undefined;
});

describe("current mission actor coverage", () => {
  it("merges durable Pint Drop beer coverage with other Community Price categories", async () => {
    await installAliases();
    durable.enabled = true;
    durable.data = [durableRow(), durableRow({ drink_category: "wine" })];
    durable.count = 2;
    durable.pintData = [pintRow({ venue_id: "venue-former", authority_key: pintDropAuthorityKey("venue-former", ACCOUNT_ID) })];
    durable.pintCount = 1;

    await expect(readCurrentCommunityPriceActorCoverage(["venue-current", "venue-former"], ACTOR, ACCOUNT_ID, NOW)).resolves.toEqual({
      pairs: [
        { venueId: "venue-current", drinkCategory: "beer" },
        { venueId: "venue-current", drinkCategory: "wine" },
        { venueId: "venue-former", drinkCategory: "beer" },
        { venueId: "venue-former", drinkCategory: "wine" },
      ], degraded: false,
    });
    expect(durable.pintCalls).toEqual([
      ["from", "pint_drops"],
      ["select", "venue_id, authority_key, price_gbp, created_at", { count: "exact" }],
      ["in", "venue_id", ["venue-current", "venue-former"]],
      ["in", "authority_key", [pintDropAuthorityKey("venue-current", ACCOUNT_ID), pintDropAuthorityKey("venue-former", ACCOUNT_ID)]],
      ["not", "price_gbp", "is", null],
      ["gte", "created_at", new Date(NOW - THIRTY_DAYS_MS).toISOString()],
      ["limit", 200],
    ]);
  });

  it("distinguishes an honest durable empty from incomplete reads", async () => {
    durable.enabled = true;
    await expect(readCurrentCommunityPriceActorCoverage(["venue-current"], ACTOR, ACCOUNT_ID, NOW)).resolves.toEqual({ pairs: [], degraded: false });
    durable.count = 201;
    durable.data = [durableRow()];
    await expect(readCurrentCommunityPriceActorCoverage(["venue-current"], ACTOR, ACCOUNT_ID, NOW)).resolves.toEqual({ pairs: [], degraded: true });
    durable.count = null;
    await expect(readCurrentCommunityPriceActorCoverage(["venue-current"], ACTOR, ACCOUNT_ID, NOW)).resolves.toEqual({ pairs: [], degraded: true });
    durable.error = { message: "database unavailable" };
    await expect(readCurrentCommunityPriceActorCoverage(["venue-current"], ACTOR, ACCOUNT_ID, NOW)).resolves.toEqual({ pairs: [], degraded: true });
  });
});
