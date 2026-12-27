import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { MAP_STYLES } from "@/components/map/canvas/tokens";
import MapOpeningPreview from "@/components/map/MapOpeningPreview";
import { MAP_ARRIVAL_BEARING_DEG } from "@/lib/mapArrivalBearing";
import { MAP_OPENING_PREVIEW_CAMERA, projectAtCamera } from "@/lib/mapOpeningPreview";
import type { OpeningPreviewDisc } from "@/lib/mapOpeningPreviewDiscs";
import mapOpeningGroundSoft from "@/lib/mapOpeningGroundSoft.json";
import mapOpeningSnapshot from "@/lib/mapOpeningSnapshot.json";
import {
  groundRectCovers,
  largestCoveredTurn,
  MAP_OPENING_SNAPSHOT_MARGIN_PX,
  MAP_OPENING_SNAPSHOT_MAX_VIEWPORT,
  MAP_OPENING_WIDE_MAX_MAP,
  openingGroundRect,
  resolveOpeningGround,
  visibleGround,
  type MapOpeningSnapshotMeta,
  type OpeningGround,
} from "@/lib/mapOpeningSnapshot";
import { PHONE_OPENING_OFFSET_Y } from "@/lib/phoneOpeningFrame";

// THE OPENING BASEMAP PICTURE (lib/mapOpeningSnapshot.ts) IS A CAPTURE, AND A
// CAPTURE GOES STALE. These hold the committed pictures to the camera the map
// opens on, the styles it opens with and the phones it is shown on, so a change
// to any of them fails here until `npm run build:map-opening-snapshot` runs
// (scripts/build_map_opening_snapshot.mjs says how), rather than shipping a
// picture of the wrong streets under the opening prices.

const ROOT = process.cwd();
const meta = mapOpeningSnapshot as unknown as MapOpeningSnapshotMeta;
const REGENERATE = "stale: run npm run build:map-opening-snapshot (see scripts/build_map_opening_snapshot.mjs)";

/** The committed pictures, each with its wire ceiling: they are fetched before the pins are. */
const PICTURES = [
  { name: "phone", picture: meta, suffix: "", maxBytes: 85 * 1024 },
  { name: "wide", picture: meta.wide, suffix: "-wide", maxBytes: 150 * 1024 },
].flatMap((entry) => (["light", "dark"] as const).map((theme) => ({ ...entry, theme })));

