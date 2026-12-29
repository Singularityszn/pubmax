import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UK_BASE_ID_PREFIX } from "@/lib/cityVenueIds";
import {
  PAN_AHEAD_PAD_RATIO,
  UK_BASE_MANIFEST_PATH,
  createUkBaseLoader,
  isUkBaseId,
  padBounds,
  padBoundsForPan,
  panDeltaBetween,
  parseUkBaseShard,
  ukBasePubsForDrawableVenues,
  ukBaseIdFor,
  ukBasePubFromFeature,
  ukBasePubsToGeoJSON,
} from "@/lib/ukBasePubs";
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
});

describe("parseUkBaseShard", () => {
  it("corrects the Watergates door number only while that bar has the old map address", () => {
    const old = "17, Watergate Street, Chester, CH1 2LB";
    const source = ["n5581329427", "Watergates Bar", old, 53.19013, -2.89235, "", "bar"];
    const values = [source, ["n9", ...source.slice(1)], [source[0], "Leche House", ...source.slice(2)],
      [source[0], source[1], "11 Watergate Street", ...source.slice(3)]];
    const pubs = values.map((row) => defined(parseUkBaseShard({ pubs: [row] })[0]));
    expect(pubs.map((p) => p.address)).toEqual([
      "11-15 Watergate Street, Chester, CH1 2LB", old, old, "11 Watergate Street",
    ]);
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
    expect(feature("absent").properties?.estimateLabel).toBe("£5.50");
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
    expect(parseUkBaseShard({ ...body, estimates: [[], body.estimates[1]] })).toEqual([one, two]);
    expect(parseUkBaseShard({ ...body, estimates: [body.estimates[1]] }).every((pub) => !pub.estimate)).toBe(true);
  });
});

describe("ukBasePubsToGeoJSON", () => {
  const pubs = parseUkBaseShard(BODIES["/data/uk_base/a.json"]);

  it("shows only the named pint on a pin and restores the usual figure when cleared", () => {
    const targets = pubs.map((pub) => ({ ...pub, listedPint: [199, "2026-11-18"] as [number, string] }));
    const selected = new Map([[defined(targets[0]).id, 399]]);
    const render = (prices?: ReadonlyMap<string, number>) =>
      ukBasePubsToGeoJSON(targets, null, null, null, prices).features.map(({ properties }) => properties?.listedPriceLabel);
    expect(render(selected)).toEqual(["£3.99", undefined]);
    expect(render(new Map())).toEqual([undefined, undefined]);
    expect(render()).toEqual(["£1.99", "£1.99"]);
  });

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

  it("restorePub resolves a pub by id via the hint cell without a viewport stream", async () => {
    const loader = createUkBaseLoader();
    const pub = await loader.restorePub("venue-uk-n1", { lat: 51.42, lng: -0.18 });
    expect(pub?.name).toBe("The Anchor");
    // No hint and not resident → null (caller fails closed or asks the server).
    const cold = createUkBaseLoader();
    expect(await cold.restorePub("venue-uk-n1")).toBeNull();
    expect(await cold.restorePub("venue-uk-n0000000000", { lat: 51.42, lng: -0.18 })).toBeNull();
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
});

describe("UK base overview", () => {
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
});
