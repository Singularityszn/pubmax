import { promises as fsPromises, readFileSync } from "node:fs";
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

/** A resolvable pub with no overlay rows (not venue-1vle947; chain drink harvest lists The Sir Christopher Hatton). */
const PUB_WITH_NO_ROWS = "venue-yl1a48";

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

  it("shows the newly complete white wine at Redmond's without the truncated name", async () => {
    const menu = (await detail("venue-glw-rizw6c")).body.venue.priceUpdates!.drink;
    expect(menu.map((row) => row.drinkName).sort()).toEqual([
      "Guinness", "Lager", "Pale Ale & IPA", "Sollazzo Bianco d'Italia (Pinot/Trebbiano, ITA)",
      "Sollazzo Rosso d'Italia (Sangiovese/Cab Sauv/Barbera)", "Stout",
    ]);
    expect(menu.find((row) => row.drinkName.startsWith("Sollazzo Bianco"))).toMatchObject({
      servingSize: "175ml", priceGbp: 4.9, observedAt: "2026-12-15",
      source: { label: "PubWatch UK", url: "https://pubwatchuk.co.uk/scotland/venue/glasgow--redmond-s-of-dennistoun--n3068344681" },
    });
  });

  it("keeps the original page read at The Constitution for an otherwise absent Guinness", async () => {
    const menu = (await detail("venue-fejqqd")).body.venue.priceUpdates!.drink;
    expect(menu).toMatchObject([{
      drinkName: "Guinness", servingSize: "Pint", priceGbp: 7.6, observedAt: "2026-12-01T03:19:47.851Z",
      source: { label: "Guinndex", url: "https://guinndex.co.uk/pub/the-constitution-london" },
    }]);
  });

  it("shows each original Pub Exchange pint at the Oxnoble", async () => {
    const menu = (await detail("venue-mcr-nth3d8")).body.venue.priceUpdates!.drink;
    expect(menu.map((row) => [row.drinkName, row.priceGbp]).sort()).toEqual([
      ["Guinness", 6.5], ["Peroni", 6.2], ["San Miguel", 6], ["Timothy Taylor Landlord", 5.2],
    ]);
    for (const row of menu) {
      expect(row.servingSize).toBe("Pint");
      expect(row.source).toMatchObject({ label: "The Pub Exchange", url: "https://thepubexchange.com/pubs/the-oxnoble" });
    }
  });

  it("matches the Oxford Porterhouse to its own full pack and keeps both printed wine labels", async () => {
    const id = "venue-oxf-1lzyo20";
    const updates = (await detail(id)).body.venue.priceUpdates!.drink;
    const prices = updates.filter(drink => drink.source.label === "PubWatch UK");
    expect(prices).toHaveLength(7);
    expect(prices.every(drink => drink.source.url ===
      "https://pubwatchuk.co.uk/south-east/venue/oxford--the-porterhouse--w98112940")).toBe(true);
    expect(prices.filter(drink => drink.category === "wine")
      .map(drink => [drink.drinkName, drink.servingSize, drink.priceGbp]).sort()).toEqual([
      ["cara amica pinot grigio", "175ml", 7.5],
      ["whale merlot", "175ml", 7.5],
    ]);
    expect(prices.find(drink => drink.drinkName === "Guinness")).toMatchObject({ priceGbp: 7.1, servingSize: "Pint" });
  });

  it("adds two dated Tim Bobbin glasses to the seven original servings, keeps its prior menu and rejects altered price or source", async () => {
    const id = "venue-1vj21fw";
    type Fact = { venueId: string; sourceUrl: string; category: string; drinkLabel: string; servingSize: string; priceGbp: number; observedAt: string };
    const glasses = (file: string) => {
      const pack = JSON.parse(readFileSync(path.join(ROOT, "data", "uk_prices", file), "utf8")) as { rows: Fact[] };
      return pack.rows.filter((fact) => fact.venueId === "venue-uk-w481010121");
    };
    const original = glasses("pubwatch.json");
    expect(original).toHaveLength(7);
    const revisit = glasses("pubwatch_revisits.json");
    expect(revisit.map((fact) => [fact.drinkLabel, fact.servingSize, fact.priceGbp, fact.observedAt]).sort()).toEqual([
      ["Molinico Loco Macabeo, Bodegas Castaño, Yecla, Spain 2024", "175ml", 7.4, "2026-12-15"],
      ["Molinico Loco Monastrell, Bodegas Castaño, Yecla, Spain 2024", "175ml", 7.7, "2026-12-15"],
    ]);
    const facts = [...original, ...revisit];
    const { byVenue } = await bundles.ukPriceBundleRowsByVenue();
    const listed = byVenue.get(id)!.filter((row) => row.publisher === "PubWatch UK");
    expect(listed).toHaveLength(9);

    const real = (await detail(id)).body.venue;
    const shown = real.priceUpdates!.drink;
    expect(shown.filter((drink) => drink.source.label === "PubWatch UK")
      .map((drink) => [drink.drinkName, drink.category, drink.servingSize, drink.priceGbp, drink.observedAt]).sort())
      .toEqual(facts.map((fact) => [fact.drinkLabel, fact.category, fact.servingSize, fact.priceGbp, fact.observedAt]).sort());

    const altered = listed.flatMap((row) => [
      { ...row, priceGbp: 1 },
      { ...row, sourceUrl: `${row.sourceUrl}-x` },
      { ...row, publisher: "Cheapest Pint" },
    ]);
    const kept = byVenue.get(id)!.filter((row) => row.publisher !== "PubWatch UK");
    vi.spyOn(bundles, "ukPriceBundleRowsByVenue").mockResolvedValue({
      status: "ready", byVenue: new Map([...byVenue, [id, [...kept, ...altered]]]),
    });
    const prior = (await detail(id)).body.venue;
    expect(prior.priceUpdates!.drink).toEqual(shown.filter((drink) => drink.source.label !== "PubWatch UK"));

    const priorVenue = venueFromDetailPayload(prior);
    const realVenue = venueFromDetailPayload(real);
    const before = venueMenuForInspector(priorVenue, venuePriceUpdatesOf(priorVenue).drink);
    const after = venueMenuForInspector(realVenue, venuePriceUpdatesOf(realVenue).drink);
    for (const item of before) {
      expect(after.some((drink) => drink.name === item.name && drink.servingSize === item.servingSize)).toBe(true);
    }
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

  it("keeps the dated Old Bar pint on its own menu and rejects changed or estimated listings", async () => {
    const id = "venue-lds-khovpd";
    const { byVenue } = await bundles.ukPriceBundleRowsByVenue();
    const pint = byVenue.get(id)!.find((row) => row.publisher === "Cheapest Pint")!;
    const venue = venueFromDetailPayload((await detail(id)).body.venue);
    const menu = venueMenuForInspector(venue, venuePriceUpdatesOf(venue).drink);
    expect(menu.filter((drink) => drink.provenance.source === "Cheapest Pint")).toMatchObject([{
      name: "Cruzcampo", servingSize: "Pint", priceGbp: 4.5,
      provenance: { sourceUrl: "https://www.cheapestpint.uk/pub/old-bar,-lifton-place,-leeds,-ls2-9jz", observedAt: "2026-12-10" },
    }]);

    const altered = [
      { ...pint, priceGbp: 4 }, { ...pint, observedAt: "2026-12-11" }, { ...pint, servingSize: "Half" },
      { ...pint, sourceUrl: "https://www.cheapestpint.uk/pub/old-bar,-another-town" },
      { ...pint, drinkLabel: "Guinness" }, { ...pint, category: "wine" as const },
      { ...pint, standing: "estimate" as const },
    ];
    const other = "venue-kvt1gy";
    vi.spyOn(bundles, "ukPriceBundleRowsByVenue").mockResolvedValue({
      status: "ready", byVenue: new Map([
        [id, altered],
        [other, [{ ...pint, venueId: other }]],
      ]),
    });
    for (const branch of [id, other]) {
      const updates = (await detail(branch)).body.venue.priceUpdates;
      expect(updates?.drink.filter((drink) => drink.source.label === "Cheapest Pint")).toEqual([]);
    }
  });

  it("adds only the reviewed Gatehouse Cheapest Pint Guinness and rejects altered price, date or source", async () => {
    const id = "venue-pl5dbu";
    const page = "https://www.cheapestpint.uk/pub/the-gatehouse,-london,-england-n6-6db,-uk";
    type Fact = { venueId: string; sourceUrl: string; drinkLabel: string; servingSize: string; priceGbp: number; observedAt: string };
    const pack = JSON.parse(readFileSync(path.join(ROOT, "data", "uk_prices", "cheapestpint.json"), "utf8")) as { rows: Fact[] };
    const fact = pack.rows.find((row) => row.venueId === "venue-uk-w416068944" && row.sourceUrl === page &&
      row.drinkLabel === "Guinness" && row.servingSize === "Pint")!;
    expect(fact).toBeDefined();
    const { byVenue } = await bundles.ukPriceBundleRowsByVenue();
    const pint = byVenue.get(id)!.find((row) => row.publisher === "Cheapest Pint")!;
    expect(pint).toMatchObject({ sourceUrl: page, drinkLabel: "Guinness", servingSize: "Pint", priceGbp: fact.priceGbp, observedAt: fact.observedAt });

    const shown = (await detail(id)).body.venue.priceUpdates!.drink;
    expect(shown.filter((drink) => drink.source.label === "Cheapest Pint")).toMatchObject([{
      drinkName: "Guinness", category: "beer", servingSize: "Pint", priceGbp: fact.priceGbp, observedAt: fact.observedAt,
    }]);

    const altered = [
      { ...pint, priceGbp: 1 },
      { ...pint, observedAt: "2024-02-29" },
      { ...pint, sourceUrl: "https://www.cheapestpint.uk/pub/another-pub,-london,-uk" },
      { ...pint, sourceUrl: `${page}?ref=1` },
      { ...pint, sourceUrl: page.replace("https://www.cheapestpint.uk", "https://cheapestpint.example") },
      { ...pint, publisher: "PubWatch UK" },
    ];
    const kept = byVenue.get(id)!.filter((row) => row.publisher !== "Cheapest Pint");
    vi.spyOn(bundles, "ukPriceBundleRowsByVenue").mockResolvedValue({
      status: "ready", byVenue: new Map([...byVenue, [id, [...kept, ...altered]]]),
    });
    expect((await detail(id)).body.venue.priceUpdates!.drink).toEqual(shown.filter((drink) => drink.source.label !== "Cheapest Pint"));
  });

  it.each([
    ["venue-1ekoksv", "w110753811", "Guinness", 7.5],
    ["venue-1ezx1ur", "w224178092", "Ale & Bitter", 5.6],
    ["venue-glw-18sm85o", "w386036195", "Ale & Bitter", 4.6],
    ["venue-bhm-1mr0dun", "w63940499", "Ale & Bitter", 5],
    ["venue-1jdhzak", "n13116885908", "Pale Ale & IPA", 6.2],
  ] as const)("shows the reviewed pint from the exact pub page at %s", async (id, ref, name, priceGbp) => {
    const { body } = await detail(id);
    const venue = venueFromDetailPayload(body.venue);
    const menu = venueMenuForInspector(venue, venuePriceUpdatesOf(venue).drink);
    const drink = menu.filter(item => item.name === name && item.servingSize === "Pint");
    expect(drink).toHaveLength(1);
    expect(drink[0]).toMatchObject({
      priceGbp,
      provenance: {
        source: "PubWatch UK", observedAt: "2026-12-15",
        sourceUrl: expect.stringMatching(new RegExp(`--${ref}$`)),
      },
    });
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

  it("shows the same reviewed Guinness pint in the menu and rejects another branch or amount", async () => {
    const id = "venue-1ipor7x";
    const { byVenue } = await bundles.ukPriceBundleRowsByVenue();
    const pint = byVenue.get(id)!.find((row) => row.publisher === "Guinndex")!;
    const venue = venueFromDetailPayload((await detail(id)).body.venue);
    const menu = venueMenuForInspector(venue, venuePriceUpdatesOf(venue).drink);
    expect(menu.filter((drink) => drink.name === "Guinness")).toMatchObject([{
      priceGbp: 4.8, servingSize: "Pint",
      provenance: { source: "Guinndex", sourceUrl: "https://guinndex.co.uk/pub/goose-romford-romford", observedAt: pint.observedAt },
    }]);
    const changed = [{ ...pint, priceGbp: 3 }, { ...pint, sourceUrl: "https://guinndex.co.uk/pub/another-goose" }];
    vi.spyOn(bundles, "ukPriceBundleRowsByVenue").mockResolvedValue({ status: "ready", byVenue: new Map([[id, changed]]) });
    expect((await detail(id)).body.venue.priceUpdates?.drink).toEqual([]);
  });

  it("keeps four current PubWatch pints alongside two distinct wine servings", async () => {
    const { body } = await detail("venue-40kkuj");
    const venue = venueFromDetailPayload(body.venue);
    const updates = venuePriceUpdatesOf(venue).drink;
    const menu = venueMenuForInspector(venue, updates);
    expect(menu.map(({ name, category, servingSize, priceGbp }) => [name, category, servingSize, priceGbp])).toEqual([
      ["Lager", "beer", "Pint", 6.9],
      ["Pale Ale & IPA", "beer", "Pint", 7],
      ["Stout", "beer", "Pint", 7],
      ["Cider", "other", "Pint", 6.5],
      ["Il Traliccio Sangiovese", "wine", "125ml", 5.8],
      ["Il Traliccio Trebbiano", "wine", "125ml", 5.5],
    ]);
    for (const drink of menu) {
      expect(drink.provenance).toMatchObject({
        source: "PubWatch UK",
        sourceUrl: "https://pubwatchuk.co.uk/london/venue/london--never-for-ever--n2561724243",
        observedAt: drink.category === "wine" ? "2026-08-05" : "2026-12-15",
      });
    }
  });

  it.each([
    ["venue-mcr-u2w601", "Guinness", 6.5, "2026-06-01"],
    ["venue-mcr-1xf9t8z", "Estrella", 6.2, "2026-10-31"],
    ["venue-mcr-2hfahy", "Guinness", 6.9, "2026-12-04"],
  ] as const)("carries the direct Pub Exchange pint for %s", async (id, drinkName, priceGbp, observedAt) => {
    const { body } = await detail(id);
    expect(body.venue.priceUpdates?.drink).toMatchObject([{
      venueKey: id, drinkName, category: "beer", servingSize: "Pint", priceGbp, observedAt,
      source: { label: "The Pub Exchange" }, lane: "publisher",
    }]);
  });

  it("adds three reviewed wines without replacing the Brown Cow's own menu", async () => {
    const { body } = await detail("venue-1p1qx50");
    const drinks = body.venue.priceUpdates!.drink;
    expect(drinks.filter((drink) => drink.category === "cocktail")).toHaveLength(7);
    expect(drinks.filter((drink) => drink.category === "wine")).toMatchObject([{
      drinkName: "Malbec, Cambalache, Bodegas Salentein", servingSize: "175ml", priceGbp: 10.3,
      observedAt: "2026-11-02", source: { label: "PubWatch UK" },
    }, {
      drinkName: "Pinot Grigio, Castel de Lupo", servingSize: "175ml", priceGbp: 9.5,
      observedAt: "2026-11-02", source: { label: "PubWatch UK" },
    }, {
      drinkName: "Merlot, Kleine Oranjerie Flora and Fauna", servingSize: "175ml", priceGbp: 9,
      observedAt: "2026-12-15",
      source: { label: "PubWatch UK" },
    }]);
  });

  it("keeps the pub's own matching serving ahead of the listed pint", async () => {
    const id = "venue-mcr-u2w601";
    const { byVenue } = await bundles.ukPriceBundleRowsByVenue();
    const listed = byVenue.get(id)!.find((row) => row.lane === "listing-site")!;
    const menu = { ...listed, lane: "site-harvest" as const, priceGbp: 6, publisher: "Via", sourceUrl: "https://via.example/drinks" };
    vi.spyOn(bundles, "ukPriceBundleRowsByVenue").mockResolvedValue({ status: "ready", byVenue: new Map([[id, [listed, menu]]]) });
    expect((await detail(id)).body.venue.priceUpdates?.drink).toMatchObject([{ drinkName: "Guinness", priceGbp: 6, source: { label: "Via" } }]);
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

  it("shows reviewed Bundobust prices without reading base shards", async () => {
    const read = vi.spyOn(fsPromises, "readFile");
    const { status, body } = await detail("venue-lds-1qq0i8s");
    expect(status).toBe(200);
    const venue = venueFromDetailPayload(body.venue);
    const menu = venueMenuForInspector(venue, venuePriceUpdatesOf(venue).drink);
    expect(menu.map((drink) => drink.name)).toContain("Rotating Cask Collaboration");
    expect(menu.map((drink) => drink.name)).toContain("Python Premium Lager");
    expect(read.mock.calls.some(([file]) => String(file).includes("/uk_base/"))).toBe(false);
  });
  it("the overlay file holds rows, or this test says nothing", () => {
    expect(drinkRows.length).toBeGreaterThan(0);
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

  it("publishes an empty pair for a pub the packs hold no row about", async () => {
    const read = vi.spyOn(fsPromises, "readFile");
    const { status, body } = await detail(PUB_WITH_NO_ROWS);
    expect(status).toBe(200);
    expect(body.venue.priceUpdates).toEqual({ drink: [], food: [] });
    expect(read.mock.calls.some(([file]) => String(file).includes("/uk_base/"))).toBe(false);
  });

  it("publishes null when a pack cannot be read, and reads again on the next open", async () => {
    const found = await resolvablePubWithRows();
    resetVenuePriceUpdatesForTests();

    const realReadFile = fsPromises.readFile.bind(fsPromises) as (
      ...args: unknown[]
    ) => Promise<unknown>;
    const readFile = vi.spyOn(fsPromises, "readFile").mockImplementation(((
      file: unknown,
      ...rest: unknown[]
    ) =>
      String(file).includes("price_updates")
        ? Promise.reject(new Error("EIO"))
        : realReadFile(file, ...rest)) as typeof fsPromises.readFile);

    const unread = await detail(found.id);
    expect(unread.status).toBe(200);
    expect(unread.body.venue.priceUpdates).toBeNull();

    readFile.mockRestore();

    const read = await detail(found.id);
    const rows = read.body.venue.priceUpdates?.drink ?? [];
    expect(rows.some((row) => row.venueKey === found.key)).toBe(true);
  });
});