describe("the committed opening basemap picture", () => {
  it("was captured for the camera a cold first visit opens on", () => {
    expect(meta.city, REGENERATE).toBe("london");
    expect(meta.camera, REGENERATE).toEqual({
      center: [...MAP_OPENING_PREVIEW_CAMERA.center],
      zoom: MAP_OPENING_PREVIEW_CAMERA.zoom,
      pitch: MAP_OPENING_PREVIEW_CAMERA.pitch,
      bearing: MAP_OPENING_PREVIEW_CAMERA.bearing,
    });
    expect(resolveOpeningGround(meta, MAP_OPENING_PREVIEW_CAMERA), REGENERATE).not.toBeNull();
  });

  it("was captured from the basemap styles the map opens with", () => {
    expect(meta.styles, REGENERATE).toEqual({ light: MAP_STYLES.light, dark: MAP_STYLES.dark });
  });

  it("covers the ground the largest supported phone sees, with its margin", () => {
    expect(meta.maxViewport, REGENERATE).toEqual(MAP_OPENING_SNAPSHOT_MAX_VIEWPORT);
    expect(meta.marginPx, REGENERATE).toBe(MAP_OPENING_SNAPSHOT_MARGIN_PX);
    expect(meta.ground, REGENERATE).toEqual(
      openingGroundRect(
        meta.camera.pitch,
        MAP_OPENING_SNAPSHOT_MAX_VIEWPORT,
        MAP_OPENING_SNAPSHOT_MARGIN_PX,
        PHONE_OPENING_OFFSET_Y,
      ),
    );
  });

  it("covers the ground the largest supported computer sees through the whole arrival turn", () => {
    const { width, height } = MAP_OPENING_WIDE_MAX_MAP;
    expect(meta.wide.maxViewport, REGENERATE).toEqual({ width, height });
    for (const turn of [0, MAP_ARRIVAL_BEARING_DEG, -MAP_ARRIVAL_BEARING_DEG]) {
      expect(groundRectCovers(meta.wide.ground, meta.camera.pitch, width, height, turn), REGENERATE).toBe(true);
    }
  });

  it.each(PICTURES)("ships the $name $theme picture it records, inside the wire ceiling", async ({ picture, suffix, maxBytes, theme }) => {
    const image = picture.images[theme];
    expect(image.path).toBe(`/landing/map-opening/london-${theme}${suffix}.webp`);
    const file = join(ROOT, "public", image.path);
    const bytes = readFileSync(file);
    expect(statSync(file).size).toBe(image.bytes);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(image.sha256);
    expect(image.bytes).toBeLessThanOrEqual(maxBytes);
    const { format, width, height } = await sharp(bytes).metadata();
    expect(format).toBe("webp");
    expect(width).toBe(image.width);
    expect(height).toBe(image.height);
    // One picture pixel per world pixel at the recorded ratio, so the plane
    // lays it at world scale.
    expect(width).toBe(Math.round(picture.ground.width * picture.pixelRatio));
    expect(height).toBe(Math.round(picture.ground.height * picture.pixelRatio));
  });

  it.each(PICTURES)("holds the soft copy of the $name $theme picture to that picture's ground", async ({ name, picture, theme }) => {
    const ground = resolveOpeningGround(meta, MAP_OPENING_PREVIEW_CAMERA)!;
    const url = (mapOpeningGroundSoft as Record<string, string>)[(name === "wide" ? ground.wide : ground)[theme]];
    // The wide light picture has none (scripts/build_map_opening_snapshot.mjs says why).
    if (name === "wide" && theme === "light") return expect(url).toBeUndefined();
    // Under 1.5 KB of document each: the first frame waits for it.
    expect(url?.length ?? 0, REGENERATE).toBeGreaterThan(0);
    expect(url!.length, REGENERATE).toBeLessThan(1450);
    const soft = Buffer.from(url!.slice(url!.indexOf(",") + 1), "base64");
    const { format, width = 0, height = 0 } = await sharp(soft).metadata();
    expect(format).toBe("webp");
    // The same shape, because it is stretched over the same box as the picture.
    const image = picture.images[theme];
    expect(Math.abs(height - (width * image.height) / image.width), REGENERATE).toBeLessThanOrEqual(0.5);
    // The same ground: brought to the same softness, the two agree in each
    // colour's tone and in where the river and parks lie.
    const softened = async (bytes: Buffer) => {
      const small = await sharp(bytes).resize(width, height, { fit: "fill" }).removeAlpha().png().toBuffer();
      return [...(await sharp(small).blur(2).raw().toBuffer())];
    };
    const copy = await softened(soft);
    const original = await softened(readFileSync(join(ROOT, "public", image.path)));
    const tone = (pixels: number[], channel: number) =>
      pixels.reduce((sum, value, index) => (index % 3 === channel ? sum + value : sum), 0) / (pixels.length / 3);
    for (const channel of [0, 1, 2]) {
      expect(Math.abs(tone(copy, channel) - tone(original, channel)), REGENERATE).toBeLessThan(4);
    }
    const mean = (pixels: number[]) => pixels.reduce((sum, value) => sum + value, 0) / pixels.length;
    const [copyMean, originalMean] = [mean(copy), mean(original)];
    let both = 0;
    let copySpread = 0;
    let originalSpread = 0;
    copy.forEach((value, index) => {
      const other = original[index] ?? 0;
      both += (value - copyMean) * (other - originalMean);
      copySpread += (value - copyMean) ** 2;
      originalSpread += (other - originalMean) ** 2;
    });
    expect(both / Math.sqrt(copySpread * originalSpread), REGENERATE).toBeGreaterThan(0.9);
  });

  it("names each picture with its own content hash, so a regenerated one is never served from cache", () => {
    const ground = resolveOpeningGround(meta, MAP_OPENING_PREVIEW_CAMERA)!;
    expect(ground.light).toBe(`${meta.images.light.path}?v=${meta.images.light.sha256.slice(0, 12)}`);
    expect(ground.dark).toBe(`${meta.images.dark.path}?v=${meta.images.dark.sha256.slice(0, 12)}`);
    expect(ground.rect).toEqual(meta.ground);
  });
});

