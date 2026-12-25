import { expect, test, type CDPSession, type Page } from "@playwright/test";

import { getCity } from "@/lib/cities";
import { mobileMapShellControl } from "./helpers/mobileMapShell";
import { paintedPoints, projectOnMap, readCamera, type PaintedPoint } from "./helpers/mapCameraProbe";

// The map a reader turns with two fingers, in a real browser with a real
// MapLibre canvas (this spec runs in the `chromium-gl` project).
//
// Captain, 3 Sep 2026: smooth pan, zoom, rotate and tilt with the pins
// anchored, no idle ambient orbit, and one compass that resets the view. Three
// of those are claims a unit test cannot make, because they are about what the
// camera does over time under real touch input:
//
//   1. TWO FINGERS TURN AND TILT IT. Rotate moves the bearing and leaves the
//      pitch; a two-finger drag moves the pitch and leaves the bearing.
//   2. IT THEN HOLDS STILL. The deleted orbit turned the map at 0.6 degrees a
//      second whenever the reader stopped touching it, so the camera is
//      sampled for seconds after the fingers lift and every reading must be
//      the same one.
//   3. THE PINS ARE ANCHORED TO THE GROUND. A mark keeps its own coordinate
//      across the gesture while its painted point moves with the camera, and
//      that painted point is where the camera says that coordinate is.
//
// `window.__pubmaxMapCamera` and `window.__pubmaxPaintedMapTapPoints` are how
// the canvas is observable from outside MapLibre (components/map/canvas/
// cameraProbe.ts, paintedPinProbe.ts). Both are unconditional, because this
// suite runs a production build.

const VIEWPORT = { width: 390, height: 844 };
// The camera actions live in the Layers popover, and that popover is a
// non-phone control (`hideLayersControl={mobileViewport}`, components/
// PubMap.tsx). A touch tablet is where two fingers and the compass both exist.

/** How far the fingers travel round the circle before they are lifted. */
const ROTATE_ARC_DEGREES = 320;
const ROTATE_STEPS = 40;
/** Radius of the two-finger circle, in viewport pixels. */
const ROTATE_RADIUS_PX = 90;
const MIN_BEARING_CHANGE = 20;

/** How far the two fingers travel up the screen before they are lifted. */
const PITCH_DRAG_PX = 420;
const PITCH_STEPS = 60;
const MIN_PITCH_CHANGE = 8;
// MapLibre reads two fingers that lift within 30px of where they landed, inside
// half a second, as a two-finger tap and zooms the map out
// (maplibre-gl/src/ui/handler/tap_recognizer.ts). The tilt travels past that.
const MIN_TILT_TRAVEL_PX = 40;
// MapLibre's `bearingSnap` default, which the canvas keeps: a gesture that ends
// within this many degrees of north eases the map to north. Both resting
// bearings, 0 and the 4-degree arrival turn, are inside it.
const MAPLIBRE_BEARING_SNAP_DEG = 7;

/** What the compass promises to hand back. The control reads the same table. */
const LONDON_ATTITUDE = getCity("london").mapView;

test.use({ hasTouch: true, viewport: VIEWPORT });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

/**
 * How long arrival is given.
 *
 * Generous on purpose: this suite paints through a software rasteriser and
 * shares its box, so a slow arrival is a fact about the machine rather than
 * about the map. Every assertion below the wait is unchanged by it.
 */
const ARRIVAL_TIMEOUT_MS = 90_000;

