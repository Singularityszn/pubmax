import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  BOUNDS_PAD_RATIO,
  MAX_PAN_PREFETCH_SHARDS,
  MAX_RESIDENT_SHARDS,
  PAN_AHEAD_PAD_RATIO,
  UK_BASE_ID_PREFIX,
  UK_BASE_MANIFEST_PATH,
  createUkBaseLoader,
  isUkBaseId,
  padBounds,
  padBoundsForPan,
  panDeltaBetween,
  parseUkBaseManifest,
  parseUkBaseShard,
  selectPanPrefetchShards,
  ukBasePubsForDrawableVenues,
  ukBaseIdFor,
  ukBasePubFromFeature,
  ukBasePubsToGeoJSON,
} from "@/lib/ukBasePubs";
import { ukBaseListedPintsMatchShard } from "@/lib/ukBaseListedPrice.mjs";
import { parseUkBaseOverview, ukBaseOverviewToGeoJSON } from "@/lib/ukBaseOverview";
import { buildUkBaseOverview } from "../scripts/lib/ukBaseOverview.mjs";
import { zoomIntoUkBaseOverview } from "@/components/map/canvas/ukBaseOverviewLayers";
import type { Map as MapLibreMap, MapGeoJSONFeature } from "maplibre-gl";
import { defined } from "@/__tests__/helpers/defined";

// A synthetic three-cell grid. The cells are disjoint so "which cells does this
// viewport need" is exact, and one of them is deliberately far away so an
// eviction can be observed without ambiguity.
const MANIFEST = {
  version: 1,
  urlPrefix: "/data/uk_base/",
  shards: [
    { id: "a", core: false, count: 2, bbox: [-0.2, 51.4, -0.1, 51.5] },
    { id: "b", core: false, count: 1, bbox: [-0.1, 51.4, 0.0, 51.5] },
    { id: "far", core: false, count: 1, bbox: [-2.3, 53.4, -2.2, 53.5] },
  ],
};

const BODIES: Record<string, unknown> = {
  [UK_BASE_MANIFEST_PATH]: MANIFEST,
  "/data/uk_base/a.json": {
    version: 1,
    cell: "a",
    pubs: [
      ["n1", "The Anchor", "1 Dock Road", 51.42, -0.18, "venue-owner"],
      ["w2", "The Bell", "", 51.44, -0.12, ""],
    ],
  },
  "/data/uk_base/b.json": {
    version: 1,
    cell: "b",
    pubs: [["n3", "The Crown", "3 High Street", 51.45, -0.05, ""]],
  },
  "/data/uk_base/far.json": {
    version: 1,
    cell: "far",
    pubs: [["n4", "The Deansgate", "", 53.47, -2.24, ""]],
  },
};

describe("UK base ids", () => {
  it("salts OSM refs so a base pub can never collide with a curated venue id", () => {
    expect(ukBaseIdFor("n251829660")).toBe("venue-uk-n251829660");
    expect(isUkBaseId("venue-uk-n251829660")).toBe(true);
    // The curated id shape the slim index emits.
    expect(isUkBaseId("venue-7l4pei")).toBe(false);
    expect(UK_BASE_ID_PREFIX.startsWith("venue-")).toBe(true);
  });

  it("stays inside the 64-character venue id cap the price writers enforce", () => {
    // The longest OSM ids in use are 11 digits plus a type letter.
    expect(ukBaseIdFor("n99999999999").length).toBeLessThanOrEqual(64);
  });
});

