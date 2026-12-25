import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/venue/[id]/route";
import { resetVenueDetailCachesForTests } from "@/lib/venueDetailIndex";
import { resetVenueAliasesForTests } from "@/lib/venueAliases";
import * as bundles from "@/lib/ukPriceBundle.server";
import { resetVenuePriceUpdatesForTests } from "@/lib/priceUpdates.server";
import { parseDrinkPriceUpdates } from "@/lib/drinkPriceUpdates";
import { venueMenuForInspector, venueMenuLookupKeys } from "@/lib/venueMenu";
import { stableVenueIdFromKey, venueFromDetailPayload } from "@/lib/venues";
import { venuePriceUpdatesOf, type VenuePriceUpdates } from "@/lib/venuePriceUpdates";

// A third-party line on a reviewed branch can agree on every displayed fact.
// Only the original source inside the pack distinguishes these two readings.
vi.mock("@/data/uk_prices/pubexchange_gaps.json", async (load) => {
  const { default: pack } = await load<{ default: typeof import("@/data/uk_prices/pubexchange_gaps.json") }>();
  const via = pack.rows.find((row) => row.venueId === "venue-mcr-u2w601")!;
  return { default: { ...pack, rows: [...pack.rows, { ...via, priceGbp: 4, priceSource: "UniPints" }] } };
});

/**
 * THE DRINKS TAB READS ITS OVERLAYS PER VENUE.
 *
 * The two observed price-update packs are 1862 KB and 1519 KB of national
 * rows, and the Drinks tab drew a handful of them about one pub. Measured cold
 * on the audit's phone rig, opening the tab on `/map?sel=` cost 3381 KB for
 * rows about every other pub in the country. `/api/venue/[id]` is the per-venue
 * door the sheet already opens, and it already carries `bundlePrices` for the
 * same reason, so the venue's own rows ride on the detail it fetches anyway.
 */

const ROOT = path.resolve(__dirname, "..");
const DRINK_PATH = path.join(ROOT, "public", "data", "drink_price_updates", "latest.json");

function generatedAtOf(raw: unknown): number {
  const stamp = Date.parse(String((raw as { generatedAt?: unknown })?.generatedAt ?? ""));
  return Number.isFinite(stamp) ? stamp : Date.now();
}

const drinkRaw = JSON.parse(readFileSync(DRINK_PATH, "utf8")) as unknown;
const drinkRows = parseDrinkPriceUpdates(drinkRaw, generatedAtOf(drinkRaw));

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

type DetailBody = {
  venue: Parameters<typeof venueFromDetailPayload>[0] & {
    priceUpdates?: VenuePriceUpdates | null;
  };
};

async function detail(id: string): Promise<{ status: number; body: DetailBody }> {
  const res = await GET(new Request(`http://localhost/api/venue/${id}`), ctx(id));
  return { status: res.status, body: (await res.json()) as DetailBody };
}

/** The first overlay row whose pub the detail index resolves. */
async function resolvablePubWithRows(): Promise<{ id: string; key: string }> {
  for (const row of drinkRows) {
    const id = stableVenueIdFromKey(row.venueKey);
    const { status, body } = await detail(id);
    if (status !== 200) continue;
    const keys = venueMenuLookupKeys(venueFromDetailPayload(body.venue));
    if (keys.includes(row.venueKey)) return { id, key: row.venueKey };
  }
  throw new Error("no overlay row the detail index can resolve");
}