describe("where the picture may show", () => {
  it("is refused for any other camera, so a stale picture is never laid under the map", () => {
    const camera = MAP_OPENING_PREVIEW_CAMERA;
    expect(resolveOpeningGround(meta, { ...camera, zoom: camera.zoom + 0.5 })).toBeNull();
    expect(resolveOpeningGround(meta, { ...camera, pitch: camera.pitch + 1 })).toBeNull();
    expect(resolveOpeningGround(meta, { ...camera, bearing: -12 })).toBeNull();
    expect(resolveOpeningGround(meta, { ...camera, center: [camera.center[0] + 0.01, camera.center[1]] })).toBeNull();
  });

  it("leaves no edge on screen at any portrait phone size it is shown on, with the phone's padded camera", () => {
    const { pitch } = meta.camera;
    const { width: maxW, height: maxH } = MAP_OPENING_SNAPSHOT_MAX_VIEWPORT;
    for (let width = 320; width <= maxW; width += 5) {
      for (let height = 560; height <= maxH; height += 4) {
        expect(groundRectCovers(meta.ground, pitch, width, height, 0, PHONE_OPENING_OFFSET_Y), `${width}x${height}`).toBe(true);
      }
    }
  });

  it("still covers the common iPhone screens through the arrival turn, and not the largest", () => {
    // The preview turns the picture with the map only where this holds, and
    // stands down where it does not (components/map/MapOpeningPreview.tsx).
    for (const [width, height] of [[375, 667], [390, 664], [390, 844], [393, 852], [412, 915]] as const) {
      for (const turn of [MAP_ARRIVAL_BEARING_DEG, -MAP_ARRIVAL_BEARING_DEG]) {
        expect(
          groundRectCovers(meta.ground, meta.camera.pitch, width, height, turn, PHONE_OPENING_OFFSET_Y),
          `${width}x${height}`,
        ).toBe(true);
      }
    }
    expect(
      groundRectCovers(meta.ground, meta.camera.pitch, 430, 932, MAP_ARRIVAL_BEARING_DEG, PHONE_OPENING_OFFSET_Y),
    ).toBe(false);
  });

  it("holds the largest phones at the widest turn they still cover", () => {
    const { pitch } = meta.camera;
    expect(largestCoveredTurn(meta.ground, pitch, 390, 844, MAP_ARRIVAL_BEARING_DEG, PHONE_OPENING_OFFSET_Y)).toBe(
      MAP_ARRIVAL_BEARING_DEG,
    );
    for (const [width, height] of [[430, 932], [440, 956]] as const) {
      const held = largestCoveredTurn(meta.ground, pitch, width, height, MAP_ARRIVAL_BEARING_DEG, PHONE_OPENING_OFFSET_Y);
      expect(held, `${width}x${height}`).toBeGreaterThan(0);
      expect(held, `${width}x${height}`).toBeLessThan(MAP_ARRIVAL_BEARING_DEG);
      expect(
        groundRectCovers(meta.ground, pitch, width, height, held, PHONE_OPENING_OFFSET_Y),
        `${width}x${height}`,
      ).toBe(true);
    }
  });

  it("is the inverse of the projection the discs are laid with", () => {
    const camera = MAP_OPENING_PREVIEW_CAMERA;
    const worldSize = 512 * 2 ** camera.zoom;
    const groundToLngLat = (dx: number, dy: number): [number, number] => {
      const sin = Math.sin((camera.center[1] * Math.PI) / 180);
      const mercX = camera.center[0] / 360 + 0.5 + dx / worldSize;
      const mercY = 0.5 - (0.25 * Math.log((1 + sin) / (1 - sin))) / Math.PI + dy / worldSize;
      const lat = (360 * Math.atan(Math.exp(((180 - mercY * 360) * Math.PI) / 180))) / Math.PI - 90;
      return [(mercX - 0.5) * 360, lat];
    };
    for (const [width, height, offsetY] of [
      [375, 667, 0],
      [390, 844, 0],
      [430, 932, 0],
      [390, 844, PHONE_OPENING_OFFSET_Y],
    ] as const) {
      const seen = visibleGround(camera.pitch, width, height, offsetY);
      const corners: [number, number, number, number][] = [
        [-seen.halfWidthTop, seen.top, 0, 0],
        [seen.halfWidthTop, seen.top, width, 0],
        [-seen.halfWidthBottom, seen.bottom, 0, height],
        [seen.halfWidthBottom, seen.bottom, width, height],
      ];
      for (const [dx, dy, x, y] of corners) {
        const [lng, lat] = groundToLngLat(dx, dy);
        const screen = projectAtCamera(lng, lat, camera, width, height, offsetY);
        expect(screen.x).toBeCloseTo(x, 3);
        expect(screen.y).toBeCloseTo(y, 3);
      }
    }
  });
});