describe("parseUkBaseShard", () => {
  it("paints a current listed pint on its own base pin", () => {
    const observedAt = new Date(Date.now() - 86_400_000).toISOString();
    const pubs = parseUkBaseShard({
      pubs: [["n42", "The Anchor", "", 49.9, -6.3, ""], ["n43", "The Bell", "", 49.91, -6.3, ""]],
      listedPints: { n42: [535, observedAt], n43: [475, "2024-01-01"] },
    });
    const [feature, expired] = ukBasePubsToGeoJSON(pubs).features;
    expect(feature?.properties).toMatchObject({ listedPriceGbp: 5.35, listedPriceLabel: "£5.35" });
    expect(expired?.properties).not.toHaveProperty("listedPriceGbp");
    expect(ukBasePubsForDrawableVenues(pubs, new Set(), 5).map((pub) => pub.id)).toEqual(["venue-uk-n43"]);
  });
  it("validates the listed pint the parser paints on an unnamed base pub", () => {
    const observedAt = new Date(Date.now() - 86_400_000).toISOString();
    const shard = {
      pubs: [["w254807250", "", "", 53.4, -3.0, "venue-liv-1ogjkah"]],
      listedPints: { w254807250: [520, observedAt] },
    };
    expect(parseUkBaseShard(shard)[0]).toMatchObject({ unnamed: true, listedPint: [520, observedAt] });
    expect(ukBaseListedPintsMatchShard(shard.listedPints, shard.pubs)).toBe(true);
    expect(ukBaseListedPintsMatchShard({ n99: [520, observedAt] }, shard.pubs)).toBe(false);
  });
  it.each(["nearest_region", "uk_median"])("preserves %s through streamed pins and restoration", (basis) => {
    const [pub] = parseUkBaseShard({
      estimateBases: [basis],
      estimateComputedAt: "2026-11-21T00:00:00Z",
      pubs: [["n42", "The Anchor", "", 49.9, -6.3, ""]],
      estimates: [[600, 0, 3, basis === "uk_median" ? "UK" : "M"]],
    });
    const target = defined(pub);
    expect(target.estimate).toMatchObject({ basis, priceGbp: 6, sampleSize: 3 });
    const feature = defined(ukBasePubsToGeoJSON([target], null, null, new Map([[target.id, "absent"]])).features[0]);
    expect(feature.properties?.estimateLabel).toBe("est. £6.00");
    expect(ukBasePubFromFeature(feature)?.estimate).toEqual(target.estimate);
  });
  it("retains a sampled estimate on a streamed pub", () => {
    const pubs = parseUkBaseShard({
      estimateBases: ["nearby", "locality", "regional_baseline"],
      estimateComputedAt: "2026-11-13T03:24:34.629Z",
      pubs: [["n42", "The Anchor", "", 53.48, -2.24, ""]],
      estimates: [[550, 0, 3, 2]],
    });
    expect(pubs[0]).toMatchObject({
      estimate: { priceGbp: 5.5, basis: "nearby", sampleSize: 3, detail: 2, computedAt: "2026-11-13T03:24:34.629Z" },
    });
  });

  it("shows an estimate only after public price absence is known", () => {
    const [pub] = parseUkBaseShard({
      estimateBases: ["nearby", "locality", "regional_baseline"],
      estimateComputedAt: "2026-11-13T03:24:34.629Z",
      pubs: [["n42", "The Anchor", "", 53.48, -2.24, ""]],
      estimates: [[550, 0, 3, 2]],
    });
    const target = defined(pub);
    const feature = (presence: "absent" | "present" | "unknown") =>
      defined(ukBasePubsToGeoJSON([target], null, null, new Map([[target.id, presence]])).features[0]);
    expect(feature("absent").properties?.estimateLabel).toBe("est. £5.50");
    expect(feature("present").properties?.estimateLabel).toBeUndefined();
    expect(feature("unknown").properties?.estimateLabel).toBeUndefined();
    for (const state of ["absent", "present", "unknown"] as const) {
      expect(ukBasePubFromFeature(feature(state))?.estimate).toEqual(target.estimate);
    }
    const initial = defined(ukBasePubsToGeoJSON([target]).features[0]);
    expect(initial.properties?.estimateLabel).toBeUndefined();
    expect(ukBasePubFromFeature(initial)?.estimate).toEqual(target.estimate);
    const provisional = defined(ukBasePubsToGeoJSON([target], new Set([target.id])).features[0]);
    expect(provisional.properties?.estimateLabel).toBeUndefined();
    expect(ukBasePubFromFeature(provisional)?.estimate).toEqual(target.estimate);
    const spoons = defined(ukBasePubsToGeoJSON([target], null, { byVenueId: new Map(), modalMilliunits: 12_785 }).features[0]);
    expect(spoons.properties?.estimateLabel).toBeUndefined();
    expect(ukBasePubFromFeature(spoons)?.estimate).toEqual(target.estimate);
  });

  it("ignores invalid estimate metadata without losing a version-1 pub", () => {
    for (const estimate of [[199, 0, 3, 2], [550, 0, 2, 2], [550, 0, 3, 5], [550, 1, 3, ""], [550, 0, 3, 2, "invalid"], [550, 99, 3, 2]]) {
      const [pub] = parseUkBaseShard({
        estimateBases: ["nearby", "locality", "regional_baseline"],
        estimateComputedAt: "2026-11-13T03:24:34.629Z",
        pubs: [["n42", "The Anchor", "", 53.48, -2.24, ""]],
        estimates: [estimate],
      });
      expect(pub?.id).toBe("venue-uk-n42");
      expect(pub?.estimate).toBeUndefined();
    }
  });

  it("keeps estimates aligned with pubs and rejects an incomplete metadata array", () => {
    const body = {
      estimateBases: ["nearby", "locality", "regional_baseline"],
      estimateComputedAt: "2026-11-21T00:00:00Z",
      pubs: [["n1", "One", "", 53.48, -2.24, ""], ["n2", "Two", "", 53.48, -2.24, ""]],
      estimates: [null, [550, 0, 3, 2]],
    };
    const [one, two] = parseUkBaseShard(body);
    expect(one?.estimate).toBeUndefined();
    expect(two?.estimate?.priceGbp).toBe(5.5);
    expect(parseUkBaseShard({ ...body, estimates: [body.estimates[1]] }).every((pub) => !pub.estimate)).toBe(true);
  });

  it("decodes dated estimates for bars without changing the kind column", () => {
    const [pub] = parseUkBaseShard({
      estimateBases: ["nearby", "locality", "regional_baseline"],
      estimateComputedAt: "2026-11-21T00:00:00Z",
      pubs: [["w42", "The Bar", "", 53.48, -2.24, "", "bar"]],
      estimates: [[550, 2, 4, "Manchester", "2026-11-13"]],
    });
    expect(pub).toMatchObject({ kind: "bar", estimate: { computedAt: "2026-11-13", priceGbp: 5.5 } });
  });

  it("turns tuple rows into pubs with salted ids", () => {
    expect(parseUkBaseShard(BODIES["/data/uk_base/a.json"])).toEqual([
      {
        id: "venue-uk-n1",
        name: "The Anchor",
        address: "1 Dock Road",
        lat: 51.42,
        lng: -0.18,
        curatedVenueId: "venue-owner",
        kind: "pub",
      },
      {
        id: "venue-uk-w2",
        name: "The Bell",
        address: "",
        lat: 51.44,
        lng: -0.12,
        curatedVenueId: "",
        kind: "pub",
      },
    ]);
  });

  it("drops malformed rows rather than poisoning the map", () => {
    const pubs = parseUkBaseShard({
      pubs: [
        ["n1", "Good", "", 51.4, -0.1, ""],
        ["n2", "", "", 51.4, -0.1, "", "bar"], // a bar with no name
        ["n3", "Bad coords", "", "51.4", -0.1, ""],
        ["n4", "Too short", 51.4],
        ["n5", "Bad owner", "", 51.4, -0.1, 42],
        null,
      ],
    });
    expect(pubs.map((p) => p.name)).toEqual(["Good"]);
  });

  it("is honest-empty on a non-object or shapeless payload", () => {
    expect(parseUkBaseShard(null)).toEqual([]);
    expect(parseUkBaseShard({ pubs: "nope" })).toEqual([]);
    expect(parseUkBaseShard([])).toEqual([]);
  });
});

