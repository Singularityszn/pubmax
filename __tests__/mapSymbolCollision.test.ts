import { buildUkBaseSelectedPill } from "@/components/map/canvas/ukBaseSelectedPin";
import { createExpression, featureFilter } from "@maplibre/maplibre-gl-style-spec";
import type * as maplibregl from "maplibre-gl";
import { describe, expect, it } from "vitest";

import {
  buildLandmarks,
  buildLondonRestaurants,
  buildPois,
  buildPubs,
  buildUkBase,
  PIN_MIN_ZOOM,
  type SceneCtx,
} from "@/components/map/canvas/buildScene";
import { CLUSTER_MAX_ZOOM, CLUSTER_PRICE_NONE, CLUSTER_RADIUS_PX } from "@/lib/mapClusterSource";
import {
  CLUSTER_PRICE_KEY_PROPERTY,
  pricePillFilter,
  PRICE_PILL_MIN_ZOOM,
  PIN_PRICE_LABEL_MIN_ZOOM,
} from "@/components/map/canvas/filters";
import { UK_PLACE_MAP_ZOOM } from "@/lib/ukPlaceMapArrival";
import {
  type Tokens,
} from "@/components/map/canvas/tokens";

// The mobile map's density contract (owner report: "as you load the map all the
// places are so grouped together … you can see they are so close and it's so
// janky"). Every rule below is one that, when broken, puts two symbols on top of
// each other on a 390px-wide phone, so they are asserted on the built scene
// rather than left to a screenshot review.

type BuiltLayer = maplibregl.AddLayerObject & {
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
  filter?: unknown;
};

// Distinct stand-ins, so a test can tell a band ink from the neutral ring.
const BAND_INK = ["#118811", "#888811", "#881111"] as const;
const NEUTRAL_LINE = "#dddddd";

function buildScenePieces(selectedId = "", tokenOverrides: Partial<Record<keyof Tokens, string>> = {}) {
  const layers = new Map<string, BuiltLayer>();
  const sources = new Map<string, Record<string, unknown>>();
  const map = {
    getSource: (id: string) => sources.get(id),
    addSource: (id: string, spec: Record<string, unknown>) => sources.set(id, spec),
    getLayer: (id: string) => layers.get(id),
    setPaintProperty: () => {},
    setLayoutProperty: () => {},
  } as unknown as maplibregl.Map;

  const ctx = {
    map,
    tokens: new Proxy(
      {},
      {
        get: (_target, key) =>
          key === "priceStampTiltDeg"
            ? -1.5
            : key === "bandInk"
              ? BAND_INK
              : typeof key === "string" && key in tokenOverrides
                ? tokenOverrides[key as keyof Tokens]
                : key === "line"
                  ? NEUTRAL_LINE
                  : "#000000",
      },
    ) as unknown as Tokens,
    dark: false,
    textFont: ["Noto Sans Regular"],
    addLayerOnce: ((layer: BuiltLayer) => layers.set(layer.id, layer)) as SceneCtx["addLayerOnce"],
    poiHidden: {} as SceneCtx["poiHidden"],
    transitLinesPath: null,
    showLandmarks: true,
    landmarksGeoJSON: { type: "FeatureCollection", features: [] },
    poisData: { type: "FeatureCollection", features: [] },
    routeLine: { type: "FeatureCollection", features: [] },
    routeStops: { type: "FeatureCollection", features: [] },
    bandCorridor: { type: "FeatureCollection", features: [] },
    bandColor: "#000000",
    bandMemberIds: [],
    pubsData: { type: "FeatureCollection", features: [] },
    userLocationData: { type: "FeatureCollection", features: [] },
    ukBaseData: { type: "FeatureCollection", features: [] },
    tonightData: { type: "FeatureCollection", features: [] },
    tonightVisible: false,
    coffeePilotData: { type: "FeatureCollection", features: [] },
    londonRestaurantData: { type: "FeatureCollection", features: [] },
    selectedId,
    selectionMuteStore: new Map<string, unknown>(),
  } satisfies SceneCtx;

  buildLandmarks(ctx);
  buildPois(ctx);
  buildLondonRestaurants(ctx);
  buildUkBase(ctx);
  buildPubs(ctx);
  buildUkBaseSelectedPill(ctx, ["literal", 12] as never, [0, 0, 0, 0]);
  return { layers, sources };
}