beforeEach(() => {
  resetVenueDetailCachesForTests();
  resetVenueAliasesForTests();
  bundles.resetUkPriceBundleForTests();
  resetVenuePriceUpdatesForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/venue/[id] carries this pub's own price updates", () => {
  it("shows The Court's two reviewed pints with their individual pages and amounts", async () => {
    const id = "venue-fxo0mh";
    const { byVenue } = await bundles.ukPriceBundleRowsByVenue();
    const drinks = (await detail(id)).body.venue.priceUpdates!.drink;
    expect(drinks.filter((row) => row.category === "beer")).toHaveLength(2);
    expect(drinks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        drinkName: "Jubel", servingSize: "Pint", priceGbp: 6.48, observedAt: "2026-11-09",
        source: expect.objectContaining({ label: "Cheapest Pint", url: "https://www.cheapestpint.uk/pub/the-court,-tottenham-court-road,-london,-w1t-5aa" }),
      }),
      expect.objectContaining({
        drinkName: "Guinness", servingSize: "Pint", priceGbp: 5.5, observedAt: "2026-11-17T19:47:54.498Z",
        source: expect.objectContaining({ label: "Guinndex", url: "https://guinndex.co.uk/pub/the-court-london" }),
      }),
    ]));

    const rows = byVenue.get(id)!.filter((row) => row.publisher === "Cheapest Pint" || row.publisher === "Guinndex");
    expect(rows).toHaveLength(2);
    const changed = rows.flatMap((row) => [
      { ...row, sourceUrl: row.sourceUrl + "-other" },
      { ...row, priceGbp: 4.7 },
      { ...row, observedAt: "2025-01-01" },
      { ...row, servingSize: "Half pint" },
    ]);
    vi.spyOn(bundles, "ukPriceBundleRowsByVenue").mockResolvedValue({ status: "ready", byVenue: new Map([[id, changed]]) });
    expect((await detail(id)).body.venue.priceUpdates!.drink).toEqual([]);
  });

  it("shows the same published full pint on the Great Harry card and its drinks menu", async () => {
    const { body } = await detail("venue-1mgvg3y");
    const sourceUrl = "https://chneau.github.io/spooners/?venue=1139";
    const observedAt = "2026-11-19T22:09:03.125+00:00";
    expect(body.venue).toMatchObject({ bundlePrices: { listed: {
      drinkLabel: "Bud Light", servingSize: "Pint", priceGbp: 1.99, publisher: "Spooners", observedAt, sourceUrl,
    } } });
    const venue = venueFromDetailPayload(body.venue);
    const menu = venueMenuForInspector(venue, venuePriceUpdatesOf(venue).drink);
    const bud = menu.filter(drink => drink.name.toLowerCase() === "bud light");
    expect(bud.find(drink => drink.servingSize === "Pint")).toMatchObject({
      category: "beer", priceGbp: 1.99, provenance: { source: "Spooners", sourceUrl, observedAt },
    });
    expect(bud.find(drink => drink.servingSize === "Half pint")?.priceGbp).toBe(1);
    // The older Ruddles quote remains available under its own name and date.
    expect(menu.filter((drink) => drink.provenance.source === "Cheapest Pint")).toMatchObject([{
      name: "Ruddles County", category: "beer", servingSize: "Pint", priceGbp: 1.79,
      provenance: {
        sourceUrl: "https://www.cheapestpint.uk/pub/the-great-harry-(wetherspoon),-7-9-wellington-st,-london,-england-se18-6hl,-uk",
        observedAt: "2024-09-14",
      },
    }]);
  });

  it.each([
    ["venue-1b9434y", 7.8],
    ["venue-su3azu", 7.3],
  ] as const)("keeps a newer Guinness quote ahead of the older Pint Prices entry at %s", async (id, priceGbp) => {
    const { body } = await detail(id);
    const venue = venueFromDetailPayload(body.venue);
    const menu = venueMenuForInspector(venue, venuePriceUpdatesOf(venue).drink);
    const pints = menu.filter(item => item.name.toLowerCase() === "guinness" && item.servingSize?.toLowerCase() === "pint");
    expect(pints).toHaveLength(1);
    expect(pints[0]).toMatchObject({ priceGbp, provenance: { source: "PubWatch UK", observedAt: "2026-12-15" } });
  });

  it("refuses misassigned, altered, estimated and indirect listings", async () => {
    const id = "venue-mcr-u2w601";
    const { byVenue } = await bundles.ukPriceBundleRowsByVenue();
    const listed = byVenue.get(id)!.find((row) => row.lane === "listing-site")!;
    const other = byVenue.get("venue-mcr-2hfahy")!.find((row) => row.lane === "listing-site")!;
    const mixed = [
      other, { ...other, venueId: id }, { ...listed, priceGbp: 4 }, { ...listed, drinkLabel: "Other" },
      { ...listed, observedAt: "2026-06-02" }, { ...listed, servingSize: "Half" },
      { ...listed, publisher: "UniPints" }, { ...listed, standing: "estimate" as const },
    ];
    vi.spyOn(bundles, "ukPriceBundleRowsByVenue").mockResolvedValue({
      status: "ready", byVenue: new Map([[id, mixed]]),
    });
    expect((await detail(id)).body.venue.priceUpdates?.drink).toEqual([]);
  });

  it("answers the rows whose venueKey is this pub's, and no others", async () => {
    const found = await resolvablePubWithRows();

    const { body } = await detail(found.id);
    const updates = venuePriceUpdatesOf(venueFromDetailPayload(body.venue));
    expect(updates.drink.length).toBeGreaterThan(0);
    expect(updates.drink.some((row) => row.venueKey === found.key)).toBe(true);

    const keys = new Set(venueMenuLookupKeys(venueFromDetailPayload(body.venue)));
    for (const row of [...updates.drink, ...updates.food]) {
      expect(keys.has(row.venueKey)).toBe(true);
    }
    // A national pack is a national pack: the scoped answer is a handful of
    // rows about one pub, never the file.
    expect(updates.drink.length).toBeLessThan(drinkRows.length);
  });
});
