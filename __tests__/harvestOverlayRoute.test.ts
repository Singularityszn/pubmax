import { beforeEach, describe, expect, it, vi } from "vitest";

const bundleRows = vi.hoisted(() => ({ rows: [] as unknown[], unavailable: false }));
vi.mock("@/lib/ukPriceBundle.server", () => ({
  ukPriceBundleReader: async () => ({
    status: bundleRows.unavailable ? "unavailable" : bundleRows.rows.length ? "ready" : "empty",
    rowsFor: (venueId: string) => bundleRows.unavailable
      ? []
      : bundleRows.rows.filter((row) => (row as { venueId?: unknown }).venueId === venueId),
  }),
}));

const baseIndex = vi.hoisted(() => ({ unavailable: false }));
vi.mock("@/lib/ukBaseIndex", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ukBaseIndex")>();
  return {
    ...actual,
    lookupUkBasePub: (id: string) => baseIndex.unavailable ? Promise.resolve({ status: "unavailable" }) : actual.lookupUkBasePub(id),
  };
});

import { GET } from "@/app/api/harvest-overlay/route";
import { parseOverlayRow } from "@/lib/harvestFold";
import { __resetHarvestOverlayStore, harvestOverlayStore } from "@/lib/harvestOverlayStore";
import { __resetPintDrops } from "@/lib/pintDrops";

function get(query: string): Promise<Response> {
  return GET(new Request(`http://localhost/api/harvest-overlay?${query}`));
}

beforeEach(() => {
  bundleRows.rows = [];
  bundleRows.unavailable = false;
  baseIndex.unavailable = false;
  vi.restoreAllMocks();
  __resetHarvestOverlayStore();
  __resetPintDrops();
});

describe("GET /api/harvest-overlay budget", () => {
  it("has no shared budget a handful of addresses could spend for everybody", async () => {
    // Eleven addresses each staying under their own 120 a minute used to
    // exhaust a global 1,200 and lock every other reader out.
    for (let ip = 1; ip <= 11; ip += 1) {
      for (let i = 0; i < 110; i += 1) {
        const res = await GET(
          new Request("http://localhost/api/harvest-overlay", {
            headers: { "x-forwarded-for": `198.51.100.${ip}` },
          }),
        );
        expect(res.status).toBe(400);
      }
    }
    const bystander = await GET(
      new Request("http://localhost/api/harvest-overlay", {
        headers: { "x-forwarded-for": "203.0.113.200" },
      }),
    );
    expect(bystander.status).toBe(400);
  });

  it("still holds one address to its own budget", async () => {
    let last: Response | null = null;
    for (let i = 0; i < 121; i += 1) {
      last = await GET(
        new Request("http://localhost/api/harvest-overlay", {
          headers: { "x-forwarded-for": "198.51.100.77" },
        }),
      );
    }
    expect(last?.status).toBe(429);
  });
});

describe("GET /api/harvest-overlay", () => {
  it("returns https website, menu, and cited web lore for a folded OSM id", async () => {
    await harvestOverlayStore().upsertMany([
      parseOverlayRow({
        osmId: "node/123",
        name: "The Red Lion",
        town: "Clapham",
        website: "https://redlion.example/",
        menuUrl: "https://redlion.example/menu",
        matchedLore: {
          text: "The Red Lion in Clapham has stood on the common since the eighteenth century.",
          citations: ["https://history.example/red-lion-clapham"],
        },
        sources: ["https://redlion.example/"],
      }),
    ]);
    const res = await get("venueId=venue-uk-n123");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ready");
    expect(body.overlay.website).toBe("https://redlion.example/");
    expect(body.overlay.menuUrl).toBe("https://redlion.example/menu");
    expect(body.overlay.lore).toEqual({
      source: "web",
      fact: "The Red Lion in Clapham has stood on the common since the eighteenth century.",
      sourceRef: "https://history.example/red-lion-clapham",
    });
    expect(JSON.stringify(body)).not.toMatch(/instagram|social/i);
  });

  it("merges overlays from every OSM object owned by one curated venue", async () => {
    await harvestOverlayStore().upsertMany([
      parseOverlayRow({
        osmId: "node/13235500301",
        name: "The Grenadier",
        town: "London",
        website: "https://grenadier.example/",
        menuUrl: null,
        matchedLore: null,
        sources: ["https://grenadier.example/"],
      }),
      parseOverlayRow({
        osmId: "way/556177108",
        name: "The Grenadier",
        town: "London",
        website: null,
        menuUrl: "https://grenadier.example/menu",
        matchedLore: null,
        sources: ["https://grenadier.example/menu"],
      }),
    ]);

    const res = await get("venueId=venue-1ha28jc");
    expect(res.status).toBe(200);
    expect((await res.json()).overlay).toMatchObject({
      website: "https://grenadier.example/",
      menuUrl: "https://grenadier.example/menu",
    });
  });
});

describe("GET /api/harvest-overlay pint", () => {
  const row = (lane: string, standing: string, extra: Record<string, unknown> = {}) => ({
    venueId: "venue-uk-n1720298837",
    name: "Eagle Ale House",
    category: "beer",
    priceGbp: 6.75,
    lane,
    standing,
    sourceUrl: standing === "listed" ? "https://guinndex.co.uk/pub/the-eagle-ale-house-london" : null,
    publisher: standing === "listed" ? "Guinndex" : null,
    observedAt: "2026-04-23T10:00:00.000Z",
    basis: standing === "estimate" ? "london:all" : null,
    sampleSize: standing === "estimate" ? 40 : null,
    ...extra,
  });

  it("carries a base pub's pint with its page, day and drink", async () => {
    const observedAt = new Date().toISOString();
    bundleRows.rows = [row("listing-site", "listed", { drinkLabel: "Guinness", servingSize: "Pint", observedAt })];
    const body = await (await get("venueId=venue-uk-n1720298837")).json();
    expect(body.listedPrice).toEqual({
      priceGbp: 6.75,
      sourceUrl: "https://guinndex.co.uk/pub/the-eagle-ale-house-london",
      observedAt,
      publisher: "Guinndex",
      drinkLabel: "Guinness",
      servingSize: "Pint",
      provenance: "third-party-reported",
    });
  });

  it("calls a pint with no printed size a pint, with no label about the size", async () => {
    bundleRows.rows = [row("venue-site", "listed", { drinkLabel: "Guinness", servingSize: "Pint", assumedPint: true, observedAt: new Date().toISOString() })];
    const body = await (await get("venueId=venue-uk-n1720298837")).json();
    expect(body.listedPrice).toMatchObject({ drinkLabel: "Guinness", servingSize: "Pint" });
  });

  it("never carries a modelled figure as a pint price", async () => {
    bundleRows.rows = [row("estimate", "estimate")];
    const body = await (await get("venueId=venue-uk-n1720298837")).json();
    expect(body.listedPrice).toBeUndefined();
  });

  it("does not present a base pub price with no drink and no serving as a pint", async () => {
    bundleRows.rows = [row("listing-site", "listed", { observedAt: new Date().toISOString() })];
    const body = await (await get("venueId=venue-uk-n1720298837")).json();
    expect(body.listedPrice).toBeUndefined();
  });
});