function evaluateLabel(expression: unknown, properties: Record<string, unknown>, zoom: number, type = "string") {
  const compiled = createExpression(expression as never, {
    type,
    "property-type": "data-constant",
    expression: { interpolated: false, parameters: ["zoom", "feature"] },
  } as never);
  if (compiled.result !== "success") throw new Error("Label expression did not compile");
  return compiled.value.evaluate({ zoom } as never, { type: 1, properties } as never);
}

describe("pub clustering density (scales to a UK-wide source)", () => {
  const { sources } = buildScenePieces();
  const pubs = sources.get("pubs")!;

  it("clusters the pubs source up to CLUSTER_MAX_ZOOM at the mobile radius", () => {
    expect(pubs.cluster).toBe(true);
    expect(pubs.clusterMaxZoom).toBe(CLUSTER_MAX_ZOOM);
    expect(pubs.clusterRadius).toBe(CLUSTER_RADIUS_PX);
  });
});

describe("UK base layer (unpriced, visually subordinate, never clustered)", () => {
  const { layers } = buildScenePieces();
  const layout = (id: string) => (layers.get(id)?.layout ?? {}) as Record<string, unknown>;

  it("paints a pint sprite only for a listed pint or a Spoons band, never for an estimate", () => {
    const paint = (layers.get("uk-base-point")?.paint ?? {}) as Record<string, unknown>;
    expect(JSON.stringify(paint)).not.toContain("bucket");
    // lib/ukBasePubs.ts stamps `listedPriceBucket` only for a current sourced
    // pint, and `spoonsBucket` only while the Spoons value lens is on. A
    // modelled estimate and a curated pin's `bucket` never pick the sprite.
    const icon = layout("uk-base-point")["icon-image"];
    expect(evaluateLabel(icon, {}, 15)).toBe("base:pub");
    expect(evaluateLabel(icon, { estimatePrice: 4.5, estimateLabel: "£4.50" }, 15)).toBe("base:pub");
    expect(evaluateLabel(icon, { bucket: 0 }, 15)).toBe("base:pub");
    expect(evaluateLabel(icon, { listedPriceBucket: 2 }, 15)).toBe("drink:pint-2");
    expect(evaluateLabel(icon, { spoonsBucket: 1 }, 15)).toBe("drink:pint-1");
  });
});

// A pub OSM maps with no name (lib/ukBasePubs.ts `unnamed`): a bare "Pub" pin
// that waits for street zoom, so a city view carries only pins that say what
// they are. The selected one is the exception: its pin answers its sheet.
describe("unnamed base pubs (street zoom only)", () => {
  buildScenePieces();

  it("draws a deep-linked unnamed pub's pin at the zoom the selection camera lands on", () => {
    // `/map?sel=venue-uk-w2&at=...` builds the scene with that id selected,
    // and the selection camera settles at zoom 14, under street zoom.
    const deepLinked = buildScenePieces("venue-uk-w2").layers;
    const selected = baseFeature("venue-uk-w2", { unnamed: true, provisional: true });
    const neighbour = baseFeature("venue-uk-w3", { unnamed: true, provisional: true });
    for (const zoom of [PIN_MIN_ZOOM, 14]) {
      expect(drawsAt(deepLinked, "uk-base-unnamed-point", selected, zoom)).toBe(true);
      expect(drawsAt(deepLinked, "uk-base-unnamed-provisional-badge", selected, zoom)).toBe(true);
      expect(drawsAt(deepLinked, "uk-base-selected", selected, zoom)).toBe(true);
      expect(drawsAt(deepLinked, "uk-base-unnamed-point", neighbour, zoom)).toBe(false);
      expect(drawsAt(deepLinked, "uk-base-unnamed-provisional-badge", neighbour, zoom)).toBe(false);
    }
    // With no price it keeps the ring. A price turns it into the selected pill.
    const priced = baseFeature("venue-uk-w2", { listedPriceLabel: "£7.00", listedPriceBucket: 2 });
    expect(drawsAt(deepLinked, "uk-base-pill-selected", selected, 14)).toBe(false);
    expect(drawsAt(deepLinked, "uk-base-pill-selected", priced, 14)).toBe(true);
    expect(drawsAt(deepLinked, "uk-base-selected", priced, 14)).toBe(false);
    // The pin is on one layer only, so it never draws twice.
    expect(drawsAt(deepLinked, "uk-base-point", selected, 14)).toBe(false);
  });
});

