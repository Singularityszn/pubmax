import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/uk-base/[id]/route";
import { parseUkBaseRestoreResponse } from "@/components/map/pubmap/useUkBaseStreaming";
import {
  __resetCommunityPrices,
  readCommunityPricesWithStatus,
  submitCommunityPrice,
} from "@/lib/communityPriceStore";
import { __resetMemoryPriceTrustEvents } from "@/lib/priceTrustEventStore";
import { __resetMemoryOccupancyReports } from "@/lib/occupancyStore";
import { __resetPintDrops, addPintDrop } from "@/lib/pintDrops";
import type { PintDrop } from "@/lib/pintDropShared";
import { memoryPintDropStore } from "@/lib/pintDropsStore";
import { __resetMemoryRatings } from "@/lib/ratingsStore";
import { __resetVenueOperators } from "@/lib/venueOperatorsStore";
import { __resetVisitReports } from "@/lib/visitReportsStore";
import { __resetMemorySavedPubs, memorySavedPubsStore } from "@/lib/savedPubsStore";
import { resolveStoredVenueForDisplay } from "@/lib/storedVenue.server";
import { resolveStoredVenue } from "@/lib/venueIndex";
import { lookupUkBasePub, resetUkBaseIndexForTests } from "@/lib/ukBaseIndex";
import { resetVenueAliasesForTests } from "@/lib/venueAliases";
import { reviewedLondonOwnerFor, ukBaseSelectionSuccessor } from "@/lib/pubMap";
import { loadVenueAliasMaps } from "@/lib/venueAliasMap";
import { resolveWritableVenueId } from "@/lib/venueWriteTarget.server";
import {
  planUkBaseVenueIdAliases,
  publishUkBaseWithAliases,
  ukBaseIdDepartures,
} from "../scripts/lib/ukBaseVenueIdAliases.mjs";

// A `venue-uk-*` id is the pub's OSM ref, so the 6 October OpenStreetMap
// refresh dropped the ids of pubs OSM redrew as new objects and of pubs that
// left OSM. Pint drops, saved lists and crawl stories store the id they were
// written under, so every one of them must still land on the same pub, or on
// a record that says the pub may have closed.

const THE_BELL = { old: "venue-uk-n2245308130", current: "venue-uk-w1565157826" };
const CROSS_KEYS = "venue-uk-n1377230368";
const THE_SPORTSMAN = { base: "venue-uk-n269255191", curated: "venue-sy8k64" };
// A curated pub that became a base pub: its stored references carry the curated id.
const YORKSHIRE_GREY = { curated: "venue-1mfpfl2", base: "venue-uk-w183024352" };
const UNNAMED_PUB = "venue-uk-w1502628727";
const NO_CURATED = new Set<string>();

function row(
  ref: string,
  name: string,
  lat: number,
  lng: number,
  address = "",
  curatedVenueId = "",
): unknown[] {
  return [ref, name, address, lat, lng, curatedVenueId];
}