describe("parseUkBaseManifest", () => {
  it("expands compact shard entries before shared manifest validation", () => {
    expect(parseUkBaseManifest(MANIFEST)?.shards.map((shard) => shard.url)).toEqual([
      "/data/uk_base/a.json",
      "/data/uk_base/b.json",
      "/data/uk_base/far.json",
    ]);
  });

  it.each([
    { ...MANIFEST, urlPrefix: undefined },
    { ...MANIFEST, urlPrefix: "/data/venues_slim/" },
    {
      ...MANIFEST,
      shards: [{ ...MANIFEST.shards[0], url: "/data/uk_base/wrong.json" }],
    },
    {
      ...MANIFEST,
      shards: [{ ...MANIFEST.shards[0], id: "../escape" }],
    },
  ])("rejects a compact manifest without safe derivable URLs", (manifest) => {
    expect(parseUkBaseManifest(manifest)).toBeNull();
  });
});

describe("ukBasePubsToGeoJSON", () => {
  const pubs = parseUkBaseShard(BODIES["/data/uk_base/a.json"]);

  it("carries the whole record and NOTHING the price system could read", () => {
    const [feature] = ukBasePubsToGeoJSON(pubs).features;
    expect(defined(feature).properties).toEqual({
      id: "venue-uk-n1",
      name: "The Anchor",
      address: "1 Dock Road",
      curatedVenueId: "venue-owner",
      provisional: false,
    });
    // No bucket / price / story: the price-colour system must find nothing here.
    expect(defined(feature).properties).not.toHaveProperty("bucket");
    expect(defined(feature).properties).not.toHaveProperty("cheapestPrice");
    expect(defined(feature).geometry).toEqual({ type: "Point", coordinates: [-0.18, 51.42] });
  });

  it("gives an unpriced base pub outside the ranking nothing a pin could paint with", () => {
    // The lens is ON and holds nothing about this pub. Nothing is stamped, so
    // `UK_BASE_ICON_IMAGE_EXPR`'s `["has", "spoonsBucket"]` test is false and
    // the pin keeps the no-price glyph, exactly as it does with the lens off.
    const [feature] = ukBasePubsToGeoJSON(pubs, null, {
      byVenueId: new Map([
        ["venue-uk-somewhere-else", { milliunits: 20_000, pence: 995 }],
      ]),
      modalMilliunits: 12_785,
    }).features;

    expect(defined(feature).properties).not.toHaveProperty("spoonsBucket");
    expect(defined(feature).properties).not.toHaveProperty("spoonsLabel");
    expect(defined(feature).properties).not.toHaveProperty("bucket");
    expect(defined(feature).properties).not.toHaveProperty("priceLabel");
  });

  it("binds a provisional mark by stable salted base id without adding price authority", () => {
    const features = ukBasePubsToGeoJSON(
      pubs,
      new Set(["venue-uk-w2"]),
    ).features;

    expect(features[0]?.properties).toEqual({
      id: "venue-uk-n1",
      name: "The Anchor",
      address: "1 Dock Road",
      curatedVenueId: "venue-owner",
      provisional: false,
    });
    expect(features[1]?.properties).toEqual({
      id: "venue-uk-w2",
      name: "The Bell",
      address: "",
      curatedVenueId: "",
      provisional: true,
    });
    expect(features[1]?.properties).not.toHaveProperty("bucket");
    expect(features[1]?.properties).not.toHaveProperty("cheapestPrice");
    expect(features[1]?.properties).not.toHaveProperty("priceLabel");
  });

  it("suppresses only a base pub whose recorded curated owner is drawable", () => {
    expect(
      ukBasePubsForDrawableVenues(pubs, new Set(["venue-owner"])).map(
        (pub) => pub.id,
      ),
    ).toEqual(["venue-uk-w2"]);
    expect(
      ukBasePubsForDrawableVenues(
        pubs,
        new Set(["venue-somewhere-else"]),
      ).map((pub) => pub.id),
    ).toEqual(["venue-uk-n1", "venue-uk-w2"]);
  });

  it("round-trips back to the pub a tap needs", () => {
    const [feature] = ukBasePubsToGeoJSON(pubs).features;
    expect(ukBasePubFromFeature(defined(feature))).toEqual(pubs[0]);
  });

  it("refuses a feature that is not a base pin", () => {
    expect(ukBasePubFromFeature({ properties: { id: "venue-7l4pei", name: "X" } })).toBeNull();
    expect(
      ukBasePubFromFeature({
        properties: { id: "venue-uk-n1", name: "X" },
        geometry: { type: "LineString", coordinates: [] },
      }),
    ).toBeNull();
  });
});

