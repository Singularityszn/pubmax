import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { parseUkBaseShard } from "@/lib/ukBasePubs";
import { buildUkBasePubListModel } from "@/lib/mapVenueList";
import { outerLondonOwnerForPub } from "@/lib/outerLondonOwnership.mjs";
import { defined } from "@/__tests__/helpers/defined";

// The UK base layer carries `amenity=pub` AND `amenity=bar`. Both packs are
// committed (data/osm/uk/VENUES.md), so these fences read the shipped files
// rather than a fixture: a seed that shrinks, a cell that outgrows one
// viewport fetch, or a bar that loses its kind are the three ways this layer
// goes wrong without anybody seeing it.

const ROOT = path.resolve(__dirname, "..");
const UK_BASE_DIR = path.join(ROOT, "public", "data", "uk_base");

// The floors are the shipped counts rounded down, not targets. A refresh may
// add pubs; a refresh that LOSES a thousand of them is a broken pull.
// The seed less the pubs OSM maps twice, which ship as one pin.
// One cell is one viewport-triggered fetch, so this mirrors the builder's own
// ceiling (scripts/build_uk_base_shards.mjs). It comes down, never up.

function readJson(file: string): Record<string, unknown> {
  return JSON.parse(readFileSync(file, "utf8"));
}

function shardFiles(): { dir: string; files: string[] } {
  const manifest = readJson(path.join(UK_BASE_DIR, "manifest.json"));
  const urlPrefix = String(manifest.urlPrefix);
  const dir = path.join(UK_BASE_DIR, urlPrefix.replace("/data/uk_base/", ""));
  return { dir, files: readdirSync(dir).filter((name) => name.endsWith(".json")) };
}

describe("UK base shards", () => {
  // The packs are cut from the London slim index, so a curated venue that
  // enters the slim (a renewed famous bar) must be owned by its OSM bar row.
  // A pack cut before it arrived leaves that row unowned, and the map draws
  // a second, unpriced pin beside the curated one.
  it("owns every shipped bar that matches a curated London venue", () => {
    const slim = readJson(path.join(ROOT, "public", "data", "venues_slim.json"));
    const curated = slim.rows as Array<{ id: string; name: string; lat: number; lng: number }>;
    const { dir, files } = shardFiles();
    const unowned: string[] = [];
    for (const name of files) {
      for (const venue of parseUkBaseShard(readJson(path.join(dir, name)))) {
        if (venue.kind !== "bar" || venue.curatedVenueId) continue;
        const owner = outerLondonOwnerForPub(venue, curated);
        if (owner) unowned.push(`${venue.name} -> ${owner}`);
      }
    }
    expect(unowned).toEqual([]);
  });
});

describe("UK base rows", () => {
  it("reads an ie flag as an Irish venue priced in euros", () => {
    const pubs = parseUkBaseShard({
      version: 1,
      cell: "53.25_-6.25",
      pubs: [
        ["n1", "The Anchor", "1 Dock Road", 51.5, -0.1, ""],
        ["r3", "The Brazen Head", "Bridge Street, Dublin", 53.34, -6.27, "", "ie"],
        ["r4", "Dublin Bar", "1 Main Street, Dublin", 53.35, -6.28, "", "bar", "ie"],
      ],
    });
    expect(pubs.map((pub) => [pub.id, pub.kind, pub.currency])).toEqual([
      ["venue-uk-n1", "pub", undefined],
      ["venue-ie-r3", "pub", "EUR"],
      ["venue-ie-r4", "bar", "EUR"],
    ]);
  });

  it("never calls a bar a pub in the map list", () => {
    const model = buildUkBasePubListModel(
      [
        {
          id: "venue-uk-n2",
          name: "Nightjar",
          address: "129 City Road",
          lat: 51.53,
          lng: -0.09,
          curatedVenueId: "",
          kind: "bar",
        },
      ],
      null,
    );
    expect(defined(model.rows[0]).priceLabel).toMatch(/\bbar\b/i);
    expect(defined(model.rows[0]).priceLabel).not.toMatch(/\bpub\b/i);
  });
});