describe("ukBaseIdDepartures", () => {
  it("keeps the reviewed Black Swan move local to Henley-in-Arden", () => {
    const old = row("n2172311801", "The Black Swan", 52.29615, -1.77819);
    const to = (lat: number, name: string) => ukBaseIdDepartures(
      [old], [row("n14441646527", name, lat, -1.77837, "23, High Street, B95 5AA")], NO_CURATED,
    )[0]?.to;
    expect(to(52.29546, "The Black Swan")).toBe("venue-uk-n14441646527");
    expect(to(52.29546, "The White Swan")).toBeNull();
    expect(to(52.291, "The Black Swan")).toBeNull();
  });

  it("keeps the Minster Court selection when the pub moves into the former Agenda record", () => {
    const address = "3, Mincing Lane, London, EC3R 7AA";
    const old = row("n9306966309", "Tank & Paddle Minster Court", 51.51092, -0.08133, address);
    const agenda = row("n259248888", "Agenda", 51.51089, -0.08119);
    const next = row("n259248888", "Tank & Paddle Minster Court", 51.51089, -0.08119, address);
    const departed = (target: unknown[]) => ukBaseIdDepartures([old, agenda], [target], NO_CURATED);
    expect(departed(next)).toMatchObject([{ from: "venue-uk-n9306966309", to: "venue-uk-n259248888" }]);
    expect(departed(agenda)).toMatchObject([{ to: null }]);
    expect(departed(row("n259248888", "Tank & Paddle Minster Court", 51.51089, -0.08119, "Mark Lane")))
      .toMatchObject([{ to: null }]);
  });

  it("follows a pub OSM redrew as a new object under its name within 50 m", () => {
    const node = row("n1", "The Bell", 51.5, -0.1);
    const way = row("w2", "The Bell", 51.5003, -0.1);
    expect(ukBaseIdDepartures([node], [way], NO_CURATED)).toMatchObject([
      { from: "venue-uk-n1", to: "venue-uk-w2" },
    ]);
  });

  it("names no successor for a same-named pub over 50 m away, or a different pub next door", () => {
    const node = row("n1", "The Bell", 51.5, -0.1);
    const far = row("w2", "The Bell", 51.5006, -0.1);
    const neighbour = row("w3", "The Crown", 51.5001, -0.1);
    expect(ukBaseIdDepartures([node], [far, neighbour], NO_CURATED)).toMatchObject([
      { from: "venue-uk-n1", to: null },
    ]);
  });

  it("never reads two unnamed pubs 50 m apart as one pub redrawn", () => {
    const gone = row("n1", "", 51.5, -0.1);
    const arrived = row("w2", "", 51.5003, -0.1);
    expect(ukBaseIdDepartures([gone], [arrived], NO_CURATED)).toMatchObject([
      { from: "venue-uk-n1", to: null },
    ]);
  });

  it("sends a row a still-listed curated venue owned to that venue, and only while it is listed", () => {
    const owned = row("n1", "The Sportsman", 51.54, 0.0, "", "venue-sy8k64");
    expect(ukBaseIdDepartures([owned], [], new Set(["venue-sy8k64"]))).toMatchObject([
      { from: "venue-uk-n1", to: "venue-sy8k64" },
    ]);
    expect(ukBaseIdDepartures([owned], [], NO_CURATED)).toMatchObject([
      { from: "venue-uk-n1", to: null },
    ]);
  });

  it("records nothing for an id the next rows still serve, as a pub or as a bar", () => {
    const pub = row("n1", "abode", 55.96, -3.17);
    const bar = [...row("n1", "Leith Wine Bar", 55.96, -3.17), "bar"];
    expect(ukBaseIdDepartures([pub], [bar], NO_CURATED)).toEqual([]);
  });
});

async function recordUkBaseVenueIdAliases(
  root: string,
  previousRows: unknown[][],
  nextRows: unknown[][],
  liveCuratedIds: ReadonlySet<string>,
): Promise<void> {
  const plan = await planUkBaseVenueIdAliases(root, previousRows, nextRows, liveCuratedIds);
  await publishUkBaseWithAliases({ root, doc: plan.doc, publishShards: async () => {} });
}