describe("padBounds", () => {
  it("grows the viewport by the pan-ahead ratio on both axes", () => {
    const padded = padBounds({ west: -1, south: 51, east: 1, north: 52 });
    expect(padded.west).toBeCloseTo(-1 - 2 * BOUNDS_PAD_RATIO);
    expect(padded.east).toBeCloseTo(1 + 2 * BOUNDS_PAD_RATIO);
    expect(padded.south).toBeCloseTo(51 - BOUNDS_PAD_RATIO);
    expect(padded.north).toBeCloseTo(52 + BOUNDS_PAD_RATIO);
  });
});

describe("createUkBaseLoader", () => {
  const realFetch = globalThis.fetch;
  let fetched: string[] = [];

  function installFetch(
    fail: Set<string> = new Set(),
    bodies: Record<string, unknown> = BODIES,
  ) {
    fetched = [];
    globalThis.fetch = ((input: RequestInfo | URL) => {
      const url = String(input);
      fetched.push(url);
      if (fail.has(url)) return Promise.reject(new Error("cellar signal"));
      if (url in bodies) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(bodies[url]) } as Response);
      }
      return Promise.resolve({ ok: false, status: 404 } as Response);
    }) as typeof fetch;
  }

  beforeEach(() => installFetch());
  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.restoreAllMocks();
  });

  it("fetches only the cells the viewport covers, and the manifest exactly once", async () => {
    const loader = createUkBaseLoader();
    const { pubs } = await loader.pubsForBounds({
      west: -0.19,
      south: 51.42,
      east: -0.17,
      north: 51.44,
    });
    expect(pubs.map((p) => p.name).sort()).toEqual(["The Anchor", "The Bell"]);
    expect(fetched).toContain("/data/uk_base/a.json");
    // Manchester is nowhere near this viewport and must cost nothing.
    expect(fetched).not.toContain("/data/uk_base/far.json");

    fetched = [];
    await loader.pubsForBounds({ west: -0.19, south: 51.42, east: -0.17, north: 51.44 });
    expect(fetched).toEqual([]);
  });

  it("returns the whole viewport's set, not just the newly fetched cell", async () => {
    const loader = createUkBaseLoader();
    await loader.pubsForBounds({ west: -0.19, south: 51.42, east: -0.17, north: 51.44 });
    const { pubs: both } = await loader.pubsForBounds({ west: -0.15, south: 51.42, east: -0.03, north: 51.46 });
    // A source setData replaces everything, so a partial answer would blank the
    // cells the camera is still over.
    expect(both.map((p) => p.name).sort()).toEqual(["The Anchor", "The Bell", "The Crown"]);
  });

  it("reads this deploy's manifest, not the one a returning browser cached last deploy", async () => {
    const fresh = { ...MANIFEST, urlPrefix: "/data/uk_base/packs/1111111111111111/" };
    const freshShard = { version: 1, cell: "a", pubs: [
      ["n1", "The Anchor", "1 Dock Road", 51.42, -0.18, "venue-new-owner"], ["w2", "The Bell", "", 51.44, -0.12, ""],
    ] };
    vi.stubEnv("NEXT_PUBLIC_SW_VERSION", "deploy-2");
    vi.resetModules();
    try {
      const fresher = await import("@/lib/ukBasePubs");
      installFetch(new Set(), {
        ...BODIES,
        [`${UK_BASE_MANIFEST_PATH}?v=deploy-1`]: MANIFEST,
        [`${UK_BASE_MANIFEST_PATH}?v=deploy-2`]: fresh,
        [`${fresh.urlPrefix}a.json`]: freshShard,
      });
      const { pubs } = await fresher.createUkBaseLoader()
        .pubsForBounds({ west: -0.19, south: 51.42, east: -0.17, north: 51.44 });
      expect(pubs.find((pub) => pub.id === "venue-uk-n1")?.curatedVenueId).toBe("venue-new-owner");
      expect(fresher.ukBasePubsForDrawableVenues(pubs, new Set(["venue-new-owner"])).map((pub) => pub.name))
        .toEqual(["The Bell"]);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("degrades to no pins (and retries next time) when a cell fails", async () => {
    installFetch(new Set(["/data/uk_base/a.json"]));
    const loader = createUkBaseLoader();
    expect(await loader.pubsForBounds({ west: -0.19, south: 51.42, east: -0.17, north: 51.44 })).toEqual({
      status: "unavailable",
      pubs: [],
    });

    installFetch();
    const { pubs: retried } = await loader.pubsForBounds({ west: -0.19, south: 51.42, east: -0.17, north: 51.44 });
    expect(retried.map((p) => p.name)).toEqual(["The Anchor", "The Bell"]);
  });

  it.each([
    ["version", { ...(BODIES["/data/uk_base/a.json"] as object), version: 2 }],
    ["cell", { ...(BODIES["/data/uk_base/a.json"] as object), cell: "wrong" }],
    [
      "partial rows",
      {
        version: 1,
        cell: "a",
        pubs: [
          ["n1", "The Anchor", "1 Dock Road", 51.42, -0.18, "venue-owner"],
          ["w2", "", "", 51.44, -0.12, "", "bar"],
        ],
      },
    ],
  ])("does not cache a shard with invalid %s", async (_field, malformed) => {
    const loader = createUkBaseLoader();
    installFetch(
      new Set(),
      { ...BODIES, "/data/uk_base/a.json": malformed },
    );
    expect(
      await loader.pubsForBounds({
        west: -0.19,
        south: 51.42,
        east: -0.17,
        north: 51.44,
      }),
    ).toEqual({ status: "unavailable", pubs: [] });

    installFetch();
    const { pubs: retried } = await loader.pubsForBounds({
      west: -0.19,
      south: 51.42,
      east: -0.17,
      north: 51.44,
    });
    expect(retried.map((pub) => pub.name).sort()).toEqual(["The Anchor", "The Bell"]);
  });

  it("yields no pins at all when the manifest is unreachable", async () => {
    installFetch(new Set([UK_BASE_MANIFEST_PATH]));
    const loader = createUkBaseLoader();
    expect(
      await loader.pubsForBounds({
        west: -0.19,
        south: 51.42,
        east: -0.17,
        north: 51.44,
      }),
    ).toEqual({ status: "unavailable", pubs: [] });
  });

  it("reports a successful viewport with no matching cells as ready-empty", async () => {
    const loader = createUkBaseLoader();
    expect(
      await loader.pubsForBounds({
        west: 10,
        south: 40,
        east: 11,
        north: 41,
      }),
    ).toEqual({ status: "ready", pubs: [] });
  });

  it("omits a verified-closed pub from the drawable set and leaves the shard row in place", async () => {
    const loader = createUkBaseLoader({ closedOsmRefs: new Set(["n1"]) });
    const { pubs } = await loader.pubsForBounds({
      west: -0.19,
      south: 51.42,
      east: -0.17,
      north: 51.44,
    });
    expect(pubs.map((pub) => pub.name)).toEqual(["The Bell"]);
    expect(parseUkBaseShard(BODIES["/data/uk_base/a.json"])).toHaveLength(2);
    expect(loader.find("venue-uk-n1")).toBeNull();
  });

  it("find() resolves a resident pub by id and nothing else", async () => {
    const loader = createUkBaseLoader();
    await loader.pubsForBounds({ west: -0.19, south: 51.42, east: -0.17, north: 51.44 });
    expect(loader.find("venue-uk-n1")?.name).toBe("The Anchor");
    expect(loader.find("venue-uk-n4")).toBeNull(); // never loaded
    expect(loader.find("venue-7l4pei")).toBeNull(); // curated ids are not ours
  });

  it("reconsiders a resident closure at expiry without fetching the shard again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2027-09-14T23:59:59Z"));
      installFetch(new Set(), {
        ...BODIES,
        [UK_BASE_MANIFEST_PATH]: {
          ...MANIFEST,
          shards: MANIFEST.shards.map((shard) => shard.id === "a" ? { ...shard, count: 1 } : shard),
        },
        "/data/uk_base/a.json": {
          version: 1,
          cell: "a",
          pubs: [["w65382138", "The Kentish Drovers", "", 51.42, -0.18, ""]],
        },
      });
      const loader = createUkBaseLoader();
      const bounds = { west: -0.19, south: 51.42, east: -0.17, north: 51.44 };
      expect((await loader.pubsForBounds(bounds)).pubs).toEqual([]);
      expect(loader.find("venue-uk-w65382138")).toBeNull();
      expect(await loader.restorePub("venue-uk-w65382138", { lat: 51.42, lng: -0.18 })).toBeNull();
      fetched = [];
      vi.setSystemTime(new Date("2027-09-15T00:00:00Z"));
      expect((await loader.pubsForBounds(bounds)).pubs.map((pub) => pub.id)).toEqual(["venue-uk-w65382138"]);
      expect(loader.find("venue-uk-w65382138")?.name).toBe("The Kentish Drovers");
      expect((await loader.restorePub("venue-uk-w65382138"))?.name).toBe("The Kentish Drovers");
      expect(fetched).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps residency bounded so panning the country cannot grow the tab", () => {
    // The cap stops the country-wide pack accumulating across a long session;
    // the fetch path is exercised above, this pins the contract itself.
    expect(MAX_RESIDENT_SHARDS).toBe(12);
    expect(MAX_RESIDENT_SHARDS).toBeLessThanOrEqual(12);
    expect(MAX_PAN_PREFETCH_SHARDS).toBeGreaterThan(0);
    expect(MAX_PAN_PREFETCH_SHARDS).toBeLessThan(MAX_RESIDENT_SHARDS);
  });

  it("restorePub resolves a pub by id via the hint cell without a viewport stream", async () => {
    const loader = createUkBaseLoader();
    const pub = await loader.restorePub("venue-uk-n1", { lat: 51.42, lng: -0.18 });
    expect(pub?.name).toBe("The Anchor");
    // No hint and not resident → null (caller fails closed or asks the server).
    const cold = createUkBaseLoader();
    expect(await cold.restorePub("venue-uk-n1")).toBeNull();
    expect(await cold.restorePub("venue-uk-n0000000000", { lat: 51.42, lng: -0.18 })).toBeNull();
  });

  it("warms a pan-ahead neighbour into residency without returning it as drawn", async () => {
    const loader = createUkBaseLoader();
    // First settle over cell a only.
    await loader.pubsForBounds({
      west: -0.19,
      south: 51.42,
      east: -0.17,
      north: 51.44,
    });
    fetched = [];
    // Pan east: draw pad still only a, but the pan-ahead stretch reaches b.
    const { pubs: drawn } = await loader.pubsForBounds({
      west: -0.13,
      south: 51.42,
      east: -0.11,
      north: 51.44,
    });
    expect(drawn.map((p) => p.name).sort()).toEqual(["The Anchor", "The Bell"]);
    expect(drawn.map((p) => p.name)).not.toContain("The Crown");
    // Prefetch warmed b into residency; find must not need another fetch.
    const before = [...fetched];
    expect(loader.find("venue-uk-n3")?.name).toBe("The Crown");
    expect(fetched).toEqual(before);
    expect(before).toContain("/data/uk_base/b.json");
  });
});

