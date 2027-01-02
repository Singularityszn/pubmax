import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("GET /api/map-search", () => {
  it("answers a drink, a town and a pub outside London before the map loads", async () => {
    const { GET } = await import("@/app/api/map-search/route");
    const ask = async (q: string) => (await GET(new Request(`http://localhost/api/map-search?${new URLSearchParams({ opening: "1", q })}`))).json();

    const listed = new Map<string, number>((await (await GET(new Request("http://localhost/api/map-search?beer=guinness"))).json()).prices);
    const lowest = Math.min(...listed.values());
    const ipa = await ask("IPA in Soho under £6");
    expect(ipa.results.map((row: { href: string }) => row.href)).toEqual([
      "/map?q=Neck+Oil+in+Soho+under+%C2%A36.00",
    ]);
    expect((await ask("cheapest cider")).results).toEqual([]);
    const guinness = await ask("Cheapest Guinness");
    expect(guinness.heading).toBe("Cheapest Guinness in London");
    expect(guinness.results[0].price).toBe(`£${lowest.toFixed(2)}`);
    // Every other drink word leaves the pint prices alone.
    expect((await ask("cheapest wine")).results).toEqual([]);

    const { href, price } = guinness.results[0];
    const linked = async (sel: string) => (await GET(new Request(`http://localhost/api/map-search?${new URLSearchParams({ opening: "1", sel })}`))).json();
    expect(price).toBeTruthy();
    expect((await linked(href.split("/").at(-1))).results).toMatchObject([{ name: guinness.results[0].name, href }]);
    expect((await linked("venue-unknown")).results).toEqual([]);

    expect((await ask("prav")).results[0]).toMatchObject({ name: "Pravha", href: "/map?q=Pravha" });
    for (const name of ["cam", "camd", "Camden"]) {
      expect((await ask(name)).results[0]?.name).not.toBe("Camden Hells");
    }
    expect((await ask("camden h")).results[0].name).toBe("Camden Hells");
    expect((await ask("Manchester")).results[0]).toMatchObject({ name: "Manchester", href: "/map/manchester" });
    expect((await ask("Dublin")).results[0]?.href).toMatch(/^\/map\?place=Dublin&lat=53\.3/);
    // Preston, Lancashire, not the Kent village the index lists first.
    expect((await ask("Preston")).results.filter((row: { href: string }) => row.href.startsWith("/map?place=")).at(0).href).toMatch(/lat=53\.76/);
    expect((await ask("best guinness in london")).heading).toBe("Cheapest Guinness in London");
    expect((await ask("The Angel")).results.filter((row: { name: string }) => /^(the )?angel$/i.test(row.name)).length).toBeGreaterThan(1);
    expect((await ask("pubs in soho")).results[0].area).toBe("London area");
    for (const q of ["Oxford Circus", "pubs near Oxford Circus"]) {
      expect((await ask(q)).results[0]).toMatchObject({ name: "Oxford Circus station", href: "/stations/oxford-circus" });
    }
    // Three of Soho's Blue Posts are only in the UK list. The fourth is in both and shows once.
    expect((await ask("The Blue Posts")).results.map((row: { href: string }) => row.href).sort()).toEqual([
      "/pubs/venue-8yibly", "/pubs/venue-uk-w156620042", "/pubs/venue-uk-w273610363", "/pubs/venue-uk-w97209483",
    ]);
    expect((await ask("cheapest guinness near me")).results[0].href).toBe("/near");
    expect((await ask("cheapest guinness near me?")).results[0].href).toBe("/near");
    expect((await ask("the")).heading).toBeUndefined();
    expect((await ask("New Inn Hornsea")).results[0].href).toBe("/pubs/venue-uk-n429269516");

    // A hotel opens the pubs closest to it, and never pushes a pub, area or station with that name down.
    for (const q of ["the savoy", "pubs near the savoy hotel"]) {
      expect((await ask(q)).results[0]).toEqual({ name: "Savoy Hotel", area: "Hotel · Strand, London", href: "/near?mode=pint&hotel=w95199889" });
    }
    expect((await ask("Mayflower")).results[0].name).toBe("The Mayflower");
    expect((await ask("Waterloo")).results[0].name).toBe("Waterloo station");
    for (const q of ["Bromley", "Haringey", "Heston"]) expect((await ask(q)).results.every((row: { area: string }) => !/Blackpool|Thurles/.test(row.area))).toBe(true);
    const dorchester = (await ask("dorchester")).results;
    expect(dorchester[0].area).toMatch(/^Town/);
    expect(dorchester.some((row: { area: string }) => row.area === "Hotel · Park Lane, London")).toBe(true);
    expect((await ask("Soho")).results.some((row: { href: string }) => row.href.startsWith("/near"))).toBe(false);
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
    const { listedBeerPintRow } = await import("@/lib/beerPintServing");
    const { curatedVenuePriceUpdatesFor } = await import("@/lib/curatedVenuePriceUpdates.server");
    const { loadPintPriceLandingVenuesOrThrow } = await import("@/lib/pintPriceLandingDataset.server");
    // A pub whose newest Guinness price is a menu update that differs from its older dataset row.
    let pub: { id: string } | undefined;
    for (const venue of await loadPintPriceLandingVenuesOrThrow()) {
      const older = venue.prices.find((row) => row.pint_name === "Guinness")?.price_gbp;
      if (!older || !prices.has(venue.id)) continue;
      const update = (await curatedVenuePriceUpdatesFor(venue))?.drink.find((row) => /^guinness$/i.test(row.drinkName));
      if (update && update.priceGbp !== older) { pub = venue; break; }
    }
    if (!pub) throw new Error("no pub in the data has a newer Guinness price");
    const { id } = pub;
    const sheet = await (await readPub(new Request(`http://localhost/api/venue/${id}`), { params: Promise.resolve({ id }) })).json();
    const printed = venueMenuForInspector(sheet.venue, sheet.venue.priceUpdates.drink)
      .filter((drink) => /^guinness$/i.test(drink.name) && listedBeerPintRow({ category: drink.category, servingSize: drink.servingSize, drinkLabel: drink.name }))
      .map((drink) => drink.priceGbp);
    expect(printed).toEqual([prices.get(id)]);
  });

  it("returns only published pints of the named beer in the requested area, in local minor units", async () => {
    const { GET } = await import("@/app/api/map-search/route");
    const { readHarvestOverlayPrices } = await import("@/lib/harvestOverlayPrices.server");
    const request = (cell: string) => GET(new Request(`http://localhost/api/map-search?beer=guinness&pintCell=${cell}`));
    expect((await request("invalid")).status).toBe(400);
    const response = await request("213_-26");
    expect(response.status).toBe(200);
    const { pints, servings = [] } = await response.json() as { pints: [string, number][]; servings?: [string, string][] };
    const id = "venue-ie-n10013398691";
    const menu = (await readHarvestOverlayPrices(id)).drinkMenu;
    const pint = menu?.find((drink) => drink.name === "Guinness" && drink.servingSize === "pint");
    expect(pint).toBeDefined();
    expect(pints).toContainEqual([id, Math.round(pint!.priceGbp * 100)]);
    expect(pints.every(([pub]) => pub.startsWith("venue-ie-"))).toBe(true);
    expect(new Map(servings).has(id)).toBe(false);
    const dublinMenu = "venue-ie-r14462907";
    const assumed = (await readHarvestOverlayPrices(dublinMenu)).drinkMenu?.find(
      (drink) => drink.name === "Guinness" && drink.servingSize === "Pint" && drink.provenance.assumedPint,
    );
    expect(assumed).toBeDefined();
    expect(pints).toContainEqual([dublinMenu, Math.round(assumed!.priceGbp * 100)]);
    expect(new Map(servings).get(dublinMenu)).toBe("Pint (assumed)");

    // A search can use a reviewed alias, but the receipt must still name the beer it prices.
    const galway = await GET(new Request("http://localhost/api/map-search?beer=coors&pintCell=213_-37"));
    const match = await galway.json();
    const pub = "venue-ie-n9953660243";
    expect(match.pints).toContainEqual([pub, 780]);
    expect(match.servings).toContainEqual([pub, "Pint (assumed)"]);
    expect(match.labels).toContainEqual([pub, "Coors Light"]);
  });

  it("keeps an undated Irish menu pint in the named map search without inventing a date", async () => {
    const reader = await import("@/lib/iePriceBundle.server");
    const { irishPricesByVenue } = await import("@/lib/iePriceRow");
    const id = "venue-ie-n10013398691";
    const operator = {
      venueId: id, category: "beer", priceEur: 7, servingSize: "Pint", drinkLabel: "Guinness",
      observedAt: "", host: "bridgest.ie", sourceUrl: "https://bridgest.ie/drinks.html", originalServing: "568 ml",
    };
    const price = irishPricesByVenue([operator, {
      ...operator, sourceType: "getpint", priceEur: 8, observedAt: "2026-12-25", originalServing: "Pint",
      host: "www.getpint.ie", sourceUrl: "https://www.getpint.ie/pub/bridge-street",
    }]);
    vi.spyOn(reader, "iePriceBundleReader").mockResolvedValue({ status: "ready", rowsFor: (key) => price.get(key) ?? [] });
    const { GET } = await import("@/app/api/map-search/route");
    const result = await GET(new Request("http://localhost/api/map-search?beer=guinness&pintCell=213_-26"));
    expect(await result.json()).toMatchObject({ pints: [[id, 700]], servings: [[id, "568 ml"]] });
    expect(price.get(id)?.[0]?.observedAt).toBe("");
  });

  it("returns intent and national pub hits", async () => {
    const { __setUkNationalPubSearchIndexForTests } = await import("@/lib/ukNationalPubSearch.server");
    __setUkNationalPubSearchIndexForTests({
      pubs: [
        ["n429269516", "The Pike & Heron", "", 53.91076, -0.17423],
        ["n13", "New Inn", "High St, York", 53.9, -1.0],
        ["n26", "Pravha Arms", "Leeds", 53.8, -1.55],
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
    const partial = await GET(new Request("http://localhost/api/map-search?opening=1&q=pravh"));
    const prefix = await partial.json();
    expect(prefix.results[prefix.defaultIndex]?.name).toBe("Pravha Arms");
    expect(prefix.results).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Pravha" }),
      expect.objectContaining({ name: "Pravha Arms" }),
    ]));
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