describe("planUkBaseVenueIdAliases and publishUkBaseWithAliases", () => {
  function aliasRoot(): string {
    const root = mkdtempSync(path.join(tmpdir(), "uk-base-aliases-"));
    mkdirSync(path.join(root, "public", "data"), { recursive: true });
    writeFileSync(
      path.join(root, "public", "data", "uk_base_venue_id_aliases.json"),
      JSON.stringify({ version: 1, aliases: {}, retired: {} }),
    );
    return root;
  }

  function aliasDoc(root: string): { aliases: Record<string, string>; retired: Record<string, unknown> } {
    return JSON.parse(
      readFileSync(path.join(root, "public", "data", "uk_base_venue_id_aliases.json"), "utf8"),
    );
  }

  const bellNode = row("n1", "The Bell", 51.5, -0.1);
  const bellWay = row("w2", "The Bell", 51.5003, -0.1);
  const bellRelation = row("r3", "The Bell", 51.5002, -0.1);
  const crossKeys = row("n9", "Cross Keys", 51.36, -2.03, "High Street, SN10 2PN");
  const joes = row("n8", "Joe's Bar", 54.9, -6.9);

  it("aliases a re-mapped pub and tombstones a pub that left OSM", async () => {
    const root = aliasRoot();
    await recordUkBaseVenueIdAliases(root, [bellNode, crossKeys, joes], [bellWay], NO_CURATED);
    expect(aliasDoc(root)).toMatchObject({
      aliases: { "venue-uk-n1": "venue-uk-w2" },
      retired: {
        "venue-uk-n9": { name: "Cross Keys", area: "High Street, SN10 2PN", lat: 51.36, lng: -2.03 },
        "venue-uk-n8": { name: "Joe's Bar", area: "United Kingdom", lat: 54.9, lng: -6.9 },
      },
    });
  });

  it("re-points an alias whose target is itself re-mapped, so no reader follows a chain", async () => {
    const root = aliasRoot();
    await recordUkBaseVenueIdAliases(root, [bellNode], [bellWay], NO_CURATED);
    await recordUkBaseVenueIdAliases(root, [bellWay], [bellRelation], NO_CURATED);
    expect(aliasDoc(root).aliases).toEqual({
      "venue-uk-n1": "venue-uk-r3",
      "venue-uk-w2": "venue-uk-r3",
    });
  });

  it("drops the alias and the tombstone of an id that comes back to OSM", async () => {
    const root = aliasRoot();
    await recordUkBaseVenueIdAliases(root, [bellNode, crossKeys], [bellWay], NO_CURATED);
    await recordUkBaseVenueIdAliases(root, [bellWay], [bellWay, bellNode, crossKeys], NO_CURATED);
    expect(aliasDoc(root)).toMatchObject({ aliases: {}, retired: {} });
  });

  it("fails, writing nothing, when a dropped id would resolve to nothing", async () => {
    const root = aliasRoot();
    const unplaced = row("n7", "Lost Arms", Number.NaN, -0.1);
    await expect(
      recordUkBaseVenueIdAliases(root, [unplaced, bellNode], [bellWay], NO_CURATED),
    ).rejects.toThrow("venue-uk-n7");
    expect(aliasDoc(root)).toMatchObject({ aliases: {}, retired: {} });
  });
});

describe("the committed UK base aliases", () => {
  beforeEach(() => {
    resetUkBaseIndexForTests();
    resetVenueAliasesForTests();
    __resetMemorySavedPubs();
  });

  it("opens an old id's shared link as the same pub under its current id", async () => {
    const lookup = await lookupUkBasePub(THE_BELL.old);
    expect(lookup.status === "ready" ? [lookup.pub.id, lookup.pub.name] : lookup).toEqual([
      THE_BELL.current,
      "The Bell",
    ]);

    const res = await GET(new Request(`http://localhost/api/uk-base/${THE_BELL.old}`), {
      params: Promise.resolve({ id: THE_BELL.old }),
    });
    expect(res.status).toBe(200);
    expect(parseUkBaseRestoreResponse(await res.json(), THE_BELL.old)).toMatchObject({
      id: THE_BELL.current,
      name: "The Bell",
    });
  });

  it("writes a price sent under an old id to the pub's current id", async () => {
    expect(await resolveWritableVenueId(THE_BELL.old, { pubsOnly: true })).toEqual({
      ok: true,
      venueId: THE_BELL.current,
    });
  });

  it("answers a saved pub stored under an old id under the pub's current id", async () => {
    await memorySavedPubsStore.toggleSaved({
      handle: "walker",
      venueId: THE_BELL.old,
      listType: "Want to Visit",
    });
    const read = await memorySavedPubsStore.readSaved({ handle: "walker" });
    expect(read.status === "ready" ? read.rows : []).toMatchObject([
      { venueId: THE_BELL.current, venueMapUrl: expect.stringContaining(THE_BELL.current) },
    ]);
  });

  it("names a live base pub's stored reference as that pub, under its current id", async () => {
    expect(await resolveStoredVenueForDisplay(THE_BELL.old)).toMatchObject({ id: THE_BELL.current, name: "The Bell" });
    expect(await resolveStoredVenueForDisplay(YORKSHIRE_GREY.curated)).toMatchObject({
      id: YORKSHIRE_GREY.base,
      name: "Yorkshire Grey",
    });
    expect((await resolveStoredVenueForDisplay(YORKSHIRE_GREY.curated))?.retired).toBeUndefined();
  });

  it("gives a base pub's name to no price or recognition decision, and never the unnamed label", async () => {
    // The bill check and the contributor badge read this lookup: a base pub's name alone is no evidence.
    expect(await resolveStoredVenue(THE_BELL.current)).toBeNull();
    expect(await resolveStoredVenue(YORKSHIRE_GREY.curated)).toBeNull();
    expect((await lookupUkBasePub(UNNAMED_PUB)).status).toBe("ready");
    expect(await resolveStoredVenueForDisplay(UNNAMED_PUB)).toBeNull();
  });

  it("names a retired pub's stored reference as that pub, noted as possibly closed", async () => {
    expect(await resolveStoredVenueForDisplay(CROSS_KEYS)).toMatchObject({
      id: CROSS_KEYS,
      name: "Cross Keys",
      retired: true,
    });
    await memorySavedPubsStore.toggleSaved({
      handle: "walker",
      venueId: CROSS_KEYS,
      listType: "Want to Visit",
    });
    const read = await memorySavedPubsStore.readSaved({ handle: "walker" });
    expect(read.status === "ready" ? read.rows.map((saved) => saved.venueName) : []).toEqual([
      "Cross Keys (may have closed)",
    ]);
  });

  it("answers a curated-owned base id as its still-listed curated venue, open, and writable", async () => {
    expect(await resolveStoredVenueForDisplay(THE_SPORTSMAN.base)).toMatchObject({
      id: THE_SPORTSMAN.curated,
      name: "The Sportsman",
    });
    expect((await resolveStoredVenueForDisplay(THE_SPORTSMAN.base))?.retired).toBeUndefined();
    expect(await resolveWritableVenueId(THE_SPORTSMAN.base, { pubsOnly: true })).toEqual({
      ok: true,
      venueId: THE_SPORTSMAN.curated,
    });
  });

  it("lands no write and no map pin on a retired pub", async () => {
    expect((await lookupUkBasePub(CROSS_KEYS)).status).toBe("missing");
    expect((await resolveWritableVenueId(CROSS_KEYS)).ok).toBe(false);
  });
});

