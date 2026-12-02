import { afterEach, beforeEach, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  reads: [] as string[],
}));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  function query(table: string) {
    database.reads.push(table);
    let rows = [...(database.tables[table] ?? [])];
    let start = 0;
    let end = 499;
    const builder = {
      select: () => builder,
      in(field: string, values: unknown[]) {
        rows = rows.filter((row) => values.includes(row[field]));
        return builder;
      },
      eq(field: string, value: unknown) {
        rows = rows.filter((row) => row[field] === value);
        return builder;
      },
      not(field: string, _operator: string, value: unknown) {
        rows = rows.filter((row) => (row[field] ?? null) !== value);
        return builder;
      },
      gt(field: string, value: string) {
        rows = rows.filter((row) => String(row[field]) > value);
        return builder;
      },
      order(field: string) {
        rows.sort((a, b) => String(a[field]).localeCompare(String(b[field])));
        return builder;
      },
      range(from: number, to: number) {
        start = from;
        end = to;
        return builder;
      },
      limit(count: number) {
        end = count - 1;
        return builder;
      },
      then(resolve: (result: { data: Record<string, unknown>[]; error: null }) => unknown) {
        return Promise.resolve(resolve({ data: rows.slice(start, end + 1), error: null }));
      },
    };
    return builder;
  }
  return {
    ...actual,
    isSupabaseConfigured: () => true,
    getSupabaseAdmin: () => ({ from: query, rpc: query }),
    requireSupabaseAdmin: () => ({ from: query, rpc: query }),
  };
});

import { __resetMemoryProfileWithdrawals } from "@/lib/accountPublicAccess.server";
import { pintDropAuthorityKey } from "@/lib/pintDropAuthority.server";
import type { PintDrop } from "@/lib/pintDrops";
import { hasPublicPriceContributorBadge, hasVerifiedContributorBadge, verifiedPublicContributionIds } from "@/lib/verifiedContributor.server";

const venues = ["venue-cnzol4", "venue-1vle947", "venue-16pnwmm"];
const now = "2026-12-02T12:00:00.000Z";

beforeEach(() => {
  __resetMemoryProfileWithdrawals();
  database.tables = { profiles: [], profile_handle_aliases: [], pint_drops: [] };
  database.reads = [];
});

afterEach(() => __resetMemoryProfileWithdrawals());

function profile(handle: string, userId = handle) {
  database.tables.profiles!.push({ id: `profile-${userId}`, handle, user_id: userId, visibility: "public" });
  database.tables.profile_handle_aliases!.push({ id: handle, profile_id: `profile-${userId}`, handle });
}

function publicPrice(handle: string, userId = handle): PintDrop {
  return {
    id: `price-${handle}`, venueId: venues[0]!, handle,
    authorityKey: pintDropAuthorityKey(venues[0]!, userId),
    priceGbp: 5, measure: "pint", provenance: "contributor", drink: "Lager",
    passedDownNote: "", era: "", status: "visible", visibility: "public", createdAt: now,
  };
}

function confirm(handle: string, userId: string, venueId: string, suffix = venueId) {
  const id = `${handle}-${suffix}`;
  for (const peer of [false, true]) {
    database.tables.pint_drops!.push({
      id: peer ? `${id}-peer` : id, venue_id: venueId,
      handle: peer ? "independent" : handle,
      authority_key: pintDropAuthorityKey(venueId, peer ? "independent-account" : userId),
      status: "visible", visibility: peer ? "anonymous" : "public", provenance: "contributor",
      price_gbp: 5, measure: "pint", drink: "Lager", created_at: now,
      confirmation_id: id, confirmation_basis: "second_reporter",
      confirmed_at: now, confirming_drop_id: `${id}-peer`,
    });
  }
}

it("reads a 500-author list in batches when nobody has a track record", async () => {
  const drops = Array.from({ length: 500 }, (_, index) => {
    const handle = `drinker_${index}`;
    profile(handle);
    return publicPrice(handle);
  });
  expect(await verifiedPublicContributionIds(drops)).toEqual(new Set());
  expect(database.reads.length).toBeLessThan(30);
});