async function openMap(page: Page): Promise<void> {
  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);
  await expect(page.locator(".mapCanvasWrap")).toBeVisible({ timeout: ARRIVAL_TIMEOUT_MS });
  await expect(page.locator(".maplibreMap canvas").first()).toBeVisible({ timeout: ARRIVAL_TIMEOUT_MS });
  await expect.poll(
    async () => page.evaluate(() => "__pubmaxMapCamera" in window),
    { timeout: ARRIVAL_TIMEOUT_MS },
  ).toBe(true);
  // Marks first: the anchoring claim needs one, and a gesture driven before the
  // pins paint would be measuring an empty canvas.
  await expect.poll(async () => (await paintedPoints(page)).length, { timeout: ARRIVAL_TIMEOUT_MS })
    .toBeGreaterThan(0);
  // The camera has to be at rest before a gesture, or the arrival move would be
  // mistaken for the reader's own.
  await expect.poll(async () => (await readCamera(page)).moving, { timeout: ARRIVAL_TIMEOUT_MS })
    .toBe(false);
  // And it has to have ARRIVED. A gesture driven into a half-arrived camera is
  // measuring the wrong map. A software-drawn map makes no opening turn
  // (lib/mapArrivalBearing.ts), so the bearing cannot say arrival is done.
  await expect.poll(async () => {
    const camera = await readCamera(page);
    return !camera.settling && !camera.moving
      && Math.abs(camera.pitch - LONDON_ATTITUDE.pitch) < 0.5;
  }, { timeout: ARRIVAL_TIMEOUT_MS }).toBe(true);
  // The probe polls above run queryRenderedFeatures, which occupies the render
  // thread. A gesture driven into a busy renderer has its moves coalesced, and
  // a coalesced two-finger turn arrives as one move below MapLibre's own
  // rotation threshold, so let the scene quieten first.
  await page.waitForTimeout(1_500);
}

/**
 * Wait for the page to paint.
 *
 * Chromium coalesces touchmove to the frame rate, so a gesture paced on a
 * timer loses moves whenever a frame runs long - and on the software
 * rasteriser this suite uses, frames run very long. Pacing on the page's own
 * frames delivers each move separately however slow the box is.
 */
async function nextFrame(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
}

type TouchPoint = { x: number; y: number };

async function dispatchTouch(
  cdp: CDPSession,
  type: "touchStart" | "touchMove" | "touchEnd",
  points: TouchPoint[],
): Promise<void> {
  await cdp.send("Input.dispatchTouchEvent", {
    type,
    // Each finger needs its OWN id, or the protocol delivers one touch and
    // MapLibre's two-finger handlers never see a second point.
    touchPoints: points.map((point, index) => ({
      x: Math.round(point.x),
      y: Math.round(point.y),
      id: index + 1,
      radiusX: 12,
      radiusY: 12,
      force: 1,
    })),
  });
}

/**
 * One two-finger turn about the middle of the canvas.
 *
 * The fingers stay down until the map has really turned. Chromium coalesces
 * touchmove to the frame rate and this suite paints through a software
 * rasteriser, so a fixed number of moves can arrive as one move too small to
 * pass MapLibre's own rotation threshold - and a gesture that has been lifted
 * cannot be resumed. A person keeps turning until the map turns, so the
 * gesture does too, and stops the moment it has.
 */
async function twoFingerRotate(
  page: Page,
  cdp: CDPSession,
  centre: TouchPoint,
): Promise<void> {
  await dispatchTouch(cdp, "touchStart", rotatePair(centre, ROTATE_RADIUS_PX, 0));
  const start = (await readCamera(page)).bearing;
  for (let step = 1; step <= ROTATE_STEPS; step += 1) {
    await dispatchTouch(
      cdp,
      "touchMove",
      rotatePair(centre, ROTATE_RADIUS_PX, (ROTATE_ARC_DEGREES / ROTATE_STEPS) * step),
    );
    await nextFrame(page);
    if (Math.abs((await readCamera(page)).bearing - start) > MIN_BEARING_CHANGE) break;
  }
  await dispatchTouch(cdp, "touchEnd", []);
}

/** One two-finger drag up the screen, held for the same reason. */
async function twoFingerTilt(
  page: Page,
  cdp: CDPSession,
  centre: TouchPoint,
): Promise<void> {
  const pair = (offset: number): TouchPoint[] => [
    { x: centre.x - 40, y: centre.y + 60 + offset },
    { x: centre.x + 40, y: centre.y + 60 + offset },
  ];
  await dispatchTouch(cdp, "touchStart", pair(0));
  const start = (await readCamera(page)).pitch;
  for (let step = 1; step <= PITCH_STEPS; step += 1) {
    const travelled = (PITCH_DRAG_PX / PITCH_STEPS) * step;
    await dispatchTouch(cdp, "touchMove", pair(-travelled));
    await nextFrame(page);
    if (travelled < MIN_TILT_TRAVEL_PX) continue;
    if (Math.abs((await readCamera(page)).pitch - start) > MIN_PITCH_CHANGE) break;
  }
  await dispatchTouch(cdp, "touchEnd", []);
}

