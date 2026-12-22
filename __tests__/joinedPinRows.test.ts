import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readCommunityPricesWithStatus } from "@/lib/communityPriceStore";
import { DAY_MS } from "@/lib/dayMs";
import { memoryIdentityHandleStore } from "@/lib/identityHandleStore";
import { pintDropAuthorityKey } from "@/lib/pintDropAuthority.server";
import { runSecondReporterPass } from "@/lib/pintDropConfirm.server";
import { __resetPintDrops, addPintDrop, type PintDrop } from "@/lib/pintDrops";
import { memoryPintDropStore } from "@/lib/pintDropsStore";
import { publicPricedDropsByVenue } from "@/lib/publicPintDropPrices.server";
import { memoryRatingsStore } from "@/lib/ratingsStore";
import { memorySavedPubsStore } from "@/lib/savedPubsStore";
import { loadVenueAliasResolver, resetVenueAliasesForTests, setVenueAliasesPathForTests } from "@/lib/venueAliases";

// A base pin that the data build joined to one of our pubs. Rows a person wrote
// at the pin are read, counted and removed at the pub.

const PIN = "venue-uk-n900000001";
const PUB = "venue-joined-pub";
const OTHER_PIN = "venue-uk-n900000002";
const OTHER_PUB = "venue-other-joined-pub";
const NOW = Date.parse("2026-12-22T12:00:00.000Z");

const dir = mkdtempSync(path.join(tmpdir(), "joined-pin-"));
const aliases = path.join(dir, "aliases.json");
const joined = path.join(dir, "joined.json");
writeFileSync(aliases, JSON.stringify({ aliases: {} }));
writeFileSync(joined, JSON.stringify({ joined: { n900000001: PUB, n900000002: OTHER_PUB } }));

const accountsBehind = (accounts: Record<string, string>) =>
  vi.spyOn(memoryIdentityHandleStore, "aliasProfileIds").mockResolvedValue(new Map(Object.entries(accounts)));

function log(id: string, venueId: string, account: string, handle: string, daysAgo: number): PintDrop {
  return {
    id, venueId, handle, drink: "Pint", measure: "pint", priceGbp: 4.2, passedDownNote: "", era: "",
    provenance: "contributor", status: "visible", visibility: "public",
    createdAt: new Date(NOW - daysAgo * DAY_MS).toISOString(),
    authorityKey: pintDropAuthorityKey(venueId, account),
  } as PintDrop;
}

beforeEach(() => {
  __resetPintDrops();
  setVenueAliasesPathForTests(aliases, joined);
});
afterEach(() => {
  vi.restoreAllMocks();
  resetVenueAliasesForTests();
});

describe("prices logged at a joined pin", () => {
  it("count at the pub, where a second drinker confirms them", async () => {
    accountsBehind({});
    addPintDrop(log("old", PIN, "account-a", "ada", 3));
    addPintDrop(log("new", PUB, "account-b", "bob", 0));
    expect([...(await publicPricedDropsByVenue([PUB])).keys()]).toEqual([PUB]);
    const outcome = await runSecondReporterPass(PUB, NOW, pintDropAuthorityKey(PUB, "account-b"), "new");
    expect(outcome.status).toBe("confirmed");
  });

  it.each([
    ["under one name", "ada", {}],
    ["after a change of name", "ada_new", { ada: "profile-a", ada_new: "profile-a" }],
  ])("never let one account confirm its own price, %s", async (_name, handle, accounts) => {
    accountsBehind(accounts);
    addPintDrop(log("old", PIN, "account-a", "ada", 3));
    addPintDrop(log("new", PUB, "account-a", handle, 0));
    const outcome = await runSecondReporterPass(PUB, NOW, pintDropAuthorityKey(PUB, "account-a"), "new");
    expect(outcome.status).toBe("same_reporter");
    const keys = (await publicPricedDropsByVenue("all")).get(PUB)!.map((drop) => drop.authorityKey);
    expect(new Set(keys).size).toBe(1);
  });

  it("lose a backer when the accounts cannot be read", async () => {
    vi.spyOn(memoryIdentityHandleStore, "aliasProfileIds").mockRejectedValue(new Error("down"));
    addPintDrop(log("old", PIN, "account-a", "ada", 3));
    addPintDrop(log("new", PUB, "account-b", "bob", 0));
    expect((await runSecondReporterPass(PUB, NOW)).status).toBe("awaiting_second_drinker");
  });

  it("read the accounts of every pub and person at once", async () => {
    const read = accountsBehind({});
    for (let person = 0; person < 20; person += 1) {
      for (const venueId of [PIN, PUB, OTHER_PIN, OTHER_PUB]) {
        addPintDrop(log(`${venueId}-${person}`, venueId, `account-${person}`, `person_${person}`, person));
      }
    }
    expect((await publicPricedDropsByVenue("all")).size).toBe(2);
    expect(read).toHaveBeenCalledTimes(1);
  });
});

it.each([
  ["missing", () => path.join(dir, "missing.json")],
  ["circular", () => {
    const file = path.join(dir, "circular.json");
    writeFileSync(file, JSON.stringify({ joined: { n1: "venue-uk-n2", n2: "venue-uk-n1" } }));
    return file;
  }],
])("reports a failed read when the joins are %s, and never no rows", async (_name, broken) => {
  addPintDrop(log("old", PIN, "account-a", "ada", 3));
  setVenueAliasesPathForTests(aliases, broken());
  await expect(publicPricedDropsByVenue([PUB])).rejects.toThrow("Venue ids unavailable");
  await expect(memoryPintDropStore.listVisible(PUB)).rejects.toThrow("Venue ids unavailable");
  await expect(memoryRatingsStore.rate({ kind: "venue", ref: PUB, handle: "ada", rating: 4 })).rejects.toThrow("Venue ids unavailable");
  expect(await memorySavedPubsStore.readSaved({ handle: "ada" })).toEqual({ status: "unavailable" });
  expect(await readCommunityPricesWithStatus(PUB)).toEqual({ prices: [], degraded: true });
  // The listed data does not use the joins, so it still answers.
  expect((await loadVenueAliasResolver({ joined: false })).status).toBe("ready");
  setVenueAliasesPathForTests(aliases, joined);
  expect((await memoryRatingsStore.summaryFor("venue", [PUB]))[PUB]).toMatchObject({ count: 0 });
});

it("shows a pub saved under both ids once, and one unsave removes both rows", async () => {
  const handle = "joined-saver";
  setVenueAliasesPathForTests(aliases);
  for (const venueId of [PIN, PUB]) await memorySavedPubsStore.toggleSaved({ handle, venueId, listType: "want_to_go", wanted: true });
  expect(await memorySavedPubsStore.listSaved({ handle })).toHaveLength(2);

  setVenueAliasesPathForTests(aliases, joined);
  expect((await memorySavedPubsStore.listSaved({ handle })).map((row) => row.venueId)).toEqual([PUB]);
  await memorySavedPubsStore.toggleSaved({ handle, venueId: PUB, listType: "want_to_go", wanted: false });

  setVenueAliasesPathForTests(aliases);
  expect(await memorySavedPubsStore.listSaved({ handle })).toEqual([]);
});
