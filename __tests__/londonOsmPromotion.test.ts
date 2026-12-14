import { normalizeRows } from "@/lib/normalizeSlimVenues";
import { groupVenuePrices } from "@/lib/venues";
import { legacyOsmVenueKind } from "@/lib/legacyOsmVenueKind.mjs";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import {
  indexAppDataset,
  osmDatasetRow,
} from "@/scripts/lib/londonOsmDatasetRows.mjs";
import {
  PROMOTION_BATCH_CAP,
  readPromotionLedger,
  resolveBatchLimit,
  selectPromotions,
} from "@/scripts/lib/londonOsmPromotion.mjs";

const ROOT = process.cwd();
const boundaries = JSON.parse(
  readFileSync(join(ROOT, "data/london_boroughs_simplified.json"), "utf8"),
);

// One point well inside Camden and one well inside Havering.
const CAMDEN = { lat: 51.5392, lng: -0.1426 };
const HAVERING = { lat: 51.5779, lng: 0.2121 };

function pub(osmId: string, name: string, point: { lat: number; lng: number }, extra = {}) {
  return {
    osmId,
    name,
    amenity: "pub",
    lat: point.lat,
    lng: point.lng,
    address: `${name}, London`,
    website: `https://${name.toLowerCase().replace(/[^a-z]/g, "")}.co.uk/`,
    ...extra,
  };
}

const none = () => false;

describe("the bounded London OSM promotion", () => {
  it("holds the batch ceiling in code at 300", () => {
    expect(PROMOTION_BATCH_CAP).toBe(300);
    expect(resolveBatchLimit(undefined)).toBe(300);
    expect(resolveBatchLimit(50)).toBe(50);
    expect(resolveBatchLimit(5_000)).toBe(300);
    expect(() => resolveBatchLimit(0)).toThrow(/--limit/);
    expect(() => resolveBatchLimit("many")).toThrow(/--limit/);
  });

  it("takes only pubs that state a website, are not curated, and are not a chain's", () => {
    const osm = [
      pub("node/1", "The Plain Pub", CAMDEN),
      pub("node/2", "No Site", CAMDEN, { website: null }),
      pub("node/3", "Owned Already", CAMDEN, { curatedRef: { source: "curated-london-slim", id: "v" } }),
      pub("node/4", "Spoons Branch", CAMDEN, { website: "https://www.jdwetherspoon.com/pubs/x/" }),
      pub("node/5", "Not In London", { lat: 53.48, lng: -2.24 }),
      pub("node/6", "Bad Site", CAMDEN, { website: "not a url" }),
    ];
    const { picked, eligible } = selectPromotions(osm, [], { boundaries, isDuplicate: none });

    expect(picked.map((p) => p.pub.osmId)).toEqual(["node/1"]);
    expect(eligible).toBe(1);
  });

  it("never exceeds the cap or the requested limit", () => {
    const osm = Array.from({ length: 40 }, (_, i) =>
      pub(`node/${100 + i}`, `Pub ${String.fromCharCode(97 + (i % 26))}${i}`, CAMDEN),
    );
    expect(selectPromotions(osm, [], { boundaries, isDuplicate: none, limit: 7 }).picked).toHaveLength(7);
    expect(selectPromotions(osm, [], { boundaries, isDuplicate: none, limit: 9_999 }).picked).toHaveLength(40);
  });

  it("spreads the batch across boroughs, thinnest curated borough first", () => {
    const osm = [
      pub("node/10", "Camden One", CAMDEN),
      pub("node/11", "Camden Two", CAMDEN),
      pub("node/20", "Havering One", HAVERING),
      pub("node/21", "Havering Two", HAVERING),
    ];
    const app = Array.from({ length: 5 }, () => ({ primary_borough: "Camden" }));
    const { picked } = selectPromotions(osm, app, { boundaries, isDuplicate: none });

    expect(picked.map((p) => p.borough)).toEqual(["Havering", "Camden", "Havering", "Camden"]);
  });

  it("skips what the dataset already holds", () => {
    const osm = [pub("node/1", "Held Already", CAMDEN), pub("node/2", "Fresh Pub", CAMDEN)];
    const { picked } = selectPromotions(osm, [], {
      boundaries,
      isDuplicate: (id: string) => id === "node/1",
    });
    expect(picked.map((p) => p.pub.osmId)).toEqual(["node/2"]);
  });

  it("writes an unpriced row that names its OSM id, read time and licence", () => {
    const row = osmDatasetRow({
      seq: 7,
      pub: pub("node/99", "Evidence Arms", CAMDEN),
      borough: "Camden",
      fetchedAt: "2026-10-02T10:12:37.575Z",
      attribution: "© OpenStreetMap contributors",
      dataset: "london_osm_promotion",
      label: "London OSM promotion.",
    });

    expect(row.price_gbp).toBeNull();
    expect(row.app_price_id).toBe("app_price_000007");
    expect(row.website).toBe("https://evidencearms.co.uk/");
    expect(row.comment).toContain("node/99");
    expect(row.comment).toContain("© OpenStreetMap contributors");
    expect(row.data_quality_notes).toBe("london_osm_promotion|osm_overpass|node/99|sourced");
    expect(indexAppDataset([row]).isDuplicate("node/99", "Other", 0, 0)).toBe(true);
  });
});

