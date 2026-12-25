import { Color, createExpression } from "@maplibre/maplibre-gl-style-spec";
import { describe, expect, it } from "vitest";

import { CLUSTER_PRICE_KEY_PROPERTY, clusterLabelExpr } from "@/components/map/canvas/filters";
import { CLUSTER_PRICE_KEY_NONE, CLUSTER_PRICE_NONE } from "@/lib/mapClusterSource";
import {
  buildDonutMarkerSvg,
  placeClusterCaptions,
  readMinPriceBand,
} from "@/lib/donutClusterGeometry";

// Owner decision 16 Oct 2026: a cluster must stop contradicting its figure.
// It printed its cheapest price but wore the ring of its commonest band, so
// "£2.49" stood in the red "dear" ring. Now the disc is neutral and the one
// colour on it is the figure's OWN band ink (Price Band law: colour carries the
// band only). These tests run the real MapLibre expression evaluator over a
// simulated supercluster `min` reduce, so the GL disc is held to the claim.

const INK = "#101010";
const BAND_INK = ["#118811", "#888811", "#881111"] as const;

type Pub = { clusterPrice?: number; bucket: number };

const SPEC = {
  "property-type": "data-driven",
  expression: { interpolated: false, parameters: ["zoom", "feature"] },
} as const;

function compile(expression: unknown, type: string) {
  const compiled = createExpression(expression as never, { ...SPEC, type } as never);
  if (compiled.result !== "success") {
    throw new Error(`did not compile: ${JSON.stringify(compiled.value)}`);
  }
  return compiled.value;
}

/** supercluster's own reduce: `map` per pub, then the operator across them. */
function reduceCluster(pubs: Pub[]): Record<string, unknown> {
  const [, mapExpr] = CLUSTER_PRICE_KEY_PROPERTY as unknown as [string, unknown];
  const perPub = compile(mapExpr, "number");
  const keys = pubs.map((properties) =>
    Number(perPub.evaluate({ zoom: 12 } as never, { type: 1, properties } as never)),
  );
  const prices = pubs.map((pub) => pub.clusterPrice ?? CLUSTER_PRICE_NONE);
  return {
    minPrice: Math.min(...prices),
    minPriceKey: Math.min(...keys),
    point_count: pubs.length,
    point_count_abbreviated: String(pubs.length),
  };
}

type Section = { text: string; textColor: Color | null; scale: number | null };

function labelFor(pubs: Pub[]): Section[] {
  const label = compile(clusterLabelExpr(INK, BAND_INK), "formatted");
  const formatted = label.evaluate(
    { zoom: 12 } as never,
    { type: 1, properties: reduceCluster(pubs) } as never,
  ) as { sections: Section[] };
  return formatted.sections;
}

const colour = (hex: string) => Color.parse(hex)!.toString();
const figureSection = (sections: Section[]) => sections.at(-1)!;

describe("a cluster's figure wears its own band", () => {
  it("prints £2.49 in the cheap ink even when every other pub round it is dear", () => {
    const sections = labelFor([
      { clusterPrice: 2.49, bucket: 0 },
      { clusterPrice: 7.2, bucket: 2 },
      { clusterPrice: 7.5, bucket: 2 },
      { clusterPrice: 7.9, bucket: 2 },
      { bucket: 3 },
    ]);
    expect(sections.map((section) => section.text).join("")).toBe("£2.49");
    expect(figureSection(sections).textColor?.toString()).toBe(colour(BAND_INK[0]));
  });

  it("keeps a figure whose pub has no band in plain ink", () => {
    const sections = labelFor([{ clusterPrice: 4.5, bucket: 3 }, { bucket: 3 }]);
    expect(figureSection(sections).text).toBe("£4.50");
    expect(figureSection(sections).textColor?.toString()).toBe(colour(INK));
  });

  it("reads the same band off the key on the desktop disc", () => {
    expect(readMinPriceBand(reduceCluster([{ clusterPrice: 2.49, bucket: 0 }, { clusterPrice: 8, bucket: 2 }]))).toBe(0);
    expect(readMinPriceBand(reduceCluster([{ clusterPrice: 7.1, bucket: 2 }]))).toBe(2);
    expect(readMinPriceBand({ minPriceKey: CLUSTER_PRICE_KEY_NONE })).toBeNull();
    expect(readMinPriceBand({})).toBeNull();
  });
});

describe("the desktop disc says the same thing", () => {
  const svg = (figure: string | null, figureColor = BAND_INK[0]) =>
    buildDonutMarkerSvg({
      counts: [1, 0, 3, 0],
      discColor: "#ffffff",
      casingColor: INK,
      trackColor: "#dddddd",
      textColor: INK,
      figureColor,
      outerRadius: 22,
      figure,
    });

  it("is a neutral disc: no band colour anywhere but the figure", () => {
    const markup = svg("£2.49");
    expect(markup).not.toContain("data-bucket");
    expect(markup.match(new RegExp(BAND_INK[0], "g"))).toHaveLength(1);
    expect(markup).toMatch(new RegExp(`fill="${BAND_INK[0]}"[^>]*data-role="figure">£2.49<`));
    expect(markup).toContain('data-role="ring"');
    expect(markup).toContain('stroke="#dddddd"');
  });
});

describe("a desktop disc's count gives way, as the GL caption does", () => {
  const R = 22;

  it("drops the later of two captions that would collide", () => {
    const shown = placeClusterCaptions(
      [
        { id: 1, x: 100, y: 100, total: 1200, priced: true },
        { id: 2, x: 126, y: 100, total: 3400, priced: true },
      ],
      R,
    );
    expect([...shown]).toEqual([1]);
  });
});
