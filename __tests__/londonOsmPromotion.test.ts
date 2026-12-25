import { legacyOsmVenueKind } from "@/lib/legacyOsmVenueKind.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

// One point well inside Camden and one well inside Havering.

describe("the committed promotion keeps its evidence", () => {
  const ledger = JSON.parse(
    readFileSync(join(ROOT, "data/london_osm_promotion/ledger.json"), "utf8"),
  ) as {
    source: string;
    licence: string;
    promotions: Array<Record<string, unknown>>;
  };
  const app = JSON.parse(
    readFileSync(join(ROOT, "public/data/pint_prices_app_dataset.json"), "utf8"),
  ) as Array<Record<string, unknown>>;
  const byId = new Map(app.map((row) => [row.app_price_id, row]));

  it("gives every promoted pub an OSM id, its own website, a read time and an unpriced dataset row", () => {
    for (const entry of ledger.promotions) {
      expect(entry.osmId).toMatch(/^(node|way|relation)\/\d+$/);
      expect(String(entry.website)).toMatch(/^https?:\/\//);
      expect(Number.isFinite(Date.parse(String(entry.packFetchedAt)))).toBe(true);
      expect(Number.isFinite(Date.parse(String(entry.promotedAt)))).toBe(true);
      const row = byId.get(entry.appPriceId);
      expect(row, String(entry.name)).toBeDefined();
      expect(row?.price_gbp).toBeNull();
      expect(row?.source_datasets).toBe("london_osm_promotion");
      expect(String(row?.data_quality_notes)).toContain(String(entry.osmId));
    }
  });
});

const CLAPHAM_BARS = ["venue-5fcgge", "venue-1etf22r", "venue-19vsru5"];

describe("the published London venue kind", () => {
  // "Quiet pints in Clapham for 4" planned these three as pubs (#3272). Each
  // is a bar by its own listing, so the plan pool, which holds pubs only,
  // never offers them for a pints ask.
  it("keeps the reviewed Clapham bars out of the pub kind", async () => {
    const rows = JSON.parse(readFileSync(join(ROOT, "public/data/pint_prices_app_dataset.json"), "utf8"));
    for (const name of ["Cafe Sol", "Lotus Bar", "VennStreet Records"]) {
      const row = rows.find((candidate: { pub_name: string; primary_borough: string }) =>
        candidate.pub_name === name && candidate.primary_borough === "Lambeth");
      expect(legacyOsmVenueKind([row]), name).toBe("bar");
    }
    const slim = JSON.parse(readFileSync(join(ROOT, "public/data/venues_slim.json"), "utf8"));
    const kinds = new Map(slim.rows.map((row: { id: string; kind?: string }) => [row.id, row.kind]));
    for (const id of CLAPHAM_BARS) expect(kinds.get(id), id).toBe("bar");
    const { loadConciergeVenues } = await import("@/lib/concierge/venues.server");
    const pool = new Set((await loadConciergeVenues("london")).map(({ id }) => id));
    for (const id of CLAPHAM_BARS) expect(pool.has(id), id).toBe(false);
  });
});
