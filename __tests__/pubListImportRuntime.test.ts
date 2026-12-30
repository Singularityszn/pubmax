import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const files = vi.hoisted(() => ({ read: vi.fn(), readSync: vi.fn() }));

vi.mock("node:fs", async (original) => {
  const actual = await original<typeof import("node:fs")>();
  return {
    ...actual,
    promises: { ...actual.promises, readFile: files.read },
    readFileSync: (path: string, encoding: "utf8") =>
      /uk_base\/places\.json$/.test(String(path)) ? actual.readFileSync(path, encoding) : files.readSync(path, encoding),
  };
});
vi.mock("@/lib/venueAliases", () => ({
  loadVenueAliasResolver: async () => ({ canonical: (id: string) => id === "venue-uk-n9" ? "venue-harp" : id }),
}));
vi.mock("@/data/places_verification/closed_pubs.json", () => ({
  default: { verifiedAt: new Date().toISOString().slice(0, 10), osmRefs: ["n3"], curatedVenueIds: ["venue-closed"] },
}));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  files.read.mockResolvedValue(JSON.stringify({ rows: [
    {
      id: "venue-harp", name: "The Harp", borough: "Westminster", locality: "Covent Garden",
      lat: 51.509, lng: -0.126, cheapestPrice: 6,
      filterHints: { searchText: "The Harp, London WC2N 4HS" },
    },
  ] }));
  files.readSync.mockReturnValue(JSON.stringify({ pubs: [
    ["n9", "The Harp", "Chandos Place, London, WC2N 4HS", 51.509, -0.126],
    ["n1", "The Harp", "York, YO1 1AA", 53.96, -1.08],
    ["n2", "The Blue Bell", "York, YO1 1AA", 53.96, -1.08],
  ] }));
});

afterEach(() => vi.restoreAllMocks());