it("keeps exact attribution across renames and removes or restores reversed evidence", async () => {
  profile("current", "owner");
  profile("two_pubs");
  profile("self_checker");
  database.tables.profile_handle_aliases!.push({ id: "old", handle: "old", profile_id: "profile-owner" });
  for (const venue of venues) {
    confirm("old", "owner", venue);
    confirm("self_checker", "self_checker", venue);
  }
  for (const venue of venues.slice(0, 2)) confirm("two_pubs", "two_pubs", venue);
  confirm("two_pubs", "two_pubs", "venue-7dqmn6");
  for (const row of database.tables.pint_drops!) {
    if (String(row.id).startsWith("self_checker-") && String(row.id).endsWith("-peer")) {
      row.authority_key = pintDropAuthorityKey(String(row.venue_id), "self_checker");
    }
  }
  const own = publicPrice("old", "owner");
  const other = publicPrice("two_pubs");
  const self = publicPrice("self_checker");
  const impostor = { ...own, id: "impostor", authorityKey: pintDropAuthorityKey(own.venueId, "someone-else") };
  const anonymous: PintDrop = { ...own, id: "anonymous", visibility: "anonymous" };
  const drops = [own, other, self, impostor, anonymous];
  expect(await verifiedPublicContributionIds(drops)).toEqual(new Set([own.id]));
  expect(await hasPublicPriceContributorBadge(own)).toBe(true);

  const peer = database.tables.pint_drops!.find((row) => row.id === `old-${venues[2]}-peer`)!;
  peer.status = "hidden";
  expect(await verifiedPublicContributionIds(drops)).toEqual(new Set());
  peer.status = "visible";
  expect(await verifiedPublicContributionIds(drops)).toEqual(new Set([own.id]));
  database.tables.profiles![0]!.visibility = "private";
  expect(await verifiedPublicContributionIds(drops)).toEqual(new Set());
});

it("includes confirmation history after the first database page", async () => {
  profile("owner");
  for (let index = 0; index < 501; index++) confirm("owner", "owner", venues[0]!, `early-${index}`);
  confirm("owner", "owner", venues[1]!, "z-second");
  confirm("owner", "owner", venues[2]!, "z-third");
  const own = publicPrice("owner");
  expect(await verifiedPublicContributionIds([own])).toEqual(new Set([own.id]));
});

it("marks menu contributions without counting them as confirmed pint evidence", async () => {
  profile("owner");
  for (const venue of venues.slice(0, 2)) confirm("owner", "owner", venue);
  const menu: PintDrop = {
    ...publicPrice("owner"), id: "menu", priceGbp: null,
    menuPrices: [{ name: "Guinness", category: "beer", measure: "pint", measureLabel: "", pricePence: 500 }],
  };
  confirm("owner", "owner", venues[2]!);
  const third = database.tables.pint_drops!.find((row) => row.id === `owner-${venues[2]}`)!;
  third.price_gbp = null;
  third.menu_prices = menu.menuPrices;
  expect(await hasPublicPriceContributorBadge(menu)).toBe(false);
  third.price_gbp = 5;
  expect(await hasPublicPriceContributorBadge(menu)).toBe(true);
  expect(await hasPublicPriceContributorBadge({ ...menu, menuPrices: [] })).toBe(false);
  expect(await hasPublicPriceContributorBadge({ ...menu, visibility: "anonymous" })).toBe(false);
});

it("retains retired supporting evidence but excludes retired recipients", async () => {
  profile("owner");
  for (const venue of venues) confirm("owner", "owner", venue);
  const own = publicPrice("owner");
  const owner = { id: "profile-owner", handle: "owner", userId: "owner", visibility: "public" as const };
  const peer = database.tables.pint_drops!.find((row) => row.id === `owner-${venues[2]}-peer`)!;
  peer.author_retired_at = now;
  expect(await hasVerifiedContributorBadge(owner)).toBe(true);
  expect(await verifiedPublicContributionIds([own])).toEqual(new Set([own.id]));
  expect(await hasPublicPriceContributorBadge({ ...own, authorRetiredAt: now })).toBe(false);
  peer.status = "hidden";
  expect(await hasVerifiedContributorBadge(owner)).toBe(false);
  peer.status = "visible";
  expect(await hasVerifiedContributorBadge(owner)).toBe(true);
  const third = database.tables.pint_drops!.find((row) => row.id === `owner-${venues[2]}`)!;
  third.author_retired_at = now;
  expect(await hasVerifiedContributorBadge(owner)).toBe(false);
  expect(await verifiedPublicContributionIds([own])).toEqual(new Set());
});
