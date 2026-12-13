import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  COMMUNITY_SHEET_FIXTURE_VENUE_ID as VENUE_ID,
  COMMUNITY_SHEET_FIXTURE_VENUE_NAME as VENUE_NAME,
} from "@/e2e/helpers/communitySheetFixture";
import { parseUkPriceBundleRows } from "@/lib/ukPriceBundle";

const DATA = path.join(process.cwd(), "public/data");
const readJson = (file: string): unknown => JSON.parse(readFileSync(path.join(DATA, file), "utf8"));

type SlimPayload = { rows: { id: string; name: string; cheapestPrice?: unknown; priceSource?: unknown }[]; recordedPintVenueIds: string[]; chainPintVenueIds: string[] };
type BasePack = { pubs: [string, string, string, number, number, string][]; listedPints: Record<string, unknown>; estimates: unknown[] };

const FAIL = `The community sheet fixture pub ${VENUE_ID} must have no published price. Point e2e/helpers/communitySheetFixture.ts at an unpriced pub.`;

describe("community sheet fixture pub", () => {
  it("is a curated pub with no published price in the slim index", () => {
    const slim = readJson("venues_slim.json") as SlimPayload;
    const row = slim.rows.find((venue) => venue.id === VENUE_ID);
    expect(row?.name, FAIL).toBe(VENUE_NAME);
    expect(row?.cheapestPrice ?? null, FAIL).toBeNull();
    expect(row?.priceSource, FAIL).toBeUndefined();
    expect(slim.recordedPintVenueIds, FAIL).not.toContain(VENUE_ID);
    expect(slim.chainPintVenueIds, FAIL).not.toContain(VENUE_ID);
  });

  it("has no row in the UK price bundle", () => {
    const rows = parseUkPriceBundleRows(readJson("uk_prices/rows.json"));
    expect(rows.filter((row) => row.venueId === VENUE_ID), FAIL).toEqual([]);
  });

  it("links no base pub with a listed pint or an estimate", () => {
    for (const pack of readdirSync(path.join(DATA, "uk_base/packs"))) {
      for (const cell of readdirSync(path.join(DATA, "uk_base/packs", pack))) {
        const base = readJson(`uk_base/packs/${pack}/${cell}`) as BasePack;
        base.pubs.forEach((pub, index) => {
          if (pub[5] !== VENUE_ID) return;
          expect(base.listedPints[pub[0]], FAIL).toBeUndefined();
          expect(base.estimates[index] ?? null, FAIL).toBeNull();
        });
      }
    }
  });

  it("has no drink price overlay", () => {
    const { updates } = readJson("drink_price_updates/latest.json") as { updates: { venueKey: string }[] };
    const prefix = `${VENUE_NAME.toLowerCase()}|`;
    expect(updates.filter((update) => update.venueKey.startsWith(prefix)), FAIL).toEqual([]);
  });
});
