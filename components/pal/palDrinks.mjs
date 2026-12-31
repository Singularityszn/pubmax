import { PAL_DRINK_COLOURS } from "../../lib/palLookColours.mjs";
import { bowl, cloth, cylinder, engine, group, part, sphere, torus } from "./palShapes.mjs";

// Every glass stands on y = 0 and holds its own drink. Heights are in the model's own space.

const CREAM = "#fff6e2";
const clear = () => cloth("#eaf7ff", { opacity: 0.26, side: engine.DoubleSide });
const liquid = (colour, options) => cloth(colour, { glow: 0.5, ...options });
const fruit = (colour, position) => group(
  part(cylinder(0.034, 0.034, 0.01, 24), cloth(colour, { glow: 0.45 })),
  part(cylinder(0.026, 0.026, 0.013, 24), cloth("#fbf6cf", { glow: 0.45 })),
).translateX(position[0]).translateY(position[1]).translateZ(position[2]).rotateX(Math.PI / 2).rotateZ(-0.35);

function glassOver(...parts) {
  for (const glass of parts) glass.renderOrder = 2;
  return parts;
}

/** A straight glass. `level` is how full it is. */
function straight(top, bottom, height, colour, level, { froth, ice, slice, straw } = {}) {
  const surface = height * level;
  const wide = bottom + (top - bottom) * level;
  const parts = [part(cylinder(wide * 0.9, bottom * 0.9, surface - 0.008, 32), liquid(colour), [0, surface / 2, 0])];
  if (froth) {
    parts.push(part(cylinder(top * 0.97, wide * 0.92, height * 0.17, 32), liquid(froth, { glow: 0.4 }), [0, surface + height * 0.08, 0]));
    parts.push(part(sphere(0.03), liquid(froth, { glow: 0.4 }), [0.028, height * 0.95, 0.01], [0, 0, 0], [1, 0.6, 1]));
    parts.push(part(sphere(0.036), liquid(froth, { glow: 0.4 }), [-0.022, height * 0.95, 0.012], [0, 0, 0], [1, 0.6, 1]));
  }
  if (ice) {
    for (const [x, z, turn] of [[-0.35, 0.2, 0.4], [0.35, -0.1, 1.1]]) {
      parts.push(part(cylinder(wide * 0.42, wide * 0.42, wide * 0.6, 4), cloth("#f3fbff", { opacity: 0.75, glow: 0.45 }), [x * wide, surface - wide * 0.05, z * wide], [0.25, turn, 0.2]));
    }
  }
  if (straw) parts.push(part(cylinder(0.007, 0.007, height * 1.15, 10), cloth(straw, { glow: 0.5 }), [top * 0.3, height * 0.72, 0], [0, 0, -0.22]));
  if (slice) parts.push(fruit(slice, [-top * 0.9, height, 0.01]));
  return group(...parts, ...glassOver(part(cylinder(top, bottom, height, 32, { open: true }), clear(), [0, height / 2, 0])));
}

/** A glass on a stem. `rim` and `fill` are angles down from the top of the bowl. */
function stemmed(radius, stem, colour, { rim = 0.75, fill = 1.45, tall = 1.15, extras = [] } = {}) {
  const centre = stem + radius * tall;
  const shape = [1, tall, 1];
  const surface = radius * 0.92;
  return group(
    part(bowl(surface, fill), liquid(colour), [0, centre, 0], [0, 0, 0], shape),
    part(cylinder(surface * Math.sin(fill), surface * Math.sin(fill), 0.003, 32), liquid(colour), [0, centre + surface * Math.cos(fill) * tall, 0]),
    ...extras,
    ...glassOver(
      part(bowl(radius, rim), clear(), [0, centre, 0], [0, 0, 0], shape),
      part(cylinder(0.007, 0.008, stem + 0.01, 12), cloth("#eaf7ff", { opacity: 0.55 }), [0, stem / 2, 0]),
      part(cylinder(0.02, 0.052, 0.008, 28), cloth("#eaf7ff", { opacity: 0.45 }), [0, 0.004, 0]),
    ),
  );
}

function cup(radius, height, china, colour) {
  const side = cloth(china, { glow: 0.34, side: engine.DoubleSide });
  return group(
    part(cylinder(0.105, 0.07, 0.012, 36), side, [0, 0.008, 0]),
    part(cylinder(radius, radius * 0.72, height, 32, { open: true }), side, [0, 0.014 + height / 2, 0]),
    part(cylinder(radius * 0.97, radius * 0.75, height * 0.84, 32), liquid(colour), [0, 0.014 + height * 0.46, 0]),
    part(torus(height * 0.3, 0.009), side, [radius * 1.08, 0.014 + height * 0.55, 0]),
  );
}