function baseFeature(id: string, extra: Record<string, unknown> = {}) {
  return { properties: { id, name: extra.unnamed ? "Pub" : "The Anchor", ...extra } };
}

// Whether a built layer paints a feature at a zoom: the layer's own zoom range,
// then its filter run through MapLibre's own filter compiler.
function drawsAt(
  layers: Map<string, BuiltLayer>,
  id: string,
  feature: { properties: Record<string, unknown> },
  zoom: number,
): boolean {
  const layer = layers.get(id) as BuiltLayer & { minzoom?: number; maxzoom?: number };
  if (!layer) throw new Error(`no layer ${id}`);
  if (layer.minzoom !== undefined && zoom < layer.minzoom) return false;
  if (layer.maxzoom !== undefined && zoom >= layer.maxzoom) return false;
  if (layer.filter === undefined) return true;
  return featureFilter(layer.filter as maplibregl.FilterSpecification, `${id}.filter`).filter(
    { zoom },
    { type: 1, properties: feature.properties },
  );
}

// The London restaurants (lib/londonRestaurants.ts): the curated restaurant's
// fork in the unpriced fill, at the base layer's size, under every pub.
describe("London restaurant layer (unpriced forks under every pub)", () => {
  const { layers } = buildScenePieces();
  const layout = (id: string) => (layers.get(id)?.layout ?? {}) as Record<string, unknown>;

  it("prints no text and reads no price", () => {
    expect(layout("london-restaurant-point")["text-field"]).toBeUndefined();
    expect(JSON.stringify(layers.get("london-restaurant-point"))).not.toContain("price");
    expect(JSON.stringify(layers.get("london-restaurant-point"))).not.toContain("bucket");
  });
});

describe("symbol collision policy", () => {
  const { layers } = buildScenePieces();

  it("leaves no app symbol layer invisible to the collision index", () => {
    for (const [id, layer] of layers) {
      if (layer.type !== "symbol") continue;
      const props = (layer.layout ?? {}) as Record<string, unknown>;
      expect(
        { id, icon: props["icon-ignore-placement"] ?? false },
        `${id} must not ignore placement`,
      ).toEqual({ id, icon: false });
      expect(
        { id, text: props["text-ignore-placement"] ?? false },
        `${id} must not ignore placement`,
      ).toEqual({ id, text: false });
    }
  });
});

// The confirmed badge is the provisional dot HOLLOWED OUT: same berth, same
// river tone, same envelope. Captain's law (5 Sept 2026): colour on a pin
// encodes the price band alone, so a trust state is a shape and never a
// traffic-light colour.
describe("confirmed badge (a shape, never a colour)", () => {
  const { layers } = buildScenePieces();
  const badge = layers.get("pubs-confirmed-badge")!;

  it("rides only an unclustered pin whose standing is confirmed", () => {
    expect(badge.filter).toEqual([
      "all",
      ["!", ["has", "point_count"]],
      ["==", ["get", "standing"], "confirmed"],
    ]);
    expect((badge as { minzoom?: number }).minzoom).toBe(PIN_MIN_ZOOM);
  });
});

