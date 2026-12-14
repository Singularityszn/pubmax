import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/ukBaseIndex", () => ({ lookupUkBasePubs: vi.fn() }));
vi.mock("@/lib/ukPriceBundle.server", () => ({ ukPriceBundleReader: vi.fn() }));

import { stationBasePints } from "@/lib/stationBasePints.server";
import { stationFromSlug } from "@/lib/stationPages";
import { lookupUkBasePubs } from "@/lib/ukBaseIndex";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

const station = stationFromSlug("acton-main-line")!;
const pub: UkBasePub = {
  id: "venue-uk-n288353870", name: "The Rocket", address: "Acton", kind: "pub",
  lat: station.lat, lng: station.lng, curatedVenueId: "", listedPint: [660, "2026-01-02"],
};
const pint: UkPriceBundleRow = {
  venueId: pub.id, name: pub.name, category: "beer", standing: "listed", lane: "listing-site",
  sourceUrl: "https://example.org/pub", publisher: "Example", observedAt: "2026-01-02",
  priceGbp: 6.6, drinkLabel: "Guinness", servingSize: "Pint", basis: null, sampleSize: null,
};

async function guide(record: UkBasePub, row: UkPriceBundleRow) {
  vi.mocked(lookupUkBasePubs).mockResolvedValue(new Map([[pub.id, { status: "ready", pub: record }]]));
  vi.mocked(ukPriceBundleReader).mockResolvedValue({ status: "ready", rowsFor: () => [row] });
  return stationBasePints(station);
}

describe("national map pints in a station guide", () => {
  it("requires one published pint with the same venue, day and price as the pin", async () => {
    expect(await guide(pub, pint)).toMatchObject([{ price: 6.6, evidence: { drinkLabel: "Guinness" } }]);
    for (const change of [
      { venueId: "another" }, { priceGbp: 4 }, { servingSize: "half" }, { sourceUrl: null },
      { publisher: "" }, { observedAt: "2025-12-01" }, { standing: "estimate" as const },
    ]) expect(await guide(pub, { ...pint, ...change })).toEqual([]);
  });

  it("rejects aliases, promoted pubs, restricted venues and distant pins", async () => {
    for (const change of [
      { id: "another" }, { curatedVenueId: "venue-123" }, { name: "Members Only Bar" }, { lat: 52 },
    ]) expect(await guide({ ...pub, ...change }, pint)).toEqual([]);
  });
});