/** Two fingers on a circle, turned about the middle of the canvas. */
function rotatePair(centre: TouchPoint, radius: number, degrees: number): TouchPoint[] {
  const angle = (degrees * Math.PI) / 180;
  return [
    { x: centre.x + radius * Math.cos(angle), y: centre.y + radius * Math.sin(angle) },
    { x: centre.x - radius * Math.cos(angle), y: centre.y - radius * Math.sin(angle) },
  ];
}

/**
 * Open the gathered pubs until a single pin is painted, and answer the one
 * nearest the middle of the canvas: it is the mark most likely to survive the
 * move, so it is the one worth watching.
 */
async function openAPin(page: Page, centre: TouchPoint): Promise<PaintedPoint> {
  const nearestTo = (points: PaintedPoint[]) => points
    .slice()
    .sort((left, right) =>
      Math.hypot(left.x - centre.x, left.y - centre.y)
      - Math.hypot(right.x - centre.x, right.y - centre.y))[0];

  for (let attempt = 0; attempt < 6; attempt += 1) {
    let painted: PaintedPoint[] = [];
    await expect.poll(async () => {
      painted = await paintedPoints(page);
      return painted.length;
    }).toBeGreaterThan(0);
    const pins = painted.filter((point) => point.kind === "pin");
    if (pins.length > 0) return nearestTo(pins);
    const cluster = nearestTo(painted.filter((point) => point.kind === "cluster"));
    expect(cluster, "the map painted no marks at all").toBeTruthy();
    const zoomBefore = (await readCamera(page)).zoom;
    await page.mouse.click(cluster.x, cluster.y);
    await expect.poll(async () => (await readCamera(page)).zoom).toBeGreaterThan(zoomBefore);
    await expect.poll(async () => (await readCamera(page)).moving, { timeout: 20_000 })
      .toBe(false);
    await expect.poll(async () => (await paintedPoints(page)).length).toBeGreaterThan(0);
  }
  throw new Error("no pub pin painted after opening the clusters");
}

