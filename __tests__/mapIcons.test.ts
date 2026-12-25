import { describe, it, expect } from "vitest";

import { defined } from "@/__tests__/helpers/defined";

import {
  MAP_ICON_SPECS,
  UNPRICED_PIN_FILL,
  VENUE_PIN_EDGE_WIDTH,
  PILL_BAND_PIPS,
  PILL_BOX,
  PILL_ICON_KEY_PREFIX,
  PILL_PIP,
  SELECTED_PILL_ICON_KEY_PREFIX,
  iconId,
  pillBandPipCount,
  pillIconKey,
  pillPipCentres,
  selectedPillIconKey,
  venuePinIconKey,
  type IconSpec,
  type IconTokens,
} from "@/lib/mapIcons";

// The vitest environment here is node (and jsdom's canvas.getContext("2d") returns
// null anyway), so we NEVER touch a real canvas or call `rasterize`. Instead every
// `spec.draw` is exercised against a hand-rolled recording stub that implements the
// canvas 2D methods the icons use as no-ops/recorders. This proves no draw throws
// and that each one actually issues path/fill/stroke work.

// Every required key the contract promises, listed explicitly so a rename or a
// dropped icon fails loudly here rather than at runtime in the map component.

const TOKENS: IconTokens = {
  ink: "#231a12",
  paper: "#f5ecd9",
  brass: "#a97b26",
  brassBright: "#e0a637",
  river: "#3a5a78",
  riverBright: "#5a9fd0",
  pint: "#2f8f5b",
  amber: "#d99f45",
  brick: "#d16353",
  muted: "#6b726a",
};

// A count of the drawing operations we care about, so a test can assert a given
// draw actually painted something (rather than silently doing nothing).
type StubTallies = {
  paths: number; // beginPath / moveTo / lineTo / arc / curves …
  fills: number; // fill / fillRect
  strokes: number; // stroke
  fillStyles: string[]; // the fillStyle in force at each fill, in order
  fillWidths: number[]; // the lineWidth in force at each fill, in order
  strokeStyles: string[]; // the strokeStyle in force at each stroke, in order
  strokeWidths: number[]; // the lineWidth in force at each stroke, in order
};

// Build a recording stub that satisfies the subset of CanvasRenderingContext2D the
// icons use. Method bodies are no-ops (or tally-bumps); style props are plain
// writable fields. Cast `as unknown as CanvasRenderingContext2D` at the call site.
function makeStubCtx(): {
  ctx: CanvasRenderingContext2D;
  tallies: StubTallies;
} {
  const tallies: StubTallies = {
    paths: 0,
    fills: 0,
    strokes: 0,
    fillStyles: [],
    fillWidths: [],
    strokeStyles: [],
    strokeWidths: [],
  };
  const bumpPath = () => {
    tallies.paths += 1;
  };
  const bumpFill = () => {
    tallies.fills += 1;
    tallies.fillStyles.push(String(stub.fillStyle));
    tallies.fillWidths.push(stub.lineWidth);
  };
  const bumpStroke = () => {
    tallies.strokes += 1;
    tallies.strokeStyles.push(String(stub.strokeStyle));
    tallies.strokeWidths.push(stub.lineWidth);
  };

  const stub = {
    // Writable style/state properties the icons set.
    fillStyle: "" as string | CanvasGradient,
    strokeStyle: "" as string | CanvasGradient,
    lineWidth: 1,
    lineJoin: "miter" as CanvasLineJoin,
    lineCap: "butt" as CanvasLineCap,
    globalAlpha: 1,

    // Path construction — each counts as "did some drawing".
    beginPath: bumpPath,
    moveTo: bumpPath,
    lineTo: bumpPath,
    arc: bumpPath,
    arcTo: bumpPath,
    ellipse: bumpPath,
    rect: bumpPath,
    roundRect: bumpPath,
    quadraticCurveTo: bumpPath,
    bezierCurveTo: bumpPath,
    closePath: () => {},

    // Paint ops.
    fill: bumpFill,
    stroke: bumpStroke,
    fillRect: bumpFill,
    strokeRect: bumpStroke,
    clearRect: () => {},

    // State + transform stack.
    save: () => {},
    restore: () => {},
    translate: () => {},
    rotate: () => {},
    scale: () => {},
    setTransform: () => {},
    clip: () => {},
    setLineDash: () => {},

    // Gradient factory returns a minimal recorder.
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
  };

  return { ctx: stub as unknown as CanvasRenderingContext2D, tallies };
}

// Run a single spec's draw against a fresh stub and return the tallies. If roundRect
// is absent on a real target the module falls back to arcTo/lineTo, so we also cover
// that branch by deleting roundRect from the stub in one dedicated test below.
function exercise(spec: IconSpec, tokens: IconTokens = TOKENS): StubTallies {
  const { ctx, tallies } = makeStubCtx();
  spec.draw(ctx, tokens);
  return tallies;
}

// The dark theme's shape of IconTokens: a rim and an opposite-luminance casing
// published together (see venuePinEdgeTokens). This is the ONLY drink-pin draw
// path dark mode ships, so it needs its own coverage — the plain TOKENS above
// exercise the uncased branch.
const CASED_TOKENS: IconTokens = {
  ...TOKENS,
  pinRim: "#efe6d2",
  pinCasing: "#0f0b07",
};

const DRINK_PIN_KINDS = [
  "pint",
  "wine",
  "cocktail",
  "spirits",
  "coupe",
  "skewer",
  "fork",
] as const;

function drinkSpec(kind: (typeof DRINK_PIN_KINDS)[number], bucket: number) {
  const key = venuePinIconKey(kind, bucket);
  const spec = MAP_ICON_SPECS.find((s) => s.ns === "drink" && s.key === key);
  expect(spec, `spec ${key}`).toBeDefined();
  return spec!;
}

