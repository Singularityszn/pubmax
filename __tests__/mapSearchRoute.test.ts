import { afterEach, describe, expect, it, vi } from "vitest";

import { __setUkNationalPubSearchIndexForTests } from "@/lib/ukNationalPubSearch.server";

afterEach(() => {
  __setUkNationalPubSearchIndexForTests(null);
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("GET /api/map-search", () => {
  it("returns selectable London pub results for the opening map", async () => {
    const { GET } = await import("@/app/api/map-search/route");
    const response = await GET(
      new Request("http://localhost/api/map-search?opening=1&q=Ice%20Wharf"),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.results).toContainEqual({
      name: expect.stringMatching(/Ice Wharf/i),
      area: expect.any(String),
      href: expect.stringMatching(/^\/map\?sel=venue-[a-z0-9]+$/),
    });
  });

  it("answers a beer search with the price each pub's own page prints", async () => {
    const [{ GET }, { GET: readPub }] = await Promise.all([
      import("@/app/api/map-search/route"),
      import("@/app/api/venue/[id]/route"),
    ]);
    const response = await GET(new Request("http://localhost/api/map-search?beer=guinness"));
    expect(response.status).toBe(200);
    const prices = new Map<string, number>((await response.json()).prices);
    const { venueMenuForInspector } = await import("@/lib/venueMenu");
    const { loadPintPriceLandingVenuesOrThrow } = await import("@/lib/pintPriceLandingDataset.server");
    // A Wetherspoon whose newer Guinness price is only in its menu updates.
    const pub = (await loadPintPriceLandingVenuesOrThrow()).find((venue) => venue.name === "The Wrong Un")!;
    const sheet = await (await readPub(new Request(`http://localhost/api/venue/${pub.id}`), { params: Promise.resolve({ id: pub.id }) })).json();
    const line = venueMenuForInspector(sheet.venue, sheet.venue.priceUpdates.drink).find((drink) => /^guinness$/i.test(drink.name))!;
    expect(line.provenance.lane).toBe("drink-price-update");
    expect(prices.get(pub.id)).toBe(line.priceGbp);
  });

  it("returns intent and national pub hits", async () => {
    __setUkNationalPubSearchIndexForTests({
      pubs: [
        ["n429269516", "The Pike & Heron", "", 53.91076, -0.17423],
        ["n13", "New Inn", "High St, York", 53.9, -1.0],
        ["w9", "Philharmonic Dining Rooms", "Liverpool", 53.4, -2.97],
        ["n1", "The Crown", "Hackney", 51.54, -0.05],
      ],
    });
    vi.doMock("@/lib/mapSearchEvents.server", () => ({
      recordMapSearchEvent: vi.fn(async () => undefined),
    }));
    vi.doMock("@/lib/pintDrops", async () => {
      const actual = await vi.importActual<typeof import("@/lib/pintDrops")>(
        "@/lib/pintDrops",
      );
      return { ...actual, isLimited: vi.fn(async () => false) };
    });
    const { GET } = await import("@/app/api/map-search/route");
    const response = await GET(
      new Request("http://localhost/api/map-search?q=Philharmonic"),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.intent.primary).toBeTruthy();
    expect(body.nationalPubs.some((hit: { name: string }) =>
      hit.name.includes("Philharmonic"),
    )).toBe(true);
    expect(body.nationalStatus).toBe("ready");
    const branch = await GET(new Request("http://localhost/api/map-search?q=New%20Inn%20Hornsea"));
    expect((await branch.json()).nationalPubs).toMatchObject([
      { id: "venue-uk-n429269516", name: "New Inn", address: "21 Market Place, Hornsea, HU18 1AN" },
    ]);
  });
});