describe("pan residency helpers", () => {
  it("ignores zoom-only settles and stretches only the leading pan edges", () => {
    const a = { west: -0.2, south: 51.4, east: -0.1, north: 51.5 };
    const zoomOnly = { west: -0.19, south: 51.41, east: -0.11, north: 51.49 };
    // Centres identical → no pan.
    expect(
      panDeltaBetween(a, { west: -0.2, south: 51.4, east: -0.1, north: 51.5 }),
    ).toBeNull();
    // Same centre, tighter bounds → a zoom, not a pan.
    expect(panDeltaBetween(a, zoomOnly)).toBeNull();
    const east = panDeltaBetween(a, {
      west: -0.1,
      south: 51.4,
      east: 0.0,
      north: 51.5,
    });
    expect(east?.dLng).toBeGreaterThan(0);
    const padded = padBoundsForPan(a, east);
    const plain = padBounds(a);
    expect(padded.east).toBeGreaterThan(plain.east);
    expect(padded.west).toBe(plain.west);
    expect(padded.east - plain.east).toBeCloseTo(
      Math.abs(a.east - a.west) * PAN_AHEAD_PAD_RATIO,
    );
  });

  it("selects only non-drawn shards inside the pan-ahead pad, up to budget", () => {
    const shards = [
      {
        id: "a",
        core: false,
        url: "/data/uk_base/a.json",
        count: 1,
        bbox: [-0.2, 51.4, -0.1, 51.5] as [number, number, number, number],
      },
      {
        id: "b",
        core: false,
        url: "/data/uk_base/b.json",
        count: 1,
        bbox: [-0.1, 51.4, 0.0, 51.5] as [number, number, number, number],
      },
      {
        id: "far",
        core: false,
        url: "/data/uk_base/far.json",
        count: 1,
        bbox: [-2.3, 53.4, -2.2, 53.5] as [number, number, number, number],
      },
    ];
    const drawn = new Set(["/data/uk_base/a.json"]);
    const panPad = { west: -0.2, south: 51.4, east: 0.05, north: 51.5 };
    const picked = selectPanPrefetchShards(shards, drawn, panPad, 1);
    expect(picked.map((s) => s.id)).toEqual(["b"]);
    expect(selectPanPrefetchShards(shards, drawn, panPad, 0)).toEqual([]);
  });
});