async function canvasCentre(page: Page): Promise<TouchPoint> {
  const box = await page.locator(".maplibreMap canvas").first().boundingBox();
  if (!box) throw new Error("no map canvas");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("two fingers tilt the map, and the pins stay on the ground", async ({ page }) => {
  test.setTimeout(240_000);
  await openMap(page);
  const cdp = await page.context().newCDPSession(page);
  const centre = await canvasCentre(page);

  // The anchor has to be a PIN. The map opens with the pubs gathered, and a
  // cluster's id is re-minted every time the marks are re-clustered, so a
  // cluster could not be recognised after the camera moved even though the
  // pubs inside it never went anywhere. Opening a cluster is the product's own
  // way to a pin.
  await openAPin(page, centre);
  const pinsBefore = (await paintedPoints(page)).filter((point) => point.kind === "pin");
  expect(pinsBefore.length, "the map painted no pub pins").toBeGreaterThan(0);
  for (const pin of pinsBefore) {
    const projected = await projectOnMap(page, [pin.lng, pin.lat]);
    expect(Math.abs(pin.x - projected.x)).toBeLessThan(0.5);
    expect(Math.abs(pin.y - projected.y)).toBeLessThan(0.5);
  }

  // Read the camera AFTER the clusters were opened: getting to a pin is itself
  // a camera move, so the pre-tilt attitude is the one it left behind.
  const before = await readCamera(page);
  await twoFingerTilt(page, cdp, centre);

  await expect.poll(
    async () => Math.abs((await readCamera(page)).pitch - before.pitch),
    { timeout: 10_000 },
  ).toBeGreaterThan(MIN_PITCH_CHANGE);
  // The fingers lift as soon as the pitch passes the threshold, and MapLibre
  // can still be easing the tilt out. A pin painted mid-ease and the camera
  // projected a frame later disagree by a pixel or two, so the anchoring claim
  // is only made about a camera at rest.
  await expect.poll(async () => {
    const camera = await readCamera(page);
    return !camera.moving && !camera.settling;
  }, { timeout: 20_000 }).toBe(true);

  const tilted = await readCamera(page);
  // A tilt is a tilt. Nothing else about the camera may come with it, except
  // MapLibre's own snap to north when the gesture ends near it.
  const restingBearing = Math.abs(before.bearing) < MAPLIBRE_BEARING_SNAP_DEG ? 0 : before.bearing;
  expect(Math.abs(tilted.bearing - restingBearing)).toBeLessThan(1);
  expect(Math.abs(tilted.zoom - before.zoom)).toBeLessThan(0.01);

  // A tilt changes which marks survive symbol collision, so the anchoring
  // claim is made about a pin the map is STILL drawing rather than about one
  // chosen in advance. There has to be one, or the map emptied itself.
  let pinsAfter: PaintedPoint[] = [];
  await expect.poll(async () => {
    pinsAfter = await paintedPoints(page);
    return pinsBefore.some((pin) => pinsAfter.some((point) => point.id === pin.id));
  }).toBe(true);
  const before2 = pinsBefore.find((pin) => pinsAfter.some((point) => point.id === pin.id));
  expect(before2, "not one pin survived the tilt").toBeTruthy();
  if (!before2) return;
  const same = pinsAfter.find((point) => point.id === before2.id);
  if (!same) return;
  // Where it IS never moved.
  expect(same.lng).toBeCloseTo(before2.lng, 10);
  expect(same.lat).toBeCloseTo(before2.lat, 10);
  // Where it is DRAWN did move, which is a mark on the ground rather than one
  // stuck to the glass.
  expect(Math.hypot(same.x - before2.x, same.y - before2.y)).toBeGreaterThan(1);
  // And it is drawn exactly where the camera says that coordinate is.
  const projectedAfter = await projectOnMap(page, [same.lng, same.lat]);
  expect(Math.abs(same.x - projectedAfter.x)).toBeLessThan(0.5);
  expect(Math.abs(same.y - projectedAfter.y)).toBeLessThan(0.5);
});

test("a phone turns and tilts the map, and Reset view in the Layers tab gives back the view", async ({ page }) => {
  test.setTimeout(240_000);
  await openMap(page);
  const opening = await readCamera(page);
  const cdp = await page.context().newCDPSession(page);
  const centre = await canvasCentre(page);
  await twoFingerRotate(page, cdp, centre);
  await twoFingerTilt(page, cdp, centre);
  await expect.poll(
    async () => Math.abs((await readCamera(page)).bearing - opening.bearing),
    { timeout: 10_000 },
  ).toBeGreaterThan(MIN_BEARING_CHANGE);

  const openLayersTab = async () => {
    await (await mobileMapShellControl(page, "more")).click();
    const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="layers"]');
    await expect(sheet).toBeVisible();
    await sheet.getByRole("tab", { name: "Layers" }).click();
    return sheet;
  };
  let sheet = await openLayersTab();
  const reset = sheet.getByRole("button", { name: "Reset view", exact: true });
  await expect(reset).toBeEnabled();
  await reset.click();

  // The reset eases bearing and pitch together, so read the attitude it hands
  // back once the camera is at rest rather than mid-ease.
  await expect.poll(async () => {
    const camera = await readCamera(page);
    return !camera.moving && !camera.settling;
  }, { timeout: 20_000 }).toBe(true);
  const back = await readCamera(page);
  expect(Math.abs(back.bearing - LONDON_ATTITUDE.bearing)).toBeLessThan(0.5);
  expect(Math.abs(back.pitch - LONDON_ATTITUDE.pitch)).toBeLessThan(0.5);

  // On the city's own attitude there is nothing to reset, so the action stays
  // in place and is disabled.
  await expect(reset).toBeVisible();
  await expect(reset).toBeDisabled();
  await sheet.getByRole("button", { name: "Close Map controls" }).click();
  sheet = await openLayersTab();
  await expect(sheet.getByRole("button", { name: "Reset view", exact: true })).toBeDisabled();
});
