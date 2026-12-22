// THE ROUTE THAT ANSWERS A `?place=` ARRIVAL MUST SHIP WITH THE PLACE INDEX.
//
// A `/map?place=…` arrival is resolved server-side against our own place index
// (lib/ukPlaceIndex.server.ts), by a path joined to process.cwd() at request
// time. Next traces only paths it can see statically, so it traces this one not
// at all, and whether the file is in the function is an accident of how Vercel
// grouped the routes — the same blind spot that made the freshness cron report
// every feed as "unknown" (__tests__/freshnessTracing.test.ts).
//
// `/map` itself is prerendered and revalidates its opening price evidence; the
// arrival is answered by the twin proxy.ts rewrites to (lib/mapDocumentTwin.ts),
// so THAT is the function the index has to be in. The route list is derived
// from the import graph, so this fence is what catches the declaration landing
// on the wrong one of the two.
//
// The failure hides itself twice over: an unresolved place answers as an
// ordinary London map, which is exactly what a bad `place` param is SUPPOSED to
// do. So the reader now logs and retries rather than caching an empty index,
// and this fence pins the declaration against the one path constant both the
// config and the reader import.

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UK_PLACE_INDEX_TRACING_INCLUDE } from "@/lib/ukPlaceIndexFile.mjs";
import { enabledVenuePackIncludes, venuePackIncludesFor } from "@/lib/cityVenuePacks.mjs";
import { MAP_DOCUMENT_TWIN_PATH } from "@/lib/mapDocumentTwin";
import { VENUE_MENU_ENRICHMENT_TRACING_INCLUDE } from "@/lib/venueMenuEnrichmentFile.mjs";
import { VENUE_ALIASES_TRACING_INCLUDES } from "@/lib/venueAliasesFile.mjs";

const MAP_ROUTE = MAP_DOCUMENT_TWIN_PATH;
const PRERENDERED_MAP_ROUTE = "/map";
// The fare-zone medians both map documents print, rolled up from the London
// slim pack (lib/zonePintIndex.server.ts). /map revalidates, so its render runs
// in a function too.
const ZONE_PINT_INDEX_INCLUDES = venuePackIncludesFor(["london"]);
const root = join(__dirname, "..");

vi.mock("server-only", () => ({}));
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof fs>();
  return { ...actual, readFileSync: vi.fn(actual.readFileSync) };
});

function tracingIncludes(): Record<string, string[]> {
  const out = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "const m = await import(process.argv[1]);" +
        "console.log(JSON.stringify(m.default('phase-production-build').outputFileTracingIncludes ?? null));",
      join(root, "next.config.mjs"),
    ],
    { cwd: root, encoding: "utf8" },
  );
  return JSON.parse(out) as Record<string, string[]>;
}

describe("map place-index tracing", () => {
  const includes = tracingIncludes();

  it("declares the place index the arrival twin opens at request time", () => {
    expect(
      includes?.[MAP_ROUTE],
      `${MAP_ROUTE} must declare the files it opens`,
    ).toBeDefined();
    expect(includes[MAP_ROUTE]).toContain(UK_PLACE_INDEX_TRACING_INCLUDE);
  });

  it("gives the prerendered /map its zone, opening prices and menus without the place index", () => {
    expect(new Set(includes?.[PRERENDERED_MAP_ROUTE])).toEqual(new Set([
      ...ZONE_PINT_INDEX_INCLUDES,
      ...enabledVenuePackIncludes(),
      "./data/generated/venue_detail_index.json",
      "./data/generated/venue_details.jsonl",
      ...VENUE_ALIASES_TRACING_INCLUDES,
      VENUE_MENU_ENRICHMENT_TRACING_INCLUDE,
      "./public/data/drink_price_updates/latest.json",
      "./public/data/food_price_updates/latest.json",
      "./data/generated/uk_price_index.bin",
      "./data/generated/reviewed_listings.json",
    ]));
  });

  it("traces nothing else into the arrival function", () => {
    expect([...(includes[MAP_ROUTE] ?? [])].sort()).toEqual(
      [UK_PLACE_INDEX_TRACING_INCLUDE, ...ZONE_PINT_INDEX_INCLUDES].sort(),
    );
  });
});

describe("map arrival place-index reads", () => {
  const indexedPlace = { name: "Sheffield", lat: 53.39, lng: -1.49 };
  const query = "?place=Sheffield&lat=53.38&lng=-1.47";
  const index = JSON.stringify({ places: [["Sheffield", 53.39, -1.49, "city"]] });

  beforeEach(() => vi.resetModules());
  afterEach(() => {
    vi.mocked(fs.readFileSync).mockReset();
    vi.restoreAllMocks();
  });

  function serveIndex(read: () => string) {
    vi.mocked(fs.readFileSync).mockImplementation((file) => {
      if (file !== join(root, "public/data/uk_base/places.json")) {
        throw new Error(`Unexpected place index: ${String(file)}`);
      }
      return read();
    });
  }

  it("resolves indexed coordinates from the declared runtime file", async () => {
    serveIndex(() => index);
    const { resolveUkPlaceMapArrival } = await import("@/lib/ukPlaceIndex.server");

    expect(resolveUkPlaceMapArrival(query)).toEqual(indexedPlace);
    expect(resolveUkPlaceMapArrival("?place=Unknown&lat=53.38&lng=-1.47")).toBeNull();
  });

  it.each(["missing", "malformed", "empty"])("recovers after a %s index becomes readable", async (failure) => {
    let readable = false;
    serveIndex(() => {
      if (readable) return index;
      if (failure === "missing") throw new Error("Index unavailable");
      return failure === "malformed" ? "{" : '{"places":[]}';
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { resolveUkPlaceMapArrival } = await import("@/lib/ukPlaceIndex.server");

    expect(resolveUkPlaceMapArrival(query)).toBeNull();
    expect(resolveUkPlaceMapArrival(query)).toBeNull();
    expect(errors.mock.calls).toEqual([[
      expect.stringContaining("public/data/uk_base/places.json is unreadable"),
      expect.any(Error),
    ]]);
    readable = true;
    expect(resolveUkPlaceMapArrival(query)).toEqual(indexedPlace);
  });
});
