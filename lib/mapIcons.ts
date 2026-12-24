// Designed marker icons for the MapLibre GL basemap. Two families live here:
//
//   1. "lm" — recognizable London-landmark pictograms drawn in a chunky, slightly
//      "toy brick" silhouette style (Big Ben, St Paul's, Tower Bridge, …). These
//      are theme-tinted so they read on both a dark and a light basemap.
//   2. "tfl" — faithful reproductions of Transport for London / National Rail
//      wayfinding marks (Underground roundel, National Rail double-arrow, London
//      bus roundel, river-bus pier). These use FIXED brand hex codes because they
//      are registered trademarks used here purely as wayfinding symbols — they are
//      NOT theme-tinted (only the pad/outline behind them adapts to the basemap).
//
// The module is pure aside from `rasterize`, which is the only browser-only export
// (it touches `document`). Every icon's artwork lives in a `draw(ctx, tokens)`
// callback that works in a plain 0..size CSS-pixel coordinate space, so the drawing
// code is trivially exercisable in tests with a recording stub context — no real
// canvas required. The caller applies the pixelRatio scale before calling `draw`.

// Theme colours passed in by the caller (read from CSS tokens at runtime). Keeping
// them as plain hex/colour strings means `draw` stays a pure function of its args.
import {
  ICON_BOX as BOX,
  ICON_STROKE as STROKE,
  PUB_ICON_SPECS,
  fillStroke,
  roundRectPath,
  type IconSpec,
  type IconStretch,
  type IconTokens,
} from "./mapPubIcons";

export {
  PILL_BAND_PIPS,
  PILL_BAND_RING_PX,
  PILL_BOX,
  PILL_ICON_KEY_PREFIX,
  PILL_PIP,
  PILL_RADIUS,
  PILL_STRETCH,
  SELECTED_PILL_ICON_KEY_PREFIX,
  UNPRICED_PIN_FILL,
  VENUE_PIN_EDGE_WIDTH,
  drinkPinKindFromCategories,
  iconId,
  pillBandPipCount,
  pillIconKey,
  pillPipCentres,
  selectedPillIconKey,
  venuePinIconKey,
  type IconSpec,
  type IconTokens,
} from "./mapPubIcons";

// ---------------------------------------------------------------------------
// Fixed TfL / National Rail brand colours.
// ---------------------------------------------------------------------------
const TFL_RED = "#DC241F"; // Underground roundel ring + London bus disc
const TFL_BLUE = "#10069F"; // Underground roundel bar
const RAIL_RED = "#E30613"; // National Rail double-arrow
const RIVER_BLUE = "#009FDF"; // TfL river-bus blue
const WHITE = "#FFFFFF";