describe("pub list import with runtime venue data", () => {
  it("asks about a namesake when another line names its town and shows a linked pub only once", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No network allowed."));
    try {
      const { importPubList } = await import("@/lib/pubListImport.server");
      const { items } = await importPubList({ text: "The Harp\nThe Blue Bell\nThe Harp, York\nThe Invented Arms\nThe Harp, London\nThe Harp, WC2N" });

      expect(items).toMatchObject([
        { state: "ambiguous", candidateCount: 2, candidates: [
          { id: "venue-uk-n1", layer: "national", price: null },
          { id: "venue-harp", area: "Covent Garden", layer: "curated" },
        ] },
        { state: "matched", venue: { id: "venue-uk-n2", layer: "national", price: null } },
        { state: "matched", venue: { id: "venue-uk-n1", layer: "national", price: null } },
        { state: "unmatched", name: "The Invented Arms" },
        { state: "matched", venue: { id: "venue-harp", layer: "curated" } },
        { state: "matched", venue: { id: "venue-harp", layer: "curated" } },
      ]);
      expect(fetch).not.toHaveBeenCalled();
      expect(files.read).toHaveBeenCalledTimes(1);
      expect(files.read.mock.calls[0]?.[0]).toMatch(/public\/data\/venues_slim\.json$/);
    } finally {
      fetch.mockRestore();
    }
  });

  it("keeps a lone London pub selected until the list names another town or London has two", async () => {
    files.readSync.mockReturnValue(JSON.stringify({ pubs: [
      ["n9", "The Harp", "Chandos Place, London, WC2N 4HS", 51.509, -0.126],
      ["n1", "The Harp", "York, YO1 1AA", 53.96, -1.08],
      ["n4", "The Harp", "", 53.8, -1.55],
    ] }));
    const { importPubList } = await import("@/lib/pubListImport.server");
    const first = async (text: string) => (await importPubList({ text })).items.find((item) => item.name === "The Harp");
    const london = { state: "matched", venue: { id: "venue-harp", area: "Covent Garden" } };
    const asks = { state: "ambiguous", candidateCount: 3, candidates: [
      { id: "venue-uk-n1" }, { id: "venue-harp" }, { id: "venue-uk-n4", area: expect.stringMatching(/^Near \S/) },
    ] };

    expect(await first("The Harp\nThe Invented Arms")).toMatchObject(london);
    expect(await first("The Harp, London\nThe Invented Arms")).toMatchObject(london);
    expect(await first("Best pubs in York\nThe Harp")).toMatchObject(asks);
    for (const elsewhere of ["The Harp, Bristol", "The Harp, London Road, Bristol", "The Harp, BS1"]) {
      expect(await first(`${elsewhere}\nThe Invented Arms`)).toMatchObject({ state: "ambiguous", candidateCount: 3 });
    }

    vi.resetModules();
    files.readSync.mockReturnValue(JSON.stringify({ pubs: [
      ["n5", "The Harp", "42, Churton Street, London, SW1V 2LP", 51.4914, -0.1392],
      ["n1", "The Harp", "York, YO1 1AA", 53.96, -1.08],
    ] }));
    const again = await import("@/lib/pubListImport.server");
    for (const text of ["The Harp\nThe Invented Arms", "The Harp, London\nThe Invented Arms"]) {
      expect((await again.importPubList({ text })).items[0]).toMatchObject({
        state: "ambiguous", candidateCount: 2, candidates: [{ id: "venue-harp" }, { id: "venue-uk-n5" }],
      });
    }
  });

  it("keeps national ambiguity until an area or postcode selects one of all matches", async () => {
    files.readSync.mockReturnValue(JSON.stringify({ pubs: [
      ["n1", "The Blue Bell", "York, YO1 1AA", 53.96, -1.08],
      ["n2", "The Blue Bell", "Hull, HU1 1AA", 53.74, -0.33],
      ["n3", "The Blue Bell", "Leeds, LS1 1AA", 53.8, -1.55],
      ["n4", "The Blue Bell", "Durham, DH1 1AA", 54.78, -1.57],
      ["n5", "The Blue Bell", "Bath, BA1 1AA", 51.38, -2.36],
    ] }));
    const { importPubList } = await import("@/lib/pubListImport.server");
    const { items } = await importPubList({ text: "The Blue Bell\nThe Blue Bell, Bath\nThe Blue Bell, HU1" });

    expect(items).toMatchObject([
      { state: "ambiguous", candidateCount: 5 },
      { state: "matched", venue: { id: "venue-uk-n5", price: null } },
      { state: "matched", venue: { id: "venue-uk-n2", price: null } },
    ]);
    expect(items[0]?.state === "ambiguous" && items[0].candidates).toHaveLength(4);
  });

  it("marks closed pubs in both layers until the closure evidence expires", async () => {
    files.read.mockResolvedValue(JSON.stringify({ rows: [
      { id: "venue-closed", name: "The Closed Arms", borough: "Hackney", lat: 51.54, lng: -0.05 },
    ] }));
    files.readSync.mockReturnValue(JSON.stringify({ pubs: [
      ["n3", "The Closed Bell", "York, YO1 1AA", 53.96, -1.08],
    ] }));
    const { importPubList, importedVenuesById } = await import("@/lib/pubListImport.server");
    const input = { text: "The Closed Arms\nThe Closed Bell" };
    const { items } = await importPubList(input);

    expect(items).toMatchObject([
      { state: "closed", venue: { id: "venue-closed", closed: true, layer: "curated" } },
      { state: "closed", venue: { id: "venue-uk-n3", closed: true, layer: "national", price: null } },
    ]);
    const ids = ["venue-uk-n3", "venue-closed"];
    expect((await importedVenuesById(ids)).map((venue) => venue.closed)).toEqual([true, true]);

    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 365 * 86_400_000);
    expect((await importPubList(input)).items.map((item) => item.state)).toEqual(["matched", "matched"]);
    expect((await importedVenuesById(ids)).map((venue) => [venue.id, venue.closed])).toEqual([
      ["venue-uk-n3", undefined], ["venue-closed", undefined],
    ]);
  });

  it("uses curated locality, borough and postcode to resolve duplicate names", async () => {
    files.read.mockResolvedValue(JSON.stringify({ rows: [
      {
        id: "venue-soho", name: "The Crown", borough: "Westminster", locality: "Soho",
        lat: 51.51, lng: -0.13, filterHints: { searchText: "The Crown, W1D 1AA" },
      },
      { id: "venue-richmond", name: "The Crown", borough: "Richmond", lat: 51.46, lng: -0.3 },
    ] }));
    const { importPubList } = await import("@/lib/pubListImport.server");
    const { items } = await importPubList({ text: "The Crown\nThe Crown, Soho\nThe Crown, Westminster\nThe Crown, W1D" });

    expect(items).toMatchObject([
      { state: "ambiguous", candidateCount: 2 },
      { state: "matched", venue: { id: "venue-soho" } },
      { state: "matched", venue: { id: "venue-soho" } },
      { state: "matched", venue: { id: "venue-soho" } },
    ]);
  });

  it("retries an unavailable London catalogue without choosing a distant namesake", async () => {
    files.read.mockRejectedValueOnce(new Error("File unavailable."));
    const { importPubList } = await import("@/lib/pubListImport.server");

    await expect(importPubList({ text: "The Harp, Covent Garden\nThe Blue Bell" }))
      .rejects.toThrow("The pub catalogue is unavailable. Try again.");
    expect((await importPubList({ text: "The Harp, Covent Garden\nThe Blue Bell" })).items[0])
      .toMatchObject({ state: "matched", venue: { id: "venue-harp", layer: "curated" } });
  });
});

it("reports missing price evidence for a curated pub as well as national pubs", async () => {
  files.read.mockResolvedValue(JSON.stringify({ rows: [{
    id: "venue-harp", name: "The Harp", borough: "Westminster", locality: "Covent Garden",
    lat: 51.509, lng: -0.126, cheapestPrice: null,
  }] }));
  const { importPubList } = await import("@/lib/pubListImport.server");
  const result = await importPubList({ text: "The Harp, Covent Garden\nThe Blue Bell" });
  expect(result.items[0]).toMatchObject({ venue: { layer: "curated", hasPrice: false } });
  expect(result.items[1]).toMatchObject({ venue: { layer: "national", hasPrice: false, price: null } });
});