describe("the opening basemap picture under the discs", () => {
  const DISC: OpeningPreviewDisc = {
    id: 161, lng: -0.1325, lat: 51.5134, x: -50, y: 30, priceGbp: 5.2,
    figure: "£5.20", count: 93, figureBand: 0, priceKey: 5200,
  };
  const GROUND: OpeningGround = {
    rect: { x: -322, y: -848, width: 644, height: 1356 },
    light: "/landing/map-opening/london-light.webp?v=abc",
    dark: "/landing/map-opening/london-dark.webp?v=def",
    wide: {
      rect: { x: -1082, y: -950, width: 2164, height: 1518 },
      light: "/landing/map-opening/london-light-wide.webp",
      dark: "/landing/map-opening/london-dark-wide.webp",
    },
  };

  it("ships in the document, decorative, on the discs' own camera, behind them", () => {
    const groundSoft = { [GROUND.light]: "data:image/webp;base64,SOFT" };
    const html = renderToStaticMarkup(createElement(MapOpeningPreview, { discs: [DISC], ground: GROUND, groundSoft }));
    expect(html.indexOf('class="mapOpeningGround"')).toBeGreaterThanOrEqual(0);
    // Before the discs' layer in the document, and a sibling of it rather than
    // a child of its 3-D context, so it can never cut through a disc.
    expect(html.indexOf('class="mapOpeningGround"')).toBeLessThan(html.indexOf('class="mapOpeningPreview"'));
    expect(html).toMatch(/class="mapOpeningGround" aria-hidden="true"/);
    expect(html).toContain(`--map-preview-pitch:${MAP_OPENING_PREVIEW_CAMERA.pitch}deg`);
    expect(html).toContain("--x:-322px");
    expect(html).toContain("--y:-848px");
    expect(html).toContain("--w:644px");
    expect(html).toContain("--h:1356px");
    // Both themes are named; the stylesheet asks for the one in use only.
    expect(html).toContain("london-light.webp?v=abc");
    expect(html).toContain("london-dark.webp?v=def");
    // A soft copy goes under the picture it was made from, and under no other.
    expect(html.match(/--ground-soft-/g)).toEqual(["--ground-soft-"]);
    expect(html).toMatch(/london-light\.webp\?v=abc[^>]*--ground-soft-light:url\([^)]*base64,SOFT/);
    expect(html).not.toContain("<img");
  });

  it("is left out when the build has no picture for this camera", () => {
    const html = renderToStaticMarkup(createElement(MapOpeningPreview, { discs: [DISC], ground: null }));
    expect(html).not.toContain("mapOpeningGround");
    expect(html).toContain('class="mapOpeningPreview"');
  });

  it("is left out with the discs when the build found no discs", () => {
    expect(renderToStaticMarkup(createElement(MapOpeningPreview, { discs: [], ground: GROUND }))).toBe("");
  });
});