describe("parseUkBaseRestoreResponse", () => {
  const current = {
    id: THE_BELL.current,
    name: "The Bell",
    address: "",
    lat: 51.5,
    lng: -0.1,
    curatedVenueId: "",
  };

  it("accepts the successor only when the answer names the requested id as its former id", () => {
    expect(
      parseUkBaseRestoreResponse({ pub: current, formerId: THE_BELL.old }, THE_BELL.old),
    ).toMatchObject({ id: THE_BELL.current });
    expect(parseUkBaseRestoreResponse({ pub: current }, THE_BELL.old)).toBeNull();
    expect(
      parseUkBaseRestoreResponse({ pub: current, formerId: "venue-uk-n1" }, THE_BELL.old),
    ).toBeNull();
  });
});

describe("community reads follow a venue's former ids", () => {
  const ORIGINAL_SUPABASE_URL = process.env.SUPABASE_URL;
  const ORIGINAL_SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

  beforeEach(() => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    resetVenueAliasesForTests();
    __resetCommunityPrices();
    __resetMemoryPriceTrustEvents();
  });

  afterEach(() => {
    __resetCommunityPrices();
    __resetMemoryPriceTrustEvents();
    if (ORIGINAL_SUPABASE_URL === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = ORIGINAL_SUPABASE_URL;
    if (ORIGINAL_SUPABASE_SERVICE_ROLE_KEY === undefined) {
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    } else {
      process.env.SUPABASE_SERVICE_ROLE_KEY = ORIGINAL_SUPABASE_SERVICE_ROLE_KEY;
    }
  });

  it("serves a price stored under a former id on the pub's current id", async () => {
    await submitCommunityPrice(
      { venueId: THE_BELL.old, drinkCategory: "beer", priceGbp: 5.4, actor: "a" },
      1_000,
    );
    const read = await readCommunityPricesWithStatus(THE_BELL.current, 2_000);
    expect(read.prices).toMatchObject([
      { venueId: THE_BELL.current, drinkCategory: "beer", priceGbp: 5.4 },
    ]);
  });

  it("counts two drinkers under the old and the current id as one pub's corroboration", async () => {
    await submitCommunityPrice(
      { venueId: THE_BELL.old, drinkCategory: "beer", priceGbp: 5.4, actor: "a" },
      1_000,
    );
    await submitCommunityPrice(
      { venueId: THE_BELL.current, drinkCategory: "beer", priceGbp: 5.4, actor: "b" },
      2_000,
    );
    const read = await readCommunityPricesWithStatus(THE_BELL.old, 3_000);
    expect(read.prices).toHaveLength(1);
    expect(read.prices[0]).toMatchObject({ venueId: THE_BELL.current, corroborations: 2 });
  });
});

