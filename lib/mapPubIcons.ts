// Pub pin and price-pill icons for MapLibre GL. Split from lib/mapIcons.ts so
// the standalone phone opening bundle draws pub pins and pills without carrying
// landmark or TfL canvas artwork.

export type IconTokens = {
  ink: string;
  paper: string;
  brass: string;
  brassBright: string;
  river: string;
  riverBright: string;
  pint?: string;
  amber?: string;
  brick?: string;
  muted?: string;
  pinRim?: string;
  coffee?: string;
  pinCasing?: string;
  pillSurface?: string;
  pillRim?: string;
};

export type IconNamespace = "lm" | "tfl" | "drink" | "base" | "pill" | "route";

export type IconStretch = {
  x: readonly (readonly [number, number])[];
  y: readonly (readonly [number, number])[];
  content: readonly [number, number, number, number];
};

export type IconSpec = {
  key: string;
  ns: IconNamespace;
  size: number;
  height?: number;
  stretch?: IconStretch;
  draw: (ctx: CanvasRenderingContext2D, t: IconTokens) => void;
};

export const ICON_BOX = 30;
export const ICON_STROKE = ICON_BOX * 0.06;

export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, rr);
    return;
  }
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

export function fillStroke(ctx: CanvasRenderingContext2D): void {
  ctx.fill();
  ctx.stroke();
}

export type DrinkPinKind = "pint" | "wine" | "cocktail" | "spirits";
export type VenuePinKind = DrinkPinKind | "coupe" | "skewer" | "fork";

export const UNPRICED_PIN_FILL = "#9a7a72";

function priceFill(t: IconTokens, bucket: number): string {
  if (bucket === 0) return t.pint ?? t.brass;
  if (bucket === 1) return t.amber ?? t.brassBright;
  if (bucket === 2) return t.brick ?? "#d16353";
  return UNPRICED_PIN_FILL;
}