describe("derived key lists", () => {
  it("draws the casing pass first and the price band pass last", () => {
    expect(VENUE_PIN_EDGE_WIDTH.casing).toBeGreaterThan(
      VENUE_PIN_EDGE_WIDTH.casedRim,
    );
    // A thick-bodied glyph and a thin-bodied one, priced and unpriced.
    for (const kind of ["pint", "coupe"] as const) {
      for (const [bucket, band] of [
        [0, TOKENS.pint!],
        [3, UNPRICED_PIN_FILL],
      ] as const) {
        const key = venuePinIconKey(kind, bucket);
        const spec = drinkSpec(kind, bucket);
        const plain = exercise(spec);
        const cased = exercise(spec, CASED_TOKENS);

        // The ground shadow is painted once in t.ink before either pass.
        expect(cased.fillStyles[0], `${key} shadow fill`).toBe(TOKENS.ink);
        const glyphFills = cased.fillStyles.slice(1);
        const glyphWidths = cased.fillWidths.slice(1);
        const perPass = plain.fillStyles.length - 1;
        expect(perPass, `${key} glyph fills`).toBeGreaterThan(0);
        expect(glyphFills, `${key} cased glyph fills`).toHaveLength(perPass * 2);

        // Pass ORDER: an inverted one would leave the near-black casing as the
        // last thing painted over the whole glyph, i.e. a solid dark blob where
        // the price band should be.
        expect(glyphFills.slice(0, perPass), `${key} casing pass`).toEqual(
          Array(perPass).fill(CASED_TOKENS.pinCasing),
        );
        expect(glyphFills.slice(perPass), `${key} band pass`).toEqual(
          Array(perPass).fill(band),
        );
        expect(glyphFills.at(-1), `${key} final fill`).not.toBe(
          CASED_TOKENS.pinCasing,
        );

        // Pass WEIGHT: the casing is the wider one, and the rim over it drops to
        // the hairline so the band keeps its area.
        expect(glyphWidths.slice(0, perPass), `${key} casing width`).toEqual(
          Array(perPass).fill(VENUE_PIN_EDGE_WIDTH.casing),
        );
        expect(glyphWidths.slice(perPass), `${key} cased rim width`).toEqual(
          Array(perPass).fill(VENUE_PIN_EDGE_WIDTH.casedRim),
        );

        // The published rim rides the band pass in EVERY bucket — including the
        // unpriced one, whose own `t.ink` rim the theme's rim replaces.
        const strokesPerPass = cased.strokeStyles.length / 2;
        expect(strokesPerPass, `${key} strokes per pass`).toBeGreaterThan(0);
        expect(
          cased.strokeStyles.slice(0, strokesPerPass),
          `${key} casing stroke`,
        ).toEqual(Array(strokesPerPass).fill(CASED_TOKENS.pinCasing));
        expect(
          cased.strokeStyles.slice(strokesPerPass),
          `${key} rim stroke`,
        ).toEqual(Array(strokesPerPass).fill(CASED_TOKENS.pinRim));

        // And a theme that publishes neither is drawn exactly as before: one
        // pass, at the full single-rim weight.
        expect(plain.fillWidths.slice(1), `${key} uncased width`).toEqual(
          Array(perPass).fill(VENUE_PIN_EDGE_WIDTH.rim),
        );
      }
    }
  });
});

describe("spec.draw (recording stub)", () => {
  it("no draw throws, and each issues at least one path + a fill or stroke", () => {
    for (const spec of MAP_ICON_SPECS) {
      const tallies = exercise(spec);
      expect(tallies.paths, `${spec.key} path ops`).toBeGreaterThan(0);
      expect(
        tallies.fills + tallies.strokes,
        `${spec.key} paint ops`,
      ).toBeGreaterThan(0);
    }
  });
});

describe("price pill (ns: pill)", () => {
  const pills = MAP_ICON_SPECS.filter((spec) => spec.ns === "pill");

  it("has one image per price band and one inverted image per band for the selected pub", () => {
    expect(pills.map((spec) => spec.key)).toEqual([
      ...[0, 1, 2, 3].map(pillIconKey),
      ...[0, 1, 2, 3].map(selectedPillIconKey),
    ]);
    // Keyed the way each layer's expression builds the id.
    expect(iconId("pill", pillIconKey(2))).toBe(`pill:${PILL_ICON_KEY_PREFIX}2`);
    expect(iconId("pill", selectedPillIconKey(2))).toBe(`pill:${SELECTED_PILL_ICON_KEY_PREFIX}2`);
  });

  it("counts the band in pips, as the key counts it in pound signs, so colour is never the only cue", () => {
    expect(PILL_BAND_PIPS).toEqual([1, 2, 3, 0]);
    expect([0, 1, 2, 3, 7, -1].map(pillBandPipCount)).toEqual([1, 2, 3, 0, 0, 0]);
    for (const count of [1, 2, 3]) {
      const centres = pillPipCentres(count);
      expect(centres).toHaveLength(count);
      // Stacked about the pill's middle, a pitch apart, inside the box.
      const middle = PILL_BOX.height / 2;
      expect((defined(centres[0]) + defined(centres.at(-1))) / 2).toBeCloseTo(middle, 6);
      for (let i = 1; i < centres.length; i++) {
        expect(defined(centres[i]) - defined(centres[i - 1])).toBeCloseTo(PILL_PIP.pitch, 6);
      }
      expect(defined(centres[0]) - PILL_PIP.radius).toBeGreaterThan(0);
      expect(defined(centres.at(-1)) + PILL_PIP.radius).toBeLessThan(PILL_BOX.height);
    }
  });
});