describe("every per-venue store read follows a venue's former ids", () => {
  const ORIGINAL_SUPABASE_URL = process.env.SUPABASE_URL;
  const ORIGINAL_SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const NOW = Date.parse("2026-10-06T20:00:00.000Z");

  beforeEach(() => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    resetVenueAliasesForTests();
    __resetPintDrops();
    __resetVisitReports();
    __resetMemoryOccupancyReports();
    __resetMemoryRatings();
    __resetVenueOperators();
  });

  afterEach(() => {
    if (ORIGINAL_SUPABASE_URL === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = ORIGINAL_SUPABASE_URL;
    if (ORIGINAL_SUPABASE_SERVICE_ROLE_KEY === undefined) {
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    } else {
      process.env.SUPABASE_SERVICE_ROLE_KEY = ORIGINAL_SUPABASE_SERVICE_ROLE_KEY;
    }
  });

  function bellDrop(overrides: Partial<PintDrop>): PintDrop {
    return {
      id: "drop-before-refresh",
      venueId: THE_BELL.old,
      handle: "drinker-a",
      drink: "Bitter",
      priceGbp: 5.4,
      passedDownNote: "",
      era: "",
      provenance: "contributor",
      status: "visible",
      visibility: "public",
      createdAt: new Date(NOW - 60_000).toISOString(),
      ...overrides,
    };
  }

  it("answers a live confirmation under a former id for the current id asked", async () => {
    addPintDrop(
      bellDrop({
        confirmation: {
          confirmationId: "conf-1",
          basis: "second_reporter",
          confirmedAt: new Date(NOW - 30_000).toISOString(),
        },
      } as Partial<PintDrop>),
    );
    addPintDrop(
      bellDrop({
        id: "confirming-drop",
        venueId: THE_BELL.current,
        confirmation: {
          confirmationId: "conf-1",
          basis: "second_reporter",
          confirmedAt: new Date(NOW - 30_000).toISOString(),
        },
      }),
    );
    const dated = await memoryPintDropStore.listConfirmedVenueIds([THE_BELL.current], NOW);
    expect([...dated]).toEqual([THE_BELL.current]);
  });
});