describe("UK base overview", () => {
  it("counts named pubs and bars at a named member's position", () => {
    const overview = buildUkBaseOverview(
      { urlPrefix: "/data/uk_base/packs/0123456789abcdef/", generatedFrom: { count: 5 } },
      [
        { id: "b", rows: [["n3", "C", "", 53.4, -2.2, "", "bar"]] },
        {
          id: "a",
          rows: [
            ["n0", "", "", 51.4, -0.3, ""],
            ["n1", "A", "", 51.5, -0.2, ""],
            ["n2", "B", "", 51.6, -0.1, "", "bar"],
          ],
        },
        { id: "c", rows: [["n4", "", "", 57.59819, -7.15917, ""]] },
        { id: "d", rows: [] },
      ],
    );
    expect(overview.count).toBe(3);
    expect(overview.cells).toEqual([
      [51.5, -0.2, 2],
      [53.4, -2.2, 1],
    ]);
    expect(ukBaseOverviewToGeoJSON(parseUkBaseOverview(overview) ?? []).features).toEqual([
      { type: "Feature", geometry: { type: "Point", coordinates: [-0.2, 51.5] }, properties: { n: 2 } },
      { type: "Feature", geometry: { type: "Point", coordinates: [-2.2, 53.4] }, properties: { n: 1 } },
    ]);
  });

  it("omits cells with only unnamed pubs", () => {
    const overview = buildUkBaseOverview({ urlPrefix: "/x/", generatedFrom: { count: 1 } }, [
      { id: "57.50_-7.25", rows: [["n5240171445", "", "", 57.59819, -7.15917, ""]] },
    ]);
    expect(overview.count).toBe(0);
    expect(overview.cells).toEqual([]);
  });

  it("opens a real pub from the sparse Scottish cell", async () => {
    const overview = buildUkBaseOverview({ urlPrefix: "/x/", generatedFrom: { count: 3 } }, [
      {
        id: "56.25_-3.75",
        rows: [
          ["n0", "", "", 56.4, -3.6, ""],
          ["n1", "A", "", 56.29587, -3.70691, ""],
          ["n2", "B", "", 56.4256, -3.51784, ""],
        ],
      },
    ]);
    const points = parseUkBaseOverview(overview);
    expect(points).not.toBeNull();
    const feature = defined(ukBaseOverviewToGeoJSON(points ?? []).features[0]);
    const flyTo = vi.fn();
    await zoomIntoUkBaseOverview(
      { getSource: () => undefined } as unknown as MapLibreMap,
      feature as MapGeoJSONFeature,
      12,
      flyTo,
    );
    expect(flyTo).toHaveBeenCalledExactlyOnceWith([-3.70691, 56.29587], 12);
    expect(feature.properties).toEqual({ n: 2 });
  });

  it.each([12, 13])("opens a cluster member when expansion reaches zoom %i", async (zoom) => {
    const source = {
      getClusterExpansionZoom: async () => zoom,
      getClusterLeaves: async () => [{ geometry: { type: "Point", coordinates: [-3.70691, 56.29587] } }],
    };
    const flyTo = vi.fn();
    await zoomIntoUkBaseOverview(
      { getSource: () => source } as unknown as MapLibreMap,
      {
        geometry: { type: "Point", coordinates: [-3.612, 56.361] },
        properties: { cluster_id: 7 },
      } as unknown as MapGeoJSONFeature,
      12,
      flyTo,
    );
    expect(flyTo).toHaveBeenCalledExactlyOnceWith([-3.70691, 56.29587], 12);
  });

  it("keeps expanding the cluster below the pin threshold", async () => {
    const flyTo = vi.fn();
    await zoomIntoUkBaseOverview(
      { getSource: () => ({ getClusterExpansionZoom: async () => 10 }) } as unknown as MapLibreMap,
      {
        geometry: { type: "Point", coordinates: [-3.612, 56.361] },
        properties: { cluster_id: 7 },
      } as unknown as MapGeoJSONFeature,
      12,
      flyTo,
    );
    expect(flyTo).toHaveBeenCalledExactlyOnceWith([-3.612, 56.361], 10);
  });

  it.each(["source", "expansion", "leaves", "empty"])(
    "keeps the overview when the %s lookup fails",
    async (failure) => {
      const flyTo = vi.fn();
      const source = {
        getClusterExpansionZoom: async () => {
          if (failure === "expansion") throw new Error("missing cluster");
          return 12;
        },
        getClusterLeaves: async () => {
          if (failure === "leaves") throw new Error("missing cluster");
          return [];
        },
      };
      await zoomIntoUkBaseOverview(
        { getSource: () => failure === "source" ? undefined : source } as unknown as MapLibreMap,
        {
          geometry: { type: "Point", coordinates: [-3.612, 56.361] },
          properties: { cluster_id: 7 },
        } as unknown as MapGeoJSONFeature,
        12,
        flyTo,
      );
      expect(flyTo).not.toHaveBeenCalled();
    },
  );

  it("refuses to build an overview that disagrees with the manifest's count", () => {
    expect(() =>
      buildUkBaseOverview({ urlPrefix: "/x/", generatedFrom: { count: 5 } }, [
        { id: "a", rows: [["n0", "", "", 51.4, -0.3, ""], ["n1", "A", "", 51.5, -0.2, ""]] },
      ]),
    ).toThrow(/manifest states 5/);
  });

  it("fails closed on a file it does not understand", () => {
    expect(parseUkBaseOverview({ version: 1, cells: [[51.5, -0.1, 12]] })).toEqual([
      { lat: 51.5, lng: -0.1, count: 12 },
    ]);
    expect(parseUkBaseOverview({ version: 2, cells: [[51.5, -0.1, 12]] })).toBeNull();
    expect(parseUkBaseOverview({ version: 1, cells: [[51.5, -0.1, 0]] })).toBeNull();
    expect(parseUkBaseOverview({ version: 1, cells: [[51.5, -0.1, 1.5]] })).toBeNull();
    expect(parseUkBaseOverview({ version: 1, cells: [[95, -0.1, 3]] })).toBeNull();
    expect(parseUkBaseOverview(null)).toBeNull();
  });
});