function drawDrinkShadow(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  const cx = ICON_BOX / 2;
  const cy = ICON_BOX * 0.88;
  ctx.save();
  ctx.globalAlpha = 0.22;
  ctx.fillStyle = t.ink;
  ctx.beginPath();
  ctx.ellipse(cx, cy, ICON_BOX * 0.2, ICON_BOX * 0.07, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const GLASS_RIM_STROKE = 1.15;
const GLASS_CASED_RIM_STROKE = 0.7;
const GLASS_CASING_STROKE = 2;

export const VENUE_PIN_EDGE_WIDTH = {
  rim: ICON_STROKE * GLASS_RIM_STROKE,
  casedRim: ICON_STROKE * GLASS_CASED_RIM_STROKE,
  casing: ICON_STROKE * GLASS_CASING_STROKE,
} as const;

function setDrinkGlassStyle(
  ctx: CanvasRenderingContext2D,
  fill: string,
  stroke: string,
  strokeScale = GLASS_RIM_STROKE,
): void {
  ctx.fillStyle = fill;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = ICON_STROKE * strokeScale;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
}

function drawPintSilhouette(
  ctx: CanvasRenderingContext2D,
  fill: string,
  stroke: string,
  strokeScale?: number,
): void {
  const cx = ICON_BOX / 2;
  setDrinkGlassStyle(ctx, fill, stroke, strokeScale);
  ctx.beginPath();
  ctx.moveTo(cx - ICON_BOX * 0.17, ICON_BOX * 0.18);
  ctx.lineTo(cx + ICON_BOX * 0.17, ICON_BOX * 0.18);
  ctx.lineTo(cx + ICON_BOX * 0.14, ICON_BOX * 0.82);
  ctx.lineTo(cx - ICON_BOX * 0.14, ICON_BOX * 0.82);
  ctx.closePath();
  fillStroke(ctx);
  ctx.beginPath();
  ctx.moveTo(cx + ICON_BOX * 0.14, ICON_BOX * 0.34);
  ctx.lineTo(cx + ICON_BOX * 0.26, ICON_BOX * 0.34);
  ctx.lineTo(cx + ICON_BOX * 0.26, ICON_BOX * 0.58);
  ctx.lineTo(cx + ICON_BOX * 0.14, ICON_BOX * 0.58);
  ctx.closePath();
  fillStroke(ctx);
}

function drawWineSilhouette(
  ctx: CanvasRenderingContext2D,
  fill: string,
  stroke: string,
  strokeScale?: number,
): void {
  const cx = ICON_BOX / 2;
  setDrinkGlassStyle(ctx, fill, stroke, strokeScale);
  ctx.beginPath();
  ctx.moveTo(cx - ICON_BOX * 0.18, ICON_BOX * 0.2);
  ctx.quadraticCurveTo(cx, ICON_BOX * 0.52, cx, ICON_BOX * 0.62);
  ctx.quadraticCurveTo(cx, ICON_BOX * 0.52, cx + ICON_BOX * 0.18, ICON_BOX * 0.2);
  ctx.closePath();
  fillStroke(ctx);
  ctx.beginPath();
  ctx.moveTo(cx, ICON_BOX * 0.62);
  ctx.lineTo(cx, ICON_BOX * 0.8);
  ctx.moveTo(cx - ICON_BOX * 0.12, ICON_BOX * 0.8);
  ctx.lineTo(cx + ICON_BOX * 0.12, ICON_BOX * 0.8);
  ctx.stroke();
}

function drawCocktailSilhouette(
  ctx: CanvasRenderingContext2D,
  fill: string,
  stroke: string,
  strokeScale?: number,
): void {
  const cx = ICON_BOX / 2;
  setDrinkGlassStyle(ctx, fill, stroke, strokeScale);
  ctx.beginPath();
  ctx.moveTo(cx - ICON_BOX * 0.2, ICON_BOX * 0.2);
  ctx.lineTo(cx + ICON_BOX * 0.2, ICON_BOX * 0.2);
  ctx.lineTo(cx, ICON_BOX * 0.55);
  ctx.closePath();
  fillStroke(ctx);
  ctx.beginPath();
  ctx.moveTo(cx, ICON_BOX * 0.55);
  ctx.lineTo(cx, ICON_BOX * 0.8);
  ctx.moveTo(cx - ICON_BOX * 0.12, ICON_BOX * 0.8);
  ctx.lineTo(cx + ICON_BOX * 0.12, ICON_BOX * 0.8);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx + ICON_BOX * 0.14, ICON_BOX * 0.15, ICON_BOX * 0.05, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawCoupeSilhouette(
  ctx: CanvasRenderingContext2D,
  fill: string,
  stroke: string,
  strokeScale?: number,
): void {
  const cx = ICON_BOX / 2;
  setDrinkGlassStyle(ctx, fill, stroke, strokeScale);
  ctx.beginPath();
  ctx.moveTo(cx - ICON_BOX * 0.22, ICON_BOX * 0.28);
  ctx.quadraticCurveTo(cx, ICON_BOX * 0.46, cx + ICON_BOX * 0.22, ICON_BOX * 0.28);
  ctx.quadraticCurveTo(cx, ICON_BOX * 0.72, cx - ICON_BOX * 0.22, ICON_BOX * 0.28);
  ctx.closePath();
  fillStroke(ctx);
  ctx.beginPath();
  ctx.moveTo(cx, ICON_BOX * 0.5);
  ctx.lineTo(cx, ICON_BOX * 0.78);
  ctx.moveTo(cx - ICON_BOX * 0.12, ICON_BOX * 0.78);
  ctx.lineTo(cx + ICON_BOX * 0.12, ICON_BOX * 0.78);
  ctx.stroke();
}

function drawSkewerSilhouette(
  ctx: CanvasRenderingContext2D,
  fill: string,
  stroke: string,
  strokeScale?: number,
): void {
  const cx = ICON_BOX / 2;
  setDrinkGlassStyle(ctx, fill, stroke, strokeScale);
  ctx.save();
  ctx.translate(cx, ICON_BOX / 2);
  ctx.rotate(-Math.PI / 5);
  ctx.beginPath();
  ctx.moveTo(0, -ICON_BOX * 0.34);
  ctx.lineTo(0, ICON_BOX * 0.36);
  ctx.stroke();
  for (const y of [-0.2, -0.04, 0.12]) {
    ctx.beginPath();
    roundRectPath(
      ctx,
      -ICON_BOX * 0.12,
      ICON_BOX * y,
      ICON_BOX * 0.24,
      ICON_BOX * 0.13,
      ICON_BOX * 0.035,
    );
    fillStroke(ctx);
  }
  ctx.restore();
}

function drawForkSilhouette(
  ctx: CanvasRenderingContext2D,
  fill: string,
  stroke: string,
  strokeScale?: number,
): void {
  const cx = ICON_BOX / 2;
  setDrinkGlassStyle(ctx, fill, stroke, strokeScale);
  for (const dx of [-0.125, 0, 0.125]) {
    ctx.beginPath();
    roundRectPath(
      ctx,
      cx + ICON_BOX * dx - ICON_BOX * 0.045,
      ICON_BOX * 0.16,
      ICON_BOX * 0.09,
      ICON_BOX * 0.22,
      ICON_BOX * 0.03,
    );
    fillStroke(ctx);
  }
  ctx.beginPath();
  roundRectPath(
    ctx,
    cx - ICON_BOX * 0.17,
    ICON_BOX * 0.33,
    ICON_BOX * 0.34,
    ICON_BOX * 0.17,
    ICON_BOX * 0.07,
  );
  fillStroke(ctx);
  ctx.beginPath();
  roundRectPath(
    ctx,
    cx - ICON_BOX * 0.055,
    ICON_BOX * 0.46,
    ICON_BOX * 0.11,
    ICON_BOX * 0.38,
    ICON_BOX * 0.045,
  );
  fillStroke(ctx);
}

function drawSpiritsSilhouette(
  ctx: CanvasRenderingContext2D,
  fill: string,
  stroke: string,
  strokeScale?: number,
): void {
  const cx = ICON_BOX / 2;
  setDrinkGlassStyle(ctx, fill, stroke, strokeScale);
  ctx.beginPath();
  ctx.moveTo(cx - ICON_BOX * 0.085, ICON_BOX * 0.18);
  ctx.lineTo(cx + ICON_BOX * 0.085, ICON_BOX * 0.18);
  ctx.lineTo(cx + ICON_BOX * 0.115, ICON_BOX * 0.3);
  ctx.lineTo(cx + ICON_BOX * 0.145, ICON_BOX * 0.8);
  ctx.lineTo(cx - ICON_BOX * 0.145, ICON_BOX * 0.8);
  ctx.lineTo(cx - ICON_BOX * 0.115, ICON_BOX * 0.3);
  ctx.closePath();
  fillStroke(ctx);
  ctx.beginPath();
  roundRectPath(
    ctx,
    cx - ICON_BOX * 0.05,
    ICON_BOX * 0.1,
    ICON_BOX * 0.1,
    ICON_BOX * 0.1,
    ICON_BOX * 0.02,
  );
  fillStroke(ctx);
}

function makeVenuePinDraw(kind: VenuePinKind, bucket: number) {
  const silhouette = (
    ctx: CanvasRenderingContext2D,
    fill: string,
    stroke: string,
    strokeScale?: number,
  ) => {
    if (kind === "pint") drawPintSilhouette(ctx, fill, stroke, strokeScale);
    else if (kind === "wine") drawWineSilhouette(ctx, fill, stroke, strokeScale);
    else if (kind === "cocktail")
      drawCocktailSilhouette(ctx, fill, stroke, strokeScale);
    else if (kind === "coupe") drawCoupeSilhouette(ctx, fill, stroke, strokeScale);
    else if (kind === "skewer")
      drawSkewerSilhouette(ctx, fill, stroke, strokeScale);
    else if (kind === "fork") drawForkSilhouette(ctx, fill, stroke, strokeScale);
    else drawSpiritsSilhouette(ctx, fill, stroke, strokeScale);
  };
  return (ctx: CanvasRenderingContext2D, t: IconTokens) => {
    const fill = priceFill(t, bucket);
    drawDrinkShadow(ctx, t);
    const rim = t.pinRim ?? (bucket === 3 ? t.ink : t.paper);
    if (t.pinCasing) {
      silhouette(ctx, t.pinCasing, t.pinCasing, GLASS_CASING_STROKE);
      silhouette(ctx, fill, rim, GLASS_CASED_RIM_STROKE);
      return;
    }
    silhouette(ctx, fill, rim);
  };
}

const VENUE_PIN_KINDS: VenuePinKind[] = [
  "pint",
  "wine",
  "cocktail",
  "spirits",
  "coupe",
  "skewer",
  "fork",
];
const DRINK_BUCKETS = [0, 1, 2, 3] as const;

export const PILL_ICON_KEY_PREFIX = "bucket-";

export function pillIconKey(bucket: number): string {
  return `${PILL_ICON_KEY_PREFIX}${bucket}`;
}

export const SELECTED_PILL_ICON_KEY_PREFIX = "selected-";

export function selectedPillIconKey(bucket: number): string {
  return `${SELECTED_PILL_ICON_KEY_PREFIX}${bucket}`;
}

export function venuePinIconKey(kind: VenuePinKind, bucket: number): string {
  const b = bucket >= 0 && bucket <= 3 ? bucket : 3;
  return `${kind}-${b}`;
}

export function drinkPinKindFromCategories(
  categories: readonly string[] | undefined,
  cocktailsAmenity: boolean,
): DrinkPinKind {
  const cats = new Set((categories ?? []).map((c) => c.toLowerCase()));
  if (cats.has("cocktail")) return "cocktail";
  if (cats.has("wine") || cats.has("champagne") || cats.has("prosecco"))
    return "wine";
  if (
    cats.has("whisky") ||
    cats.has("gin") ||
    cats.has("vodka") ||
    cats.has("rum") ||
    cats.has("shot")
  ) {
    return "spirits";
  }
  if (
    cats.has("beer") ||
    cats.has("ale") ||
    cats.has("lager") ||
    cats.has("stout") ||
    cats.has("cider")
  ) {
    return "pint";
  }
  if (cocktailsAmenity) return "cocktail";
  return "pint";
}

export const PILL_BOX = { width: 44, height: 26 } as const;
const PILL_RADIUS = 10;
const PILL_BAND_RING_PX = 1.5;
export const PILL_BAND_PIPS: readonly [number, number, number, number] = [1, 2, 3, 0];
export const PILL_PIP = { x: 7.5, radius: 1.35, pitch: 4.2 } as const;
const PILL_STRETCH: IconStretch = {
  x: [[14, 34]],
  y: [[10, 16]],
  content: [12, 5, 35, 21],
};

export function pillBandPipCount(bucket: number): number {
  return bucket === 0 || bucket === 1 || bucket === 2 ? PILL_BAND_PIPS[bucket] : PILL_BAND_PIPS[3];
}

export function pillPipCentres(count: number): number[] {
  const middle = PILL_BOX.height / 2;
  const first = middle - ((count - 1) * PILL_PIP.pitch) / 2;
  return Array.from({ length: count }, (_, i) => first + i * PILL_PIP.pitch);
}

function drawPillPips(ctx: CanvasRenderingContext2D, t: IconTokens, bucket: number): void {
  const count = pillBandPipCount(bucket);
  if (count === 0) {
    ctx.beginPath();
    ctx.arc(PILL_PIP.x, PILL_BOX.height / 2, PILL_PIP.radius, 0, Math.PI * 2);
    ctx.strokeStyle = UNPRICED_PIN_FILL;
    ctx.lineWidth = 1;
    ctx.stroke();
    return;
  }
  ctx.fillStyle = priceFill(t, bucket);
  for (const y of pillPipCentres(count)) {
    ctx.beginPath();
    ctx.arc(PILL_PIP.x, y, PILL_PIP.radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

function pillOutlinePath(ctx: CanvasRenderingContext2D): void {
  const { width, height } = PILL_BOX;
  roundRectPath(ctx, 0.5, 0.5, width - 1, height - 1, PILL_RADIUS);
}

function makePillDraw(bucket: number) {
  return (ctx: CanvasRenderingContext2D, t: IconTokens): void => {
    const { width, height } = PILL_BOX;
    const body = t.pillSurface ?? t.paper;
    const rim = t.pillRim ?? t.ink;
    ctx.save();
    pillOutlinePath(ctx);
    ctx.fillStyle = body;
    ctx.fill();
    const inset = 1 + PILL_BAND_RING_PX / 2;
    roundRectPath(ctx, inset, inset, width - inset * 2, height - inset * 2, PILL_RADIUS - inset + 0.5);
    ctx.strokeStyle = priceFill(t, bucket);
    ctx.lineWidth = PILL_BAND_RING_PX;
    ctx.stroke();
    pillOutlinePath(ctx);
    ctx.strokeStyle = rim;
    ctx.lineWidth = 1;
    ctx.stroke();
    drawPillPips(ctx, t, bucket);
    ctx.restore();
  };
}

function makeSelectedPillDraw(bucket: number) {
  return (ctx: CanvasRenderingContext2D, t: IconTokens): void => {
    ctx.save();
    pillOutlinePath(ctx);
    ctx.fillStyle = t.ink;
    ctx.fill();
    pillOutlinePath(ctx);
    ctx.strokeStyle = t.paper;
    ctx.lineWidth = 1;
    ctx.stroke();
    drawPillPips(ctx, t, bucket);
    ctx.restore();
  };
}

export const PUB_ICON_SPECS: IconSpec[] = [
  ...VENUE_PIN_KINDS.flatMap((kind) =>
    DRINK_BUCKETS.map((bucket): IconSpec => ({
      key: venuePinIconKey(kind, bucket),
      ns: "drink",
      size: ICON_BOX,
      draw: makeVenuePinDraw(kind, bucket),
    })),
  ),
  ...DRINK_BUCKETS.map((bucket): IconSpec => ({
    key: pillIconKey(bucket),
    ns: "pill",
    size: PILL_BOX.width,
    height: PILL_BOX.height,
    stretch: PILL_STRETCH,
    draw: makePillDraw(bucket),
  })),
  ...DRINK_BUCKETS.map((bucket): IconSpec => ({
    key: selectedPillIconKey(bucket),
    ns: "pill",
    size: PILL_BOX.width,
    height: PILL_BOX.height,
    stretch: PILL_STRETCH,
    draw: makeSelectedPillDraw(bucket),
  })),
];

export function iconId(ns: IconNamespace, key: string): string {
  return `${ns}:${key}`;
}

export function rasterize(
  spec: IconSpec,
  t: IconTokens,
  pixelRatio = 2,
): ImageData {
  const c = document.createElement("canvas");
  c.width = spec.size * pixelRatio;
  c.height = (spec.height ?? spec.size) * pixelRatio;
  // Every pin is read back immediately. A GPU-backed canvas stalls the map for each read.
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx)
    throw new Error("mapIcons.rasterize: 2D canvas context unavailable");
  ctx.scale(pixelRatio, pixelRatio);
  spec.draw(ctx, t);
  return ctx.getImageData(0, 0, c.width, c.height);
}