const DRINKS = {
  pint: (colour) => straight(0.075, 0.055, 0.21, colour, 0.76, { froth: CREAM }),
  stout: (colour) => straight(0.075, 0.055, 0.21, colour, 0.76, { froth: "#ecd6b0" }),
  cider: (colour) => straight(0.075, 0.055, 0.21, colour, 0.86, { ice: true }),
  red: (colour) => stemmed(0.075, 0.09, colour),
  white: (colour) => stemmed(0.066, 0.1, colour, { tall: 1.25 }),
  rose: (colour) => stemmed(0.07, 0.095, colour, { tall: 1.2 }),
  fizz: (colour) => group(
    straight(0.036, 0.022, 0.15, colour, 0.84).translateY(0.09),
    ...[0.12, 0.155, 0.185].map((y, index) => part(sphere(0.005, 10, 8), liquid(CREAM), [index % 2 ? 0.012 : -0.01, y, 0.03])),
    part(cylinder(0.007, 0.008, 0.095, 12), cloth("#eaf7ff", { opacity: 0.55 }), [0, 0.045, 0]),
    part(cylinder(0.02, 0.048, 0.008, 28), cloth("#eaf7ff", { opacity: 0.45 }), [0, 0.004, 0]),
  ),
  cocktail: (colour) => group(
    part(cylinder(0.083, 0.004, 0.072, 36), liquid(colour), [0, 0.146, 0]),
    part(sphere(0.017), cloth("#c8202f", { glow: 0.5 }), [-0.026, 0.19, 0.028]),
    part(cylinder(0.003, 0.003, 0.15, 8), cloth("#f3d58a", { glow: 0.5 }), [0.002, 0.2, 0.028], [0, 0, -1.15]),
    ...glassOver(part(cylinder(0.1, 0.004, 0.09, 36, { open: true }), clear(), [0, 0.153, 0])),
    part(cylinder(0.007, 0.008, 0.11, 12), cloth("#eaf7ff", { opacity: 0.55 }), [0, 0.055, 0]),
    part(cylinder(0.02, 0.055, 0.008, 28), cloth("#eaf7ff", { opacity: 0.45 }), [0, 0.004, 0]),
  ),
  gin: (colour) => stemmed(0.085, 0.07, colour, {
    tall: 1, fill: 1.2, rim: 0.85,
    extras: [
      part(cylinder(0.03, 0.03, 0.04, 4), cloth("#f3fbff", { opacity: 0.75, glow: 0.45 }), [-0.028, 0.175, 0.02], [0.2, 0.5, 0.3]),
      part(cylinder(0.03, 0.03, 0.04, 4), cloth("#f3fbff", { opacity: 0.75, glow: 0.45 }), [0.026, 0.178, 0], [0.1, 1.1, -0.2]),
      fruit("#6db33f", [-0.062, 0.215, 0.02]),
    ],
  }),
  whisky: (colour) => straight(0.072, 0.066, 0.12, colour, 0.5, { ice: true }),
  vodka: (colour) => straight(0.052, 0.047, 0.19, colour, 0.85, { ice: true, slice: "#f2cf3b" }),
  rum: (colour) => straight(0.072, 0.066, 0.12, colour, 0.62, { ice: true, slice: "#6db33f" }),
  shot: (colour) => straight(0.054, 0.04, 0.115, colour, 0.82),
  coffee: (colour) => cup(0.068, 0.092, "#f4efe6", colour),
  tea: (colour) => cup(0.08, 0.072, "#8fc1cf", colour),
  soft: (colour) => straight(0.06, 0.048, 0.19, colour, 0.84, { ice: true, straw: "#fff6e2" }),
  "alcohol-free": (colour) => group(
    part(cylinder(0.043, 0.043, 0.125, 32), liquid(colour), [0, 0.0625, 0]),
    part(cylinder(0.018, 0.043, 0.04, 32), liquid(colour), [0, 0.145, 0]),
    part(cylinder(0.016, 0.018, 0.065, 24), liquid(colour), [0, 0.197, 0]),
    part(cylinder(0.019, 0.019, 0.014, 24), cloth("#3f7fd0", { glow: 0.5 }), [0, 0.236, 0]),
    part(cylinder(0.0445, 0.0445, 0.062, 32, { open: true }), cloth(CREAM, { glow: 0.4 }), [0, 0.066, 0]),
    part(torus(0.015, 0.004), cloth("#3f7fd0", { glow: 0.5 }), [0, 0.066, 0.046]),
  ),
};

/** The chosen drink, stood beside the Pal. */
export function drink(position, look) {
  const pour = DRINKS[look.drink];
  if (!pour) return null;
  const stood = pour(PAL_DRINK_COLOURS[look.drink]);
  stood.position.set(...position);
  stood.scale.setScalar(1.12);
  return stood;
}