// The price tag is the first thing this map draws OUTSIDE a pin's icon padding,
// so it is the first thing that can break the density contract by growing what
// a pin occupies. The badge above bought its exemption by hiding inside that
// padding; the tag cannot, so it takes the ordinary deal instead - and these
// assert it actually took it.
describe("priced-pin price tag (collides, and yields before the pin does)", () => {
  const { layers } = buildScenePieces();
  const layout = (id: string) => (layers.get(id)?.layout ?? {}) as Record<string, unknown>;

  it("prints nothing for a pub with no sayable price", () => {
    // `priceLabel` is absent on unpriced/demo-only/provisional-only pubs
    // (see canvas-geojson.test.ts), and the coalesce turns that into "".
    const field = layout("pubs-point")["text-field"] as unknown[];
    expect(field[4]).toEqual(["coalesce", ["get", "priceLabel"], ""]);
  });

  it("reads exactly one property, so no view can widen what a figure means", () => {
    // `priceLabel` is the pint claim, gated to pub kinds and to a sourced
    // price. A second coalesce arm is how a soft drink or a dish price gets to
    // print bare over an unchanged pint glyph, which is the same masquerade
    // the anchor-price rule already forbids.
    for (const id of ["pubs-point", "pubs-point-selected"]) {
      const field = JSON.stringify(layout(id)["text-field"]);
      expect(field).toContain("priceLabel");
      expect(field).not.toContain("lensPrice");
      expect(field.match(/"get"/g)?.length ?? 0).toBeLessThanOrEqual(2);
    }
  });

  it("does not extend the selected pin's overlap exemption to its figure", () => {
    // The icon may stamp over a neighbour (it is the one thing the user is
    // looking at); a NUMBER doing so would be printing a price on the wrong pub.
    const selected = (buildScenePieces("venue-abc").layers.get("pubs-point-selected")
      ?.layout ?? {}) as Record<string, unknown>;
    expect(selected["icon-allow-overlap"]).toBe(true);
    expect(selected["text-allow-overlap"]).toBe(false);
    expect(selected["text-ignore-placement"]).toBe(false);
    expect(selected["text-optional"]).toBe(true);
  });

  it("shows listed UK pints on arrival in a town and reserves estimates for street zoom", () => {
    const field = layout("uk-base-point")["text-field"];
    const estimate = { estimateLabel: "£6.50" };
    const listed = { listedPriceLabel: "£3.60" };
    expect(evaluateLabel(field, listed, UK_PLACE_MAP_ZOOM)).toBe("£3.60");
    expect(evaluateLabel(field, estimate, UK_PLACE_MAP_ZOOM)).toBe("");
    expect(evaluateLabel(field, { spoonsLabel: "4 pints" }, UK_PLACE_MAP_ZOOM)).toBe("");
    expect(evaluateLabel(field, { ...estimate, ...listed }, PIN_PRICE_LABEL_MIN_ZOOM)).toBe("£3.60");
    expect(evaluateLabel(field, {}, PIN_PRICE_LABEL_MIN_ZOOM)).toBe("");
    expect(evaluateLabel(field, estimate, PIN_PRICE_LABEL_MIN_ZOOM - 1)).toBe("");
    expect(evaluateLabel(field, estimate, PIN_PRICE_LABEL_MIN_ZOOM)).toBe("£6.50");
    expect(evaluateLabel(field, { ...estimate, spoonsLabel: "4 pints" }, PIN_PRICE_LABEL_MIN_ZOOM)).toBe("4 pints");
  });
});

// A cluster is a NEUTRAL paper disc with the cheapest price inside it, that
// price in its own band's ink, and the bare count under it (owner decision
// 16 Oct 2026, "from" dropped 18 Dec 2026). The ring used to wear the commonest band, so "£2.49" could
// stand in the red "dear" ring of the pubs round it.
describe("cluster disc (neutral, the cheapest price, the count)", () => {
  const { sources } = buildScenePieces();

  it("reduces the cheapest price on the source itself, with no client-side pass", () => {
    const props = (sources.get("pubs")?.clusterProperties ?? {}) as Record<string, unknown[]>;
    expect(props.minPrice).toEqual([
      "min",
      ["coalesce", ["get", "clusterPrice"], CLUSTER_PRICE_NONE],
    ]);
    // The same figure carrying its own pub's band, so the ink is that pub's.
    expect(props.minPriceKey).toEqual(CLUSTER_PRICE_KEY_PROPERTY);
    // The band counts are still reduced (the map key and the rendered state read them).
    for (const key of ["b0", "b1", "b2", "b3", "s0", "s1", "s2", "s3"]) {
      expect(props[key]?.[0]).toBe("+");
    }
  });
});