// The soft rounded pad every icon sits on. A near-circular paper disc with a thin
// ink ring gives the marks something to read against on ANY basemap colour — this
// is what makes both the tinted landmarks and the brand marks legible on dark maps.
function drawPad(
  ctx: CanvasRenderingContext2D,
  size: number,
  t: IconTokens,
  ring: string = t.ink,
): void {
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - STROKE * 0.6;
  ctx.save();
  ctx.fillStyle = t.paper;
  ctx.strokeStyle = ring;
  ctx.lineWidth = STROKE * 0.7;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

// A landmark's pad wears the River ring, not the ink one. A landmark is
// information about the place, not a pub and not a price, and River is the
// token DESIGN.md gives information ("River Info"); the ink ring it had was the
// same weight as the glass pins it competes with. The TfL marks keep the ink
// pad, because their brand colours are fixed and only the pad adapts.
function drawLandmarkPad(
  ctx: CanvasRenderingContext2D,
  size: number,
  t: IconTokens,
): void {
  drawPad(ctx, size, t, t.river);
}

// Apply the shared chunky landmark styling: filled silhouette in the accent colour
// with a crisp ink outline and rounded joins. `bright` picks the brighter accent.
function setLandmarkStyle(
  ctx: CanvasRenderingContext2D,
  t: IconTokens,
  bright: boolean,
): void {
  ctx.fillStyle = bright ? t.brassBright : t.brass;
  ctx.strokeStyle = t.ink;
  ctx.lineWidth = STROKE;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
}

// ---------------------------------------------------------------------------
// Landmark pictograms (ns: "lm"). Each draws its pad first, then a chunky,
// glance-recognizable silhouette centred in the box with a couple px of padding.
// ---------------------------------------------------------------------------

// Big Ben / Elizabeth Tower: a tall narrow tower, a clock-face circle near the top,
// topped by a pointed spire.
function drawClockTower(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawLandmarkPad(ctx, BOX, t);
  setLandmarkStyle(ctx, t, true);
  const cx = BOX / 2;
  const bodyW = BOX * 0.26;
  const bodyTop = BOX * 0.32;
  const bodyBottom = BOX * 0.82;
  // Tower shaft.
  roundRectPath(
    ctx,
    cx - bodyW / 2,
    bodyTop,
    bodyW,
    bodyBottom - bodyTop,
    BOX * 0.03,
  );
  fillStroke(ctx);
  // Pointed spire.
  ctx.beginPath();
  ctx.moveTo(cx - bodyW / 2, bodyTop);
  ctx.lineTo(cx, BOX * 0.14);
  ctx.lineTo(cx + bodyW / 2, bodyTop);
  ctx.closePath();
  fillStroke(ctx);
  // Clock face near the top of the shaft.
  ctx.beginPath();
  ctx.fillStyle = t.paper;
  ctx.arc(cx, bodyTop + BOX * 0.12, BOX * 0.08, 0, Math.PI * 2);
  fillStroke(ctx);
}

// St Paul's: a wide dome carrying a small cross/lantern, over a colonnade base.
function drawDome(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawLandmarkPad(ctx, BOX, t);
  setLandmarkStyle(ctx, t, true);
  const cx = BOX / 2;
  const baseTop = BOX * 0.62;
  const baseW = BOX * 0.5;
  // Colonnade base block.
  roundRectPath(ctx, cx - baseW / 2, baseTop, baseW, BOX * 0.2, BOX * 0.03);
  fillStroke(ctx);
  // Dome (half circle).
  ctx.beginPath();
  ctx.arc(cx, baseTop, BOX * 0.22, Math.PI, 0);
  ctx.closePath();
  fillStroke(ctx);
  // Lantern + cross on top.
  roundRectPath(
    ctx,
    cx - BOX * 0.05,
    BOX * 0.28,
    BOX * 0.1,
    BOX * 0.12,
    BOX * 0.02,
  );
  fillStroke(ctx);
  ctx.beginPath();
  ctx.moveTo(cx, BOX * 0.18);
  ctx.lineTo(cx, BOX * 0.3);
  ctx.moveTo(cx - BOX * 0.05, BOX * 0.23);
  ctx.lineTo(cx + BOX * 0.05, BOX * 0.23);
  ctx.stroke();
}

// Tower Bridge: two square towers joined by a horizontal deck with a suspension
// curve slung between them.
function drawTwinTowers(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawLandmarkPad(ctx, BOX, t);
  setLandmarkStyle(ctx, t, true);
  const towerW = BOX * 0.18;
  const towerTop = BOX * 0.26;
  const towerBottom = BOX * 0.8;
  const leftX = BOX * 0.26;
  const rightX = BOX * 0.74;
  // Deck between the towers.
  const deckY = BOX * 0.5;
  roundRectPath(
    ctx,
    leftX - towerW / 2,
    deckY,
    rightX - leftX + towerW,
    BOX * 0.08,
    BOX * 0.02,
  );
  fillStroke(ctx);
  // Two towers with little pointed caps.
  for (const x of [leftX, rightX]) {
    roundRectPath(
      ctx,
      x - towerW / 2,
      towerTop,
      towerW,
      towerBottom - towerTop,
      BOX * 0.02,
    );
    fillStroke(ctx);
    ctx.beginPath();
    ctx.moveTo(x - towerW / 2, towerTop);
    ctx.lineTo(x, BOX * 0.18);
    ctx.lineTo(x + towerW / 2, towerTop);
    ctx.closePath();
    fillStroke(ctx);
  }
  // Suspension curve dipping below the deck.
  ctx.beginPath();
  ctx.moveTo(leftX, deckY);
  ctx.quadraticCurveTo(BOX / 2, deckY + BOX * 0.16, rightX, deckY);
  ctx.stroke();
}

// The Shard: a tall tapered glass spike — a narrow, slightly asymmetric sliver.
function drawShard(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawLandmarkPad(ctx, BOX, t);
  setLandmarkStyle(ctx, t, true);
  const cx = BOX / 2;
  ctx.beginPath();
  ctx.moveTo(cx, BOX * 0.12); // pinched tip
  ctx.lineTo(cx + BOX * 0.14, BOX * 0.82);
  ctx.lineTo(cx - BOX * 0.12, BOX * 0.82);
  ctx.closePath();
  fillStroke(ctx);
  // A couple of faceting lines up the sliver for the glass read.
  ctx.beginPath();
  ctx.moveTo(cx, BOX * 0.12);
  ctx.lineTo(cx + BOX * 0.02, BOX * 0.8);
  ctx.stroke();
}

// London Eye: a spoked wheel over a small base.
function drawWheel(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawLandmarkPad(ctx, BOX, t);
  setLandmarkStyle(ctx, t, true);
  const cx = BOX / 2;
  const cy = BOX * 0.44;
  const r = BOX * 0.28;
  // Rim.
  ctx.beginPath();
  ctx.fillStyle = t.paper;
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  fillStroke(ctx);
  // Hub.
  ctx.beginPath();
  ctx.fillStyle = t.brassBright;
  ctx.arc(cx, cy, BOX * 0.05, 0, Math.PI * 2);
  fillStroke(ctx);
  // Spokes.
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2;
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  ctx.stroke();
  // Little A-frame base.
  ctx.beginPath();
  ctx.moveTo(cx - BOX * 0.12, BOX * 0.82);
  ctx.lineTo(cx, cy + r * 0.4);
  ctx.lineTo(cx + BOX * 0.12, BOX * 0.82);
  ctx.stroke();
}

// The Gherkin (30 St Mary Axe): a rounded bullet/egg tower with a diagonal
// crosshatch grid to echo its lattice facade.
function drawGherkin(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawLandmarkPad(ctx, BOX, t);
  setLandmarkStyle(ctx, t, true);
  const cx = BOX / 2;
  const top = BOX * 0.16;
  const bottom = BOX * 0.82;
  const halfW = BOX * 0.16;
  // Bullet silhouette: rounded tip, bulging middle, tucked base.
  ctx.beginPath();
  ctx.moveTo(cx, top);
  ctx.bezierCurveTo(
    cx + halfW * 1.4,
    BOX * 0.4,
    cx + halfW,
    bottom,
    cx,
    bottom,
  );
  ctx.bezierCurveTo(cx - halfW, bottom, cx - halfW * 1.4, BOX * 0.4, cx, top);
  ctx.closePath();
  fillStroke(ctx);
  // Diagonal crosshatch clipped to the silhouette.
  ctx.save();
  ctx.clip();
  ctx.lineWidth = STROKE * 0.5;
  ctx.beginPath();
  for (let o = -BOX; o < BOX; o += BOX * 0.12) {
    ctx.moveTo(cx - halfW * 1.6 + o, bottom);
    ctx.lineTo(cx - halfW * 1.6 + o + BOX * 0.6, top);
    ctx.moveTo(cx + halfW * 1.6 - o, bottom);
    ctx.lineTo(cx + halfW * 1.6 - o - BOX * 0.6, top);
  }
  ctx.stroke();
  ctx.restore();
}

// Nelson's Column / The Monument: a slender column on a stepped base with a cap.
function drawColumn(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawLandmarkPad(ctx, BOX, t);
  setLandmarkStyle(ctx, t, true);
  const cx = BOX / 2;
  const shaftW = BOX * 0.12;
  // Shaft.
  roundRectPath(
    ctx,
    cx - shaftW / 2,
    BOX * 0.28,
    shaftW,
    BOX * 0.42,
    BOX * 0.02,
  );
  fillStroke(ctx);
  // Capital + statue cap.
  roundRectPath(
    ctx,
    cx - shaftW * 0.9,
    BOX * 0.22,
    shaftW * 1.8,
    BOX * 0.07,
    BOX * 0.02,
  );
  fillStroke(ctx);
  ctx.beginPath();
  ctx.arc(cx, BOX * 0.17, BOX * 0.05, 0, Math.PI * 2);
  fillStroke(ctx);
  // Stepped base (two widening blocks).
  roundRectPath(
    ctx,
    cx - shaftW,
    BOX * 0.7,
    shaftW * 2,
    BOX * 0.06,
    BOX * 0.01,
  );
  fillStroke(ctx);
  roundRectPath(
    ctx,
    cx - shaftW * 1.5,
    BOX * 0.76,
    shaftW * 3,
    BOX * 0.07,
    BOX * 0.01,
  );
  fillStroke(ctx);
}

// Generic grand civic building (museums / halls): a pediment triangle over a row
// of columns.
function drawCivic(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawLandmarkPad(ctx, BOX, t);
  setLandmarkStyle(ctx, t, true);
  const cx = BOX / 2;
  const halfW = BOX * 0.3;
  const roofY = BOX * 0.42;
  // Pediment triangle.
  ctx.beginPath();
  ctx.moveTo(cx - halfW, roofY);
  ctx.lineTo(cx, BOX * 0.2);
  ctx.lineTo(cx + halfW, roofY);
  ctx.closePath();
  fillStroke(ctx);
  // Architrave band.
  roundRectPath(ctx, cx - halfW, roofY, halfW * 2, BOX * 0.07, BOX * 0.01);
  fillStroke(ctx);
  // Columns.
  const colTop = roofY + BOX * 0.07;
  const colBottom = BOX * 0.78;
  const colW = BOX * 0.07;
  for (let i = 0; i < 4; i += 1) {
    const x = cx - halfW * 0.75 + (i * (halfW * 1.5)) / 3;
    roundRectPath(
      ctx,
      x - colW / 2,
      colTop,
      colW,
      colBottom - colTop,
      BOX * 0.01,
    );
    fillStroke(ctx);
  }
  // Ground step.
  roundRectPath(
    ctx,
    cx - halfW * 1.05,
    colBottom,
    halfW * 2.1,
    BOX * 0.06,
    BOX * 0.01,
  );
  fillStroke(ctx);
}

// Tower of London: a square Norman keep with four corner turrets.
function drawKeep(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawLandmarkPad(ctx, BOX, t);
  setLandmarkStyle(ctx, t, true);
  const cx = BOX / 2;
  const bodyW = BOX * 0.44;
  const bodyTop = BOX * 0.34;
  const bodyBottom = BOX * 0.8;
  // Keep body.
  roundRectPath(
    ctx,
    cx - bodyW / 2,
    bodyTop,
    bodyW,
    bodyBottom - bodyTop,
    BOX * 0.03,
  );
  fillStroke(ctx);
  // Four corner turrets poking above the body.
  const turretW = BOX * 0.1;
  const turretTop = BOX * 0.24;
  for (const x of [cx - bodyW / 2, cx + bodyW / 2 - turretW]) {
    roundRectPath(
      ctx,
      x,
      turretTop,
      turretW,
      bodyTop - turretTop + BOX * 0.04,
      BOX * 0.02,
    );
    fillStroke(ctx);
    // Little pointed cap on each turret.
    ctx.beginPath();
    ctx.moveTo(x, turretTop);
    ctx.lineTo(x + turretW / 2, BOX * 0.18);
    ctx.lineTo(x + turretW, turretTop);
    ctx.closePath();
    fillStroke(ctx);
  }
  // Doorway hint.
  roundRectPath(
    ctx,
    cx - BOX * 0.05,
    bodyBottom - BOX * 0.16,
    BOX * 0.1,
    BOX * 0.16,
    BOX * 0.04,
  );
  ctx.fillStyle = t.paper;
  fillStroke(ctx);
}

// Market / hall (e.g. Borough Market): a gabled roofline with a stall awning.
function drawMarket(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawLandmarkPad(ctx, BOX, t);
  setLandmarkStyle(ctx, t, true);
  const cx = BOX / 2;
  const halfW = BOX * 0.32;
  const eaveY = BOX * 0.42;
  const wallBottom = BOX * 0.8;
  // Gabled roof.
  ctx.beginPath();
  ctx.moveTo(cx - halfW, eaveY);
  ctx.lineTo(cx, BOX * 0.24);
  ctx.lineTo(cx + halfW, eaveY);
  ctx.closePath();
  fillStroke(ctx);
  // Walls.
  roundRectPath(
    ctx,
    cx - halfW * 0.8,
    eaveY,
    halfW * 1.6,
    wallBottom - eaveY,
    BOX * 0.02,
  );
  fillStroke(ctx);
  // Scalloped awning across the front.
  ctx.beginPath();
  const awnY = BOX * 0.6;
  const awnLeft = cx - halfW * 0.8;
  const awnRight = cx + halfW * 0.8;
  ctx.moveTo(awnLeft, awnY);
  const scallops = 3;
  for (let i = 0; i < scallops; i += 1) {
    const x0 = awnLeft + ((awnRight - awnLeft) * i) / scallops;
    const x1 = awnLeft + ((awnRight - awnLeft) * (i + 1)) / scallops;
    ctx.quadraticCurveTo((x0 + x1) / 2, awnY + BOX * 0.08, x1, awnY);
  }
  ctx.stroke();
}

// Camden Lock: a little humped bridge arch over horizontal water lines.
function drawCanal(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawLandmarkPad(ctx, BOX, t);
  setLandmarkStyle(ctx, t, true);
  const cx = BOX / 2;
  const deckY = BOX * 0.44;
  const spanHalf = BOX * 0.3;
  // Bridge deck as a shallow hump.
  ctx.beginPath();
  ctx.moveTo(cx - spanHalf, deckY);
  ctx.quadraticCurveTo(cx, deckY - BOX * 0.14, cx + spanHalf, deckY);
  ctx.lineTo(cx + spanHalf, deckY + BOX * 0.08);
  ctx.quadraticCurveTo(
    cx,
    deckY - BOX * 0.06,
    cx - spanHalf,
    deckY + BOX * 0.08,
  );
  ctx.closePath();
  fillStroke(ctx);
  // Arch opening under the hump.
  ctx.beginPath();
  ctx.fillStyle = t.paper;
  ctx.moveTo(cx - BOX * 0.14, deckY + BOX * 0.08);
  ctx.quadraticCurveTo(
    cx,
    deckY - BOX * 0.02,
    cx + BOX * 0.14,
    deckY + BOX * 0.08,
  );
  ctx.closePath();
  fillStroke(ctx);
  // Water lines below.
  ctx.strokeStyle = t.riverBright;
  ctx.beginPath();
  for (let i = 0; i < 2; i += 1) {
    const y = BOX * 0.62 + i * BOX * 0.1;
    ctx.moveTo(cx - spanHalf, y);
    ctx.quadraticCurveTo(cx - spanHalf / 2, y + BOX * 0.04, cx, y);
    ctx.quadraticCurveTo(cx + spanHalf / 2, y - BOX * 0.04, cx + spanHalf, y);
  }
  ctx.stroke();
}

// Cutty Sark / Greenwich: a three-mast sailing-ship silhouette over a hull.
function drawShip(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawLandmarkPad(ctx, BOX, t);
  setLandmarkStyle(ctx, t, true);
  const cx = BOX / 2;
  // Hull.
  ctx.beginPath();
  ctx.moveTo(cx - BOX * 0.3, BOX * 0.64);
  ctx.lineTo(cx + BOX * 0.3, BOX * 0.64);
  ctx.lineTo(cx + BOX * 0.2, BOX * 0.78);
  ctx.lineTo(cx - BOX * 0.2, BOX * 0.78);
  ctx.closePath();
  fillStroke(ctx);
  // Three masts.
  ctx.beginPath();
  for (const x of [cx - BOX * 0.18, cx, cx + BOX * 0.18]) {
    ctx.moveTo(x, BOX * 0.22);
    ctx.lineTo(x, BOX * 0.64);
  }
  ctx.stroke();
  // A billowing sail on the centre mast.
  ctx.beginPath();
  ctx.moveTo(cx, BOX * 0.26);
  ctx.quadraticCurveTo(cx + BOX * 0.16, BOX * 0.4, cx, BOX * 0.58);
  ctx.lineTo(cx - BOX * 0.01, BOX * 0.58);
  ctx.quadraticCurveTo(cx - BOX * 0.14, BOX * 0.42, cx, BOX * 0.26);
  ctx.closePath();
  ctx.fillStyle = t.paper;
  fillStroke(ctx);
}

// Battersea Power Station: a rectangular block with four tall chimneys.
function drawChimneys(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawLandmarkPad(ctx, BOX, t);
  setLandmarkStyle(ctx, t, true);
  const cx = BOX / 2;
  const bodyW = BOX * 0.5;
  const bodyTop = BOX * 0.5;
  const bodyBottom = BOX * 0.8;
  // Main block.
  roundRectPath(
    ctx,
    cx - bodyW / 2,
    bodyTop,
    bodyW,
    bodyBottom - bodyTop,
    BOX * 0.02,
  );
  fillStroke(ctx);
  // Four chimneys standing on the corners of the block.
  const chW = BOX * 0.07;
  const chTop = BOX * 0.24;
  const inset = BOX * 0.06;
  const xs = [
    cx - bodyW / 2 + inset,
    cx - bodyW / 6,
    cx + bodyW / 6 - chW,
    cx + bodyW / 2 - inset - chW,
  ];
  for (const x of xs) {
    roundRectPath(ctx, x, chTop, chW, bodyTop - chTop + BOX * 0.02, BOX * 0.01);
    fillStroke(ctx);
  }
}

// ---------------------------------------------------------------------------
// TfL / National Rail symbols (ns: "tfl"). Fixed brand colours (see note above);
// only the pad/outline uses the theme so the marks sit on either basemap.
// ---------------------------------------------------------------------------

// London Underground roundel: a red ring with a blue bar across the middle and a
// hollow centre showing the paper/pad colour. Faithful proportions — ring
// thickness ≈ 16% of the radius, bar height ≈ 22% of the diameter.
function drawUnderground(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawPad(ctx, BOX, t);
  const cx = BOX / 2;
  const cy = BOX / 2;
  const rOuter = BOX * 0.34;
  const ring = rOuter * 0.32; // ≈ 16% of the DIAMETER either side of the ring centreline
  // Red ring: outer disc then punch the centre back to paper.
  ctx.save();
  ctx.fillStyle = TFL_RED;
  ctx.beginPath();
  ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = t.paper;
  ctx.beginPath();
  ctx.arc(cx, cy, rOuter - ring, 0, Math.PI * 2);
  ctx.fill();
  // Blue horizontal bar across the full width, height ≈ 22% of the diameter.
  const barH = rOuter * 2 * 0.22;
  ctx.fillStyle = TFL_BLUE;
  ctx.fillRect(
    cx - rOuter - BOX * 0.02,
    cy - barH / 2,
    (rOuter + BOX * 0.02) * 2,
    barH,
  );
  ctx.restore();
}

// National Rail double-arrow: two parallel horizontal strokes with arrowheads
// pointing opposite ways, offset vertically — the classic British Rail mark.
function drawRail(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawPad(ctx, BOX, t);
  ctx.save();
  ctx.strokeStyle = RAIL_RED;
  ctx.fillStyle = RAIL_RED;
  ctx.lineWidth = STROKE * 1.1;
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  const left = BOX * 0.24;
  const right = BOX * 0.76;
  const topY = BOX * 0.4;
  const botY = BOX * 0.6;
  const head = BOX * 0.09;
  // Top line: shaft runs left→right, arrowhead at the right, with the classic
  // little kicked diagonal at the left end.
  ctx.beginPath();
  ctx.moveTo(left + head, topY);
  ctx.lineTo(right, topY);
  ctx.moveTo(left, topY - head); // upper-left diagonal stub
  ctx.lineTo(left + head, topY);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(right, topY);
  ctx.lineTo(right - head, topY - head * 0.9);
  ctx.lineTo(right - head, topY + head * 0.9);
  ctx.closePath();
  ctx.fill();
  // Bottom line: mirror image, arrowhead at the left.
  ctx.beginPath();
  ctx.moveTo(right - head, botY);
  ctx.lineTo(left, botY);
  ctx.moveTo(right, botY + head); // lower-right diagonal stub
  ctx.lineTo(right - head, botY);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(left, botY);
  ctx.lineTo(left + head, botY - head * 0.9);
  ctx.lineTo(left + head, botY + head * 0.9);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// London bus roundel: a solid red disc crossed by a white bar (the bus-stop flag).
function drawBus(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawPad(ctx, BOX, t);
  const cx = BOX / 2;
  const cy = BOX / 2;
  const r = BOX * 0.34;
  ctx.save();
  ctx.fillStyle = TFL_RED;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  // White bar across the disc.
  const barH = r * 2 * 0.24;
  ctx.fillStyle = WHITE;
  ctx.fillRect(cx - r, cy - barH / 2, r * 2, barH);
  ctx.restore();
}

// River-bus pier mark: a TfL-river-blue rounded square with a simple white boat +
// wave silhouette.
function drawRiver(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  drawPad(ctx, BOX, t);
  const cx = BOX / 2;
  const cy = BOX / 2;
  const s = BOX * 0.62;
  ctx.save();
  // Blue rounded-square tile.
  ctx.fillStyle = RIVER_BLUE;
  roundRectPath(ctx, cx - s / 2, cy - s / 2, s, s, BOX * 0.1);
  ctx.fill();
  // White boat hull.
  ctx.fillStyle = WHITE;
  ctx.beginPath();
  ctx.moveTo(cx - BOX * 0.16, cy - BOX * 0.04);
  ctx.lineTo(cx + BOX * 0.16, cy - BOX * 0.04);
  ctx.lineTo(cx + BOX * 0.1, cy + BOX * 0.06);
  ctx.lineTo(cx - BOX * 0.1, cy + BOX * 0.06);
  ctx.closePath();
  ctx.fill();
  // Little cabin on the hull.
  ctx.fillRect(cx - BOX * 0.05, cy - BOX * 0.12, BOX * 0.1, BOX * 0.08);
  // White wave beneath the boat.
  ctx.strokeStyle = WHITE;
  ctx.lineWidth = STROKE * 0.9;
  ctx.lineCap = "round";
  ctx.beginPath();
  const waveY = cy + BOX * 0.12;
  ctx.moveTo(cx - BOX * 0.18, waveY);
  ctx.quadraticCurveTo(cx - BOX * 0.09, waveY - BOX * 0.05, cx, waveY);
  ctx.quadraticCurveTo(
    cx + BOX * 0.09,
    waveY + BOX * 0.05,
    cx + BOX * 0.18,
    waveY,
  );
  ctx.stroke();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Base pub (ns: "base") — the UK-wide OSM layer. An OUTLINE, never a fill: the
// filled drink glasses mean "we know what this costs", and a base pub is
// precisely the pub nobody has priced yet. Drawn as an empty ring around a
// small dot so it reads at a glance as a socket waiting for a price rather
// than a dimmer version of a real pin.
// ---------------------------------------------------------------------------

export const UK_BASE_ICON_KEY = "pub";

/**
 * The Shoreditch coffee pilot cafe (lib/coffeePilot.ts): a filled disc in the
 * coffee hue with a paper edge. A SYMBOL rather than a circle layer, so its
 * cafes join MapLibre's collision index and two cafes a few metres apart drop
 * rather than stack.
 */
export const COFFEE_PILOT_ICON_KEY = "coffee";

function drawCoffeePilot(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  const c = BOX / 2;
  ctx.save();
  ctx.fillStyle = t.pinCasing ?? t.paper;
  ctx.beginPath();
  ctx.arc(c, c, BOX * 0.27, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = t.coffee ?? t.brass;
  ctx.beginPath();
  ctx.arc(c, c, BOX * 0.21, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// Sized against the drink silhouettes, not against nothing: a curated glass is
// ~0.64 x BOX wide, so a 0.4 x BOX ring reads as clearly the lesser mark while
// still being a mark. Anything smaller disappeared into the basemap on a 390px
// phone (owner-standard visual check), which is not "subordinate", it is absent.
const BASE_PUB_RING_RADIUS = BOX * 0.2;

// A desaturated bark neutral at reduced opacity, never brand coral: dozens of
// base rings share every street with the selection ring, so a coral base ring
// spends the accent that selection and the primary CTA own (design judgement
// 2026-08-01, findings 2.1 and 2.9). The paper backing keeps the ring legible
// over dark buildings without competing with a priced pin.
//
// LIGHT ONLY. In dark this pair was the same defect the drink pins were fixed
// for: `paper` resolves to a near-black there, so the backing disc was black
// and a 0.6-alpha bark ring over it measured a mid-grey of ~52 against a
// near-black basemap. Every UK pub outside a priced city was on the map, placed
// in the layer, and invisible - a captain browsing Cumbria reported the country
// as having no pubs at all. The dark branch below takes the SAME two-tone edge
// the bands take, through the same `pinRim` / `pinCasing` tokens
// (components/map/canvas/tokens.ts venuePinEdgeTokens), so this mark cannot
// drift from them again.
const BASE_PUB_RING_COLOR = "#6b5f57";
const BASE_PUB_RING_OPACITY = 0.6;

/**
 * Dark alpha for the ring. Higher than the light one because the mark is now
 * carrying its own separation rather than borrowing a light backing disc, and
 * still short of full so a base pub stays visibly second-class beside a priced
 * pin (UK_BASE_ICON_OPACITY narrows it further at the layer).
 */
const BASE_PUB_DARK_RING_OPACITY = 0.85;

function drawBasePub(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  const c = BOX / 2;
  ctx.save();
  if (t.pinRim && t.pinCasing) {
    // Dark: casing first, so the ring has an opposite-luminance edge on the
    // near-white road strokes as well as on near-black land. Same order and
    // same reason as makeVenuePinDraw.
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = t.pinCasing;
    ctx.lineWidth = STROKE * 2.3;
    ctx.beginPath();
    ctx.arc(c, c, BASE_PUB_RING_RADIUS, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = BASE_PUB_DARK_RING_OPACITY;
    ctx.strokeStyle = t.pinRim;
    ctx.lineWidth = STROKE * 1.15;
    ctx.beginPath();
    ctx.arc(c, c, BASE_PUB_RING_RADIUS, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = t.pinRim;
    ctx.beginPath();
    ctx.arc(c, c, BOX * 0.062, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  const ink = BASE_PUB_RING_COLOR;
  ctx.globalAlpha = 0.72;
  ctx.fillStyle = t.paper;
  ctx.beginPath();
  ctx.arc(c, c, BASE_PUB_RING_RADIUS, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = BASE_PUB_RING_OPACITY;
  ctx.strokeStyle = ink;
  ctx.lineWidth = STROKE * 1.15;
  ctx.beginPath();
  ctx.arc(c, c, BASE_PUB_RING_RADIUS, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(c, c, BOX * 0.062, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// The route time bubble (ns: "route"). Each leg of a crawl route carries its
// minutes on foot ("6 min") on a small round-ended bubble at the leg's middle,
// as a maps app labels a walking route. Paper with an ink hairline, no band:
// it is a time, not a price.
// ---------------------------------------------------------------------------

/** The route time bubble's image key. */
export const ROUTE_TIME_ICON_KEY = "route-time";

/** The bubble's box in CSS px. The text's rectangle below sets the real size. */
const ROUTE_TIME_BOX = { width: 40, height: 22 } as const;
const ROUTE_TIME_RADIUS = 10;
const ROUTE_TIME_STRETCH: IconStretch = {
  x: [[11, 29]],
  y: [[10, 12]],
  content: [8, 3, 32, 19],
};

function drawRouteTime(ctx: CanvasRenderingContext2D, t: IconTokens): void {
  const { width, height } = ROUTE_TIME_BOX;
  ctx.save();
  roundRectPath(ctx, 0.5, 0.5, width - 1, height - 1, ROUTE_TIME_RADIUS);
  ctx.fillStyle = t.pillSurface ?? t.paper;
  ctx.fill();
  ctx.strokeStyle = t.pillRim ?? t.ink;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// The registry. `MAP_ICON_SPECS` is the single ordered list the caller iterates
// to register every icon via `map.addImage(iconId(ns, key), rasterize(spec, …))`.
// ---------------------------------------------------------------------------
export const MAP_ICON_SPECS: IconSpec[] = [
  // Landmark pictograms.
  { key: "clock-tower", ns: "lm", size: BOX, draw: drawClockTower },
  { key: "dome", ns: "lm", size: BOX, draw: drawDome },
  { key: "twin-towers", ns: "lm", size: BOX, draw: drawTwinTowers },
  { key: "shard", ns: "lm", size: BOX, draw: drawShard },
  { key: "wheel", ns: "lm", size: BOX, draw: drawWheel },
  { key: "gherkin", ns: "lm", size: BOX, draw: drawGherkin },
  { key: "column", ns: "lm", size: BOX, draw: drawColumn },
  { key: "civic", ns: "lm", size: BOX, draw: drawCivic },
  { key: "keep", ns: "lm", size: BOX, draw: drawKeep },
  { key: "market", ns: "lm", size: BOX, draw: drawMarket },
  { key: "canal", ns: "lm", size: BOX, draw: drawCanal },
  { key: "ship", ns: "lm", size: BOX, draw: drawShip },
  { key: "chimneys", ns: "lm", size: BOX, draw: drawChimneys },
  // TfL / National Rail wayfinding symbols.
  { key: "underground", ns: "tfl", size: BOX, draw: drawUnderground },
  { key: "rail", ns: "tfl", size: BOX, draw: drawRail },
  { key: "bus", ns: "tfl", size: BOX, draw: drawBus },
  { key: "river", ns: "tfl", size: BOX, draw: drawRiver },
  // Venue pins and price pills (from lib/mapPubIcons.ts).
  ...PUB_ICON_SPECS,
  // The route time bubble.
  {
    key: ROUTE_TIME_ICON_KEY,
    ns: "route",
    size: ROUTE_TIME_BOX.width,
    height: ROUTE_TIME_BOX.height,
    stretch: ROUTE_TIME_STRETCH,
    draw: drawRouteTime,
  },
  // The unpriced UK base layer's single glyph.
  { key: UK_BASE_ICON_KEY, ns: "base", size: BOX, draw: drawBasePub },
  // The coffee pilot cafe's single glyph.
  { key: COFFEE_PILOT_ICON_KEY, ns: "base", size: BOX, draw: drawCoffeePilot },
];

// The landmark / TfL key lists, derived from the registry so they can never drift
// out of sync with MAP_ICON_SPECS. Frozen readonly to signal they are lookup data.
export const LANDMARK_ICON_KEYS: readonly string[] = MAP_ICON_SPECS.filter(
  (s) => s.ns === "lm",
).map((s) => s.key);

export const TFL_ICON_KEYS: readonly string[] = MAP_ICON_SPECS.filter(
  (s) => s.ns === "tfl",
).map((s) => s.key);

export const VENUE_PIN_ICON_KEYS: readonly string[] = MAP_ICON_SPECS.filter(
  (s) => s.ns === "drink",
).map((s) => s.key);

