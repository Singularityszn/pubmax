import { expectedClosedIds } from "@/__tests__/helpers/expectedClosures";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { fairPence } from "@/lib/fairPintPricing";
import { createSlimShardLoader } from "@/lib/slimShards";
import { getNightArea } from "@/lib/nightAreas";
import { nearbyPints } from "@/lib/nearbyPints";
import type { SlimVenue } from "@/lib/venuesSlim";

const root = path.resolve(__dirname, "..");
const revision = "0bde0a9d65b04ccbee5a985c6b327fedd848ebed";
afterEach(() => vi.unstubAllGlobals());

it("builds full-revision cells within the fixed budgets and reads every venue losslessly", async () => {
  const staging = mkdtempSync(path.join(root, ".test-slim-budget-"));
  try {
    mkdirSync(path.join(staging, "scripts"));
    mkdirSync(path.join(staging, "data"));
    mkdirSync(path.join(staging, "data/famous_venues"));
    mkdirSync(path.join(staging, "public/data"), { recursive: true });
    copyFileSync(path.join(root, "scripts/build_slim_index.mjs"), path.join(staging, "scripts/build_slim_index.mjs"));
    // Inputs are read-only links. All generated outputs belong to this isolated build.
    for (const file of ["lib", "node_modules", "scripts/lib"]) {
      symlinkSync(path.join(root, file), path.join(staging, file));
    }
    for (const file of ["osm", "amenities", "places_enrichment.json", "places_enrichment_uk_cities.json", "places_enrichment_london_extras.json", "places_enrichment_uk_cities_extras.json"]) {
      symlinkSync(path.join(root, "data", file), path.join(staging, "data", file));
    }
    for (const file of ["venue_menu_enrichment.json", "venue_id_aliases.json", "uk_prices"]) {
      symlinkSync(path.join(root, "public/data", file), path.join(staging, "public/data", file));
    }
    const famousObservedOn = "2026-11-22";
    const priceNow = Date.parse("2026-12-01T12:00:00Z");
    const observedOn = "2026-12-01";
    for (const file of ["bars.json", "late_food.json", "restaurants.json"]) {
      const seed = JSON.parse(readFileSync(path.join(root, "data/famous_venues", file), "utf8")) as Record<string, unknown>[];
      writeFileSync(path.join(staging, "data/famous_venues", file), JSON.stringify(seed.map((row) => ({
        ...row,
        observedAt: famousObservedOn,
        expiresAt: "2026-12-22",
      }))));
    }
    copyFileSync(path.join(root, "data/famous_venues/removed.json"), path.join(staging, "data/famous_venues/removed.json"));
    writeFileSync(path.join(staging, "scripts/clock.mjs"),
      `import { mock } from "node:test";\nmock.timers.enable({ apis: ["Date"], now: ${priceNow} });\n`);
    const raw = JSON.parse(readFileSync(path.join(root, "public/data/pint_prices_app_dataset.json"), "utf8"));
    raw.push({
      ...raw[0],
      app_price_id: "nearby-clock-fixture",
      pub_name: "Nearby Clock Test Pub",
      address: "1 Test Street, London",
      pub_url: "https://www.pint-prices.com/pub/1%20Test%20Street/Nearby%20Clock%20Test%20Pub",
      latitude: 51.51,
      longitude: -0.13,
      price_gbp: 2.5,
      pint_name: "Cask Ale",
      measure: "pint",
      scraped_at_values: observedOn,
    });
    writeFileSync(path.join(staging, "public/data/pint_prices_app_dataset.json"), JSON.stringify(raw));
    const lastSlim = JSON.parse(readFileSync(path.join(root, "public/data/venues_slim.json"), "utf8"));
    writeFileSync(path.join(staging, "public/data/venues_slim.json"), JSON.stringify({ ...lastSlim, generatedAt: famousObservedOn }));
    execFileSync(process.execPath, ["--import", "./scripts/clock.mjs", "scripts/build_slim_index.mjs"], {
      cwd: staging,
      env: { ...process.env, TSX_TSCONFIG_PATH: path.join(root, "tsconfig.json"), NEXT_PUBLIC_SW_VERSION: revision, DEPLOYMENT_VERSION: revision, GITHUB_SHA: revision },
      stdio: "pipe",
    });
    const text = (url: string) => readFileSync(path.join(staging, "public", url), "utf8");
    const manifestText = text("/data/venues_slim.manifest.json");
    const manifest = JSON.parse(manifestText);
    const canonical = JSON.parse(text("/data/venues_slim.json"));
    const expected = canonical.rows as SlimVenue[];
    const nearbyPack = JSON.parse(text("/data/nearby_london_prices.json"));
    const nearbyRows = rowsFromSlimPayload(nearbyPack) as SlimVenue[];
    const fresh = expected.find((row) => row.name === "Nearby Clock Test Pub")!;
    expect(fresh).toMatchObject({ cheapestPrice: 2.5, priceSource: "Pint Prices", priceObservedAt: observedOn });
    expect(canonical.generatedAt).toBe("2026-11-22T00:00:00.000Z");
    expect(Date.parse(observedOn)).toBeGreaterThan(Date.parse(canonical.generatedAt));
    expect(nearbyRows.find((row) => row.id === fresh.id)).toEqual({ ...fresh, cheapestPint: "Cask Ale" });
    const freshOrigin = { lat: 51.51, lng: -0.13 };
    expect(nearbyPints(nearbyRows, freshOrigin, { query: "Nearby Clock Test Pub" }))
      .toEqual([expect.objectContaining({ id: fresh.id, drink: "Cask Ale", price: 2.5, observedOn, source: "Pint Prices" })]);
    for (const origin of [freshOrigin, { lat: 51.54, lng: -0.14 }]) {
      for (const query of ["", "camden", "Nearby Clock Test Pub"]) {
        for (const maxPrice of [3, 6, Infinity]) {
          const options = { query, maxPrice };
          const reference = nearbyPints(expected, origin, options);
          expect(nearbyPints(nearbyRows, origin, options)).toEqual(reference.map((pub) => ({
            ...pub, drink: pub.drink ?? expect.any(String),
          })));
        }
      }
    }
    const expectedById = new Map(expected.map((row) => [row.id, row]));
    let bytes = Buffer.byteLength(manifestText);
    const decoded: SlimVenue[] = [];
    const payloads = new Map<string, unknown>();
    payloads.set("/data/venues_slim.manifest.json", manifest);
    payloads.set("/data/venues_slim.json", canonical);
    expect(manifest.revision).toBe(revision);
    for (const shard of manifest.shards) {
      const raw = text(shard.url);
      bytes += Buffer.byteLength(raw);
      expect(Buffer.byteLength(raw)).toBeLessThan(150 * 1024);
      const payload = JSON.parse(raw);
      payloads.set(shard.url, payload);
      expect(payload.revision).toBe(revision);
      expect(payload.d).toBe(canonical.d);
      // The codec is lossless over the shipped rows; expiry is judged by readers.
      const rows = rowsFromSlimPayload(payload) as SlimVenue[];
      expect(rows).toHaveLength(shard.count);
      for (const row of rows) expect(row).toEqual(expectedById.get(row.id));
      decoded.push(...rows);
    }
    // The oracle is the unencoded monolithic output, not the compacting function.
    expect(bytes).toBeLessThan(1200 * 1024);
    expect(decoded).toHaveLength(expected.length);
    expect(new Set(decoded.map((row) => row.id)).size).toBe(expected.length);

    // Exercise the map's browser consumer at the actual network boundary.
    const requests: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      requests.push(input);
      const payload = payloads.get(new URL(input, "https://pubmaxxing.com").pathname);
      return new Response(JSON.stringify(payload), { status: payload ? 200 : 404 });
    }));
    const loader = createSlimShardLoader("london", { bypassInFlight: true });
    const bounds = { west: -0.55, south: 51.26, east: 0.3, north: 51.72 };
    const loaded = await loader.inBounds(bounds);
    expect(requests.slice(1)).toEqual([`/data/venues_slim.json?v=${revision}`]);
    expect(loader.rowsDelivered(bounds)).toBe(true);
    expect(await loader.inBounds(bounds)).toEqual([]);
    // A distinct fetch isolates the fallback from the shared spatial read cache.
    const serve = globalThis.fetch;
    vi.stubGlobal("fetch", (input: string) => serve(input));
    payloads.set("/data/venues_slim.json", { ...canonical, d: "abcdefghijklmnopqrstuv" });
    requests.length = 0;
    const cells = createSlimShardLoader("london");
    expect(loaded).toEqual(await cells.inBounds(bounds));
    expect(requests).toHaveLength(2 + manifest.shards.length);
    // A matching snapshot alone cannot supply a cell with another content hash.
    vi.stubGlobal("fetch", (input: string) => serve(input));
    payloads.set("/data/venues_slim.json", canonical);
    const changed = manifest.shards.find((shard: { rowsHash?: string }) => shard.rowsHash);
    changed.rowsHash = changed.rowsHash === "aaaaaaaaaaaaaaaa" ? "bbbbbbbbbbbbbbbb" : "aaaaaaaaaaaaaaaa";
    const mismatch = createSlimShardLoader("london");
    await mismatch.inBounds(bounds);
    expect(mismatch.coverageComplete(bounds)).toBe(false);
    expect(mismatch.rowsDelivered(bounds)).toBe(false);
    expect(loader.coverageComplete(bounds)).toBe(true);
    const closed = expectedClosedIds();
    const visibleExpected = expected.filter((row) => !closed.has(row.id));
    expect(loaded).toHaveLength(visibleExpected.length);
    expect(loaded.some((row) => closed.has(row.id))).toBe(false);
    const now = Date.parse("2026-11-17T12:00:00Z");
    for (const ceiling of [400, 550, 700]) {
      const eligible = (rows: SlimVenue[]) => rows.filter((row) => (fairPence(row, now) ?? Infinity) <= ceiling).map((row) => row.id).sort();
      expect(eligible(loaded)).toEqual(eligible(visibleExpected));
      expect(eligible(loaded).length).toBeGreaterThanOrEqual(3);
    }
    const area = getNightArea("camden");
    const nearby = await loader.nearPoint(area.centre.lat, area.centre.lng, area.radiusKm);
    expect(nearby.status).toBe("ready");
    const inDrawCircle = (row: SlimVenue) => {
      const rad = Math.PI / 180;
      const a = Math.sin((row.lat - area.centre.lat) * rad / 2) ** 2
        + Math.cos(row.lat * rad) * Math.cos(area.centre.lat * rad) * Math.sin((row.lng - area.centre.lng) * rad / 2) ** 2;
      return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) <= area.radiusKm;
    };
    const drawIds = (rows: SlimVenue[]) => rows.filter((row) => inDrawCircle(row) && (fairPence(row, now) ?? Infinity) <= 550).map((row) => row.id).sort();
    expect(drawIds(nearby.rows)).toEqual(drawIds(visibleExpected));
    expect(drawIds(nearby.rows).length).toBeGreaterThanOrEqual(3);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
});