describe("price pill (the priced pin's mark from the pin floor)", () => {
  const { layers } = buildScenePieces();
  const layout = (id: string) => (layers.get(id)?.layout ?? {}) as Record<string, unknown>;

  it("draws only for a pub that says a price", () => {
    const pill = layers.get("pubs-price-pill") as BuiltLayer & { minzoom?: number };
    expect(pill.minzoom).toBe(PRICE_PILL_MIN_ZOOM);
    expect(pill.filter).toEqual(pricePillFilter(""));
    const matches = (selectedId: string, properties: Record<string, unknown>) =>
      featureFilter(pricePillFilter(selectedId), "pubs-price-pill.filter").filter(
        { zoom: 15 },
        { type: 1, properties } as never,
      );
    expect(matches("", { id: "a", priceLabel: "£5.40" })).toBe(true);
    // No sayable price, no pill: the glass keeps the pub.
    expect(matches("", { id: "a" })).toBe(false);
    expect(matches("", { id: "a", point_count: 9, priceLabel: "£5.40" })).toBe(false);
    // The selected pub is drawn once, inverted, on its own layer.
    expect(matches("a", { id: "a", priceLabel: "£5.40" })).toBe(false);
    expect(matches("a", { id: "b", priceLabel: "£5.40" })).toBe(true);
  });

  it("fits the pill to the figure, from the one property the tag reads", () => {
    const pill = layout("pubs-price-pill");
    expect(pill["icon-text-fit"]).toBe("both");
    expect(pill["text-field"]).toEqual(["get", "priceLabel"]);
    expect(pill["icon-image"]).toEqual([
      "concat",
      "pill:bucket-",
      ["to-string", ["coalesce", ["get", "spoonsBucket"], ["get", "bucket"]]],
    ]);
    expect(JSON.stringify(pill["text-field"])).not.toContain("lensPrice");
  });
});

describe("selected price pill (the selected pub stays a pill, inverted)", () => {
  const SELECTED = "venue-abc";
  const { layers } = buildScenePieces(SELECTED);
  const plain = { id: SELECTED, priceLabel: "£5.40" };
  const drawnBy = (layer: string, properties: Record<string, unknown>) =>
    featureFilter(layers.get(layer)!.filter as never, `${layer}.filter`).filter(
      { zoom: 15 },
      { type: 1, properties } as never,
    );

  it("splits the selected pub between the inverted pill and the glass, so it is drawn exactly once", () => {
    const cases: Array<[Record<string, unknown>, "pill" | "glass"]> = [
      [plain, "pill"],
      [{ id: SELECTED }, "glass"],
      [{ ...plain, drops: true }, "glass"],
      [{ ...plain, provisional: true }, "glass"],
      [{ ...plain, standing: "confirmed" }, "glass"],
      [{ ...plain, whatsOn: "quiz" }, "glass"],
    ];
    for (const [properties, expected] of cases) {
      const pill = drawnBy("pubs-price-pill-selected", properties);
      const glass = drawnBy("pubs-point-selected", properties);
      expect([pill, glass], JSON.stringify(properties)).toEqual([expected === "pill", expected === "glass"]);
      // The ink rings ring a glass only; a ring round a pill would peek out of it.
      expect(drawnBy("pubs-selected", properties), JSON.stringify(properties)).toBe(glass);
      expect(drawnBy("pubs-selected-glow", properties), JSON.stringify(properties)).toBe(glass);
    }
    // Nobody else is drawn by either selected layer.
    expect(drawnBy("pubs-price-pill-selected", { id: "other", priceLabel: "£5.40" })).toBe(false);
    expect(drawnBy("pubs-point-selected", { id: "other" })).toBe(false);
    // And while nothing is selected, neither draws a thing.
    const idle = buildScenePieces("").layers;
    for (const layer of ["pubs-price-pill-selected", "pubs-point-selected"]) {
      expect(
        featureFilter(idle.get(layer)!.filter as never, layer).filter(
          { zoom: 15 },
          { type: 1, properties: { id: "a", priceLabel: "£5.40" } } as never,
        ),
      ).toBe(false);
    }
  });
});