describe("the promotion ledger reader", () => {
  it("treats a missing ledger as no promotions and a corrupt one as an error", async () => {
    const dir = mkdtempSync(join(tmpdir(), "promotion-ledger-"));
    try {
      await expect(readPromotionLedger(join(dir, "absent.json"))).resolves.toBeNull();
      writeFileSync(join(dir, "ok.json"), '{"promotions":[]}');
      await expect(readPromotionLedger(join(dir, "ok.json"))).resolves.toEqual({ promotions: [] });
      writeFileSync(join(dir, "corrupt.json"), "{not json");
      await expect(readPromotionLedger(join(dir, "corrupt.json"))).rejects.toThrow();
      await expect(readPromotionLedger(dir)).rejects.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // `npm run build:uk-base` reads the ledger under plain `node`, with no tsx
  // loader, so the module and everything it imports must load there too.
  it("loads and reads a ledger under plain node, as build:uk-base runs it", () => {
    const dir = mkdtempSync(join(tmpdir(), "promotion-ledger-plain-"));
    try {
      const ledgerPath = join(dir, "ledger.json");
      writeFileSync(ledgerPath, '{"promotions":[{"osmId":"node/1"}]}');
      const moduleUrl = pathToFileURL(join(ROOT, "scripts/lib/londonOsmPromotion.mjs")).href;
      const script = `const { readPromotionLedger } = await import(${JSON.stringify(moduleUrl)});
process.stdout.write(JSON.stringify(await readPromotionLedger(${JSON.stringify(ledgerPath)})));`;
      const env = { ...process.env };
      delete env.NODE_OPTIONS;
      const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
        cwd: ROOT,
        encoding: "utf8",
        env,
      });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({ promotions: [{ osmId: "node/1" }] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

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

  it("names its source and licence", () => {
    expect(ledger.source).toBe("OpenStreetMap");
    expect(ledger.licence).toBe("ODbL 1.0");
  });

  it("is about 300 pubs and one batch never passes the cap", () => {
    expect(ledger.promotions.length).toBeGreaterThan(250);
    expect(ledger.promotions.length).toBeLessThanOrEqual(PROMOTION_BATCH_CAP);
  });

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
  it("keeps the two steak restaurants visible without turning a beer into a meal price", () => {
    const raw = JSON.parse(readFileSync(join(ROOT, "public/data/pint_prices_app_dataset.json"), "utf8"));
    const slim = JSON.parse(readFileSync(join(ROOT, "public/data/venues_slim.json"), "utf8"));
    const pins = normalizeRows(slim.rows);
    const venues = groupVenuePrices(raw);
    for (const id of ["venue-ovr5wk", "venue-1myzicm"]) {
      const detail = venues.find((row) => row.id === id);
      const pin = pins.find((row) => row.id === id);
      for (const venue of [detail, pin]) {
        expect(venue).toMatchObject({ id, kind: "restaurant", cheapestPrice: null });
        expect(venue?.legacyOsmBar).toBeUndefined();
      }
      expect(detail?.prices.some((row) => row.price_gbp !== null)).toBe(true);
      expect(pin?.fairPint).toBeUndefined();
    }
  });

  it("keeps the source bar classification for the arena presence row", () => {
    const rows = JSON.parse(readFileSync(join(ROOT, "public/data/pint_prices_app_dataset.json"), "utf8"));
    const seed = JSON.parse(readFileSync(join(ROOT, "data/osm/outer_london_osm_pubs.json"), "utf8"));
    const arena = rows.find((row: { pub_name: string }) => row.pub_name === "ABBA Arena");
    expect(seed.pubs.find((pub: { osmId: string }) => pub.osmId === "node/9829140325").amenity).toBe("bar");
    expect(legacyOsmVenueKind([arena])).toBe("bar");
    expect(legacyOsmVenueKind([{ data_quality_notes: "outer_london_osm|osm_overpass|node/unknown|sourced" }])).toBeUndefined();
  });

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
