import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { importPubList } from "@/lib/pubListImport.server";

describe("pub list import", () => {
  beforeEach(() => vi.stubEnv("ANTHROPIC_API_KEY", ""));
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    null,
    "[{\"name\":\"The Harp\",\"areaHint\":\"\"}]",
    { name: "The Harp", areaHint: "" },
    [{ name: "The Harp" }],
    [{ name: 123, areaHint: "" }],
    [{ name: "The Harp", areaHint: null }],
    [{ name: "   ", areaHint: "" }],
    [{ name: "x".repeat(4001), areaHint: "" }],
    Array.from({ length: 41 }, () => ({ name: "The Harp", areaHint: "" })),
    [],
    [{ name: "The Invented Arms", areaHint: "" }],
  ])("retains the original unmatched line when fallback output is unusable: %j", async (output) => {
    const input = { text: "Try The Harp tonight." };
    const catalog = { curated: [], national: [] };
    const deterministic = await importPubList(input, catalog);

    expect(await importPubList(input, catalog, async () => output)).toEqual(deterministic);
  });

  it("keeps model errors and pasted text out of logs while retaining an unmatched line", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const result = await importPubList({ text: "Meet at The Harp, private group note." }, {
      curated: [], national: [],
    }, async () => { throw new Error("Private provider response."); });

    expect(result.items).toMatchObject([{ name: "Meet at The Harp", state: "unmatched" }]);
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("accepts actual area words but rejects a name embedded inside another word", async () => {
    const { items } = await importPubList({ text: "Visit The Crown in Richmond then The Harpoon." }, {
      curated: [
        { id: "soho", name: "The Crown", area: "Soho" },
        { id: "richmond", name: "The Crown", area: "Richmond" },
      ], national: [],
    }, async () => [
      { name: "The Crown", areaHint: "Richmond", venueId: "soho" },
      { name: "The Harp", areaHint: "" },
    ]);

    expect(items).toMatchObject([{ name: "The Crown", state: "matched", venue: { id: "richmond" } }]);
    expect(items[0]).not.toHaveProperty("venueId");
  });

  it("gives the adapter only text and never fetches the attribution URL", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No requests allowed."));
    const extract = vi.fn().mockResolvedValue([{ name: "The Harp", areaHint: "" }]);
    await importPubList({ text: "Try The Harp tonight.", sourceUrl: "https://example.org/private/post" }, {
      curated: [], national: [],
    }, extract);

    expect(extract).toHaveBeenCalledExactlyOnceWith("Try The Harp tonight.");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("extracts names from prose but drops a model's invented pub", async () => {
    const { items } = await importPubList({ text: "Try The Harp and then The Crown tonight." }, {
      curated: [
        { id: "harp", name: "The Harp", area: "Covent Garden" },
        { id: "crown-soho", name: "The Crown", area: "Soho" },
        { id: "crown-richmond", name: "The Crown", area: "Richmond" },
        { id: "invented", name: "The Invented Arms", area: "London" },
      ],
      national: [],
    }, async () => [
      { name: "The Harp", areaHint: "" },
      { name: "The Crown", areaHint: "Richmond" },
      { name: "The Invented Arms", areaHint: "" },
    ]);

    expect(items.map((item) => item.name)).toEqual(["The Harp", "The Crown"]);
    expect(items[0]).toMatchObject({ state: "matched", venue: { id: "harp" } });
    expect(items[1]).toMatchObject({ state: "ambiguous", areaHint: "" });
  });

  it.each([
    "not a link",
    "http://example.com/post",
    "javascript:alert(1)",
    "https://user:secret@example.com/post",
    "https://localhost/post",
    "https://localhost./post",
    "https://pub.local/post",
    "https://pub.internal/post",
    "https://127.0.0.1/post",
    "https://2130706433/post",
    "https://10.1.2.3/post",
    "https://192.168.1.2/post",
    "https://169.254.169.254/post",
    "https://100.64.0.1/post",
    "https://[::1]/post",
    "https://[::ffff:169.254.169.254]/post",
    "https://[fd00::1]/post",
  ])("refuses unsafe source links without returning their contents or making requests: %s", async (sourceUrl) => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No requests allowed."));

    await expect(importPubList({ text: "The Harp", sourceUrl }, { curated: [], national: [] }))
      .rejects.toThrow(new RangeError("Use a public HTTPS source link without credentials."));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps The Crown ambiguous and uses an area or postcode district only to break ties", async () => {
    const catalog = {
      curated: [
        { id: "crown-soho", name: "The Crown", area: "Soho", postcodeDistrict: "W1D" },
        { id: "crown-richmond", name: "The Crown", area: "Richmond", postcodeDistrict: "TW9" },
      ],
      national: [],
    };
    const { items } = await importPubList({ text: "The Crown\nThe Crown, Richmond\nThe Crown (W1D)\nThe Crown, Camden" }, catalog);

    expect(items[0]).toMatchObject({ state: "ambiguous", candidates: [{ id: "crown-soho" }, { id: "crown-richmond" }] });
    expect(items[0]).not.toHaveProperty("venue");
    expect(items[1]).toMatchObject({ state: "matched", venue: { id: "crown-richmond" } });
    expect(items[2]).toMatchObject({ state: "matched", venue: { id: "crown-soho" } });
    expect(items[3]).toMatchObject({ state: "ambiguous" });
  });

  it("does not turn a partial postcode district into a tie breaker", async () => {
    const { items } = await importPubList({ text: "The Crown, W1" }, {
      curated: [
        { id: "crown-soho", name: "The Crown", area: "Soho", postcodeDistrict: "W1D" },
        { id: "crown-richmond", name: "The Crown", area: "Richmond", postcodeDistrict: "TW9" },
      ],
      national: [],
    });

    expect(items[0]).toMatchObject({ state: "ambiguous" });
  });

  it("keeps national matches unpriced and does not copy extra catalog fields", async () => {
    const nationalVenue = {
      id: "osm-york", name: "The Blue Bell", area: "York", cheapestPrice: 1, creatorClaim: "Open all night",
    };
    const { items } = await importPubList({ text: "The Blue Bell, York" }, { curated: [], national: [nationalVenue] });

    expect(items[0]).toEqual({
      rawLine: "The Blue Bell, York", name: "The Blue Bell", areaHint: "York", state: "matched",
      venue: { id: "osm-york", name: "The Blue Bell", area: "York", layer: "national", price: null, hasPrice: false },
    });
  });

  it("marks closed pubs separately from matched pubs in either layer", async () => {
    const { items } = await importPubList({ text: "The Shut Door\nThe Closed Bell" }, {
      curated: [{ id: "shut", name: "The Shut Door", area: "Soho", closed: true }],
      national: [{ id: "closed", name: "The Closed Bell", area: "York", closed: true }],
    });

    expect(items.map((item) => item.state)).toEqual(["closed", "closed"]);
    expect(items[1]).toMatchObject({ venue: { layer: "national", price: null } });
  });

  it("does not replace an ambiguous curated name with a unique national match", async () => {
    const { items } = await importPubList({ text: "Crown" }, {
      curated: [
        { id: "crown-soho", name: "The Crown", area: "Soho" },
        { id: "crown-richmond", name: "The Crown", area: "Richmond" },
      ],
      national: [{ id: "osm-crown", name: "The Crown", area: "York" }],
    });

    expect(items[0]).toMatchObject({ state: "ambiguous", candidateCount: 3, candidates: [
      { id: "crown-soho" }, { id: "crown-richmond" }, { id: "osm-crown", layer: "national", price: null },
    ] });
  });
});

it("uses a named national area before a London namesake without that area", async () => {
  const catalog = {
    curated: [{ id: "london-blackfriar", name: "The Blackfriar", area: "City of London" }],
    national: [{ id: "salford-blackfriar", name: "The Blackfriar", area: "Salford" }],
  };
  const salford = await importPubList({ text: "The Blackfriar, Salford" }, catalog, async () => []);
  expect(salford.items[0]).toMatchObject({ state: "matched", venue: { id: "salford-blackfriar", layer: "national", price: null } });
  const london = await importPubList({ text: "The Blackfriar, City of London" }, catalog, async () => []);
  expect(london.items[0]).toMatchObject({ state: "matched", venue: { id: "london-blackfriar", layer: "curated" } });
});