describe("a shared /map?sel= link to a dropped base id", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("opens the curated owner, notes a closed pub, and leaves base remaps to the base layer", async () => {
    vi.stubGlobal(
      "fetch",
      async (url: string) =>
        new Response(readFileSync(path.join(process.cwd(), "public", url), "utf8"), { status: 200 }),
    );
    const maps = await loadVenueAliasMaps();
    expect(maps.read).toBe(true);
    expect(ukBaseSelectionSuccessor(maps, THE_SPORTSMAN.base)).toEqual({
      kind: "curated",
      venueId: THE_SPORTSMAN.curated,
    });
    expect(ukBaseSelectionSuccessor(maps, CROSS_KEYS)).toEqual({ kind: "retired", name: "Cross Keys" });
    expect(ukBaseSelectionSuccessor(maps, THE_BELL.old)).toBeNull();
    expect(ukBaseSelectionSuccessor(maps, THE_BELL.current)).toBeNull();
    expect(ukBaseSelectionSuccessor(maps, THE_SPORTSMAN.curated)).toBeNull();
  });

  it("opens the combined London menu only when the pin repeats the owner's dated pint", () => {
    const id = "venue-uk-n264796527";
    const owner = "venue-ox29s4";
    const pub = { id, curatedVenueId: owner, listedPint: [500, "2026-12-15"] };
    const listing = {
      bundlePint: true,
      fairPint: [500, "https://example.org/bar", "2026-12-15T00:00:00.000Z"],
      priceObservedAt: "2026-12-15",
    } as const;
    const loaded = new Map([[owner, listing]]);

    expect(reviewedLondonOwnerFor(id, pub, loaded)).toBe(owner);
    expect(reviewedLondonOwnerFor(id, pub, new Map())).toBe("");
    expect(reviewedLondonOwnerFor(id, pub, new Map([[owner, {}]]))).toBe("");
    expect(reviewedLondonOwnerFor(id, { ...pub, curatedVenueId: "venue-other" }, loaded)).toBe("");
    for (const listedPint of [[505, "2026-12-15"], [500, "2026-12-14"], [500, ""], ["500", "2026-12-15"]]) {
      expect(reviewedLondonOwnerFor(id, { ...pub, listedPint }, loaded)).toBe("");
    }
    const unlisted = { ...listing, bundlePint: undefined };
    expect(reviewedLondonOwnerFor(id, pub, new Map([[owner, unlisted]]))).toBe("");
  });

  it("opens a reviewed London owner only for its exact base pub once both have loaded", async () => {
    vi.stubGlobal(
      "fetch",
      async (url: string) =>
        new Response(readFileSync(path.join(process.cwd(), "public", url), "utf8"), { status: 200 }),
    );
    const maps = await loadVenueAliasMaps();
    const base = "venue-uk-n30793153";
    const owner = "venue-1g1ttqf";
    const calf = { id: "venue-uk-n248921525", curatedVenueId: "venue-1ye2id6" };
    const pub = { id: base, curatedVenueId: owner };
    const loaded = new Map([[owner, {}], [calf.curatedVenueId, {}]]);

    expect(reviewedLondonOwnerFor(base, pub, loaded)).toBe(owner);
    expect(reviewedLondonOwnerFor(calf.id, calf, loaded)).toBe(calf.curatedVenueId);
    expect(ukBaseSelectionSuccessor(maps, base, owner)).toEqual({ kind: "curated", venueId: owner });

    expect(reviewedLondonOwnerFor(base, null, loaded)).toBe("");
    expect(reviewedLondonOwnerFor(base, pub, new Map())).toBe("");
    expect(reviewedLondonOwnerFor(calf.id, pub, loaded)).toBe("");
    expect(reviewedLondonOwnerFor(base, { id: base, curatedVenueId: calf.curatedVenueId }, loaded)).toBe("");
    expect(reviewedLondonOwnerFor(base, { ...pub, listedPint: [650, "2026-12-01"] }, loaded)).toBe("");
    expect(
      reviewedLondonOwnerFor("venue-uk-n1", { id: "venue-uk-n1", curatedVenueId: owner }, loaded),
    ).toBe("");

    expect(ukBaseSelectionSuccessor(maps, base)).toBeNull();
    expect(ukBaseSelectionSuccessor(maps, base, calf.curatedVenueId)).toBeNull();
    expect(ukBaseSelectionSuccessor(maps, calf.id, owner)).toBeNull();
    expect(ukBaseSelectionSuccessor({ ...maps, read: false }, base, owner)).toBeNull();
    expect(ukBaseSelectionSuccessor(maps, THE_SPORTSMAN.base, owner)).toEqual({
      kind: "curated",
      venueId: THE_SPORTSMAN.curated,
    });
    expect(ukBaseSelectionSuccessor(maps, CROSS_KEYS, owner)).toEqual({
      kind: "retired",
      name: "Cross Keys",
    });
    expect(ukBaseSelectionSuccessor(maps, THE_BELL.old, owner)).toBeNull();
  });

  it("says when the aliases could not be read, so empty maps are never taken as no successor", async () => {
    vi.resetModules();
    const fresh = await import("@/lib/venueAliasMap");
    vi.stubGlobal("fetch", async () => new Response("Service unavailable", { status: 503 }));
    const failed = await fresh.loadVenueAliasMaps();
    expect(failed.read).toBe(false);
    expect(ukBaseSelectionSuccessor(failed, THE_SPORTSMAN.base)).toBeNull();

    vi.stubGlobal(
      "fetch",
      async (url: string) =>
        new Response(readFileSync(path.join(process.cwd(), "public", url), "utf8"), { status: 200 }),
    );
    const retried = await fresh.loadVenueAliasMaps();
    expect(retried.read).toBe(true);
    expect(ukBaseSelectionSuccessor(retried, THE_SPORTSMAN.base)).toEqual({
      kind: "curated",
      venueId: THE_SPORTSMAN.curated,
    });
  });
});
