import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import sharp from "sharp";

import { MAP_OPENING_PREVIEW_CAMERA, sameCameraPose } from "@/lib/mapOpeningPreview";
import { loadMapOpeningPreview } from "@/lib/mapOpeningPreview.server";
import snapshot from "@/lib/mapOpeningSnapshot.json";
import { OG_CACHE_HEADERS, OG_SIZE, Wordmark, OG_BODY_FONT, OG_HEADING_FONT, loadOgFonts } from "@/lib/ogBrand";

const INK = "#0b3931";
const PAPER = "#fffaf4";
const crop = { left: 40, top: 604, width: 360, height: 360 };
const scale = OG_SIZE.height / crop.width;

async function mapImage() {
  const image = await readFile(join(process.cwd(), "public", "landing", "map-opening", "london-light.webp"));
  const png = await sharp(image).extract(crop).resize(OG_SIZE.height).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

async function renderCard() {
  const [lng, lat] = snapshot.camera.center;
  if (lng === undefined || lat === undefined ||
    !sameCameraPose({ ...snapshot.camera, center: [lng, lat] }, MAP_OPENING_PREVIEW_CAMERA)) return null;
  const [streets, discs] = await Promise.all([mapImage(), loadMapOpeningPreview()]);
  const pins: { x: number; y: number; figure: string }[] = [];
  for (const disc of discs) {
    const x = (disc.x - snapshot.ground.x - crop.left) * scale;
    const y = (disc.y - snapshot.ground.y - crop.top) * scale;
    if (x < 72 || x > 558 || y < 72 || y > 514) continue;
    if (pins.some(pin => Math.hypot(x - pin.x, y - pin.y) < 129)) continue;
    pins.push({ x, y, figure: disc.figure });
  }
  if (!pins.length) return null;

  const image = new ImageResponse(
    <div style={{ display: "flex", background: PAPER, color: INK, fontFamily: OG_BODY_FONT, ...OG_SIZE }}>
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: 570, padding: "54px 0 54px 52px" }}>
        <Wordmark ink={INK} scale={1.12} />
        <div style={{ display: "flex", flexDirection: "column", fontFamily: OG_HEADING_FONT, fontSize: 122, fontWeight: 700, letterSpacing: -8, lineHeight: 0.98 }}>
          <span>London</span>
          <span>pub map</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", fontSize: 38, fontWeight: 500, letterSpacing: -1.5 }}>
          <span>Compare pint prices.</span>
          <span>Plan a crawl with friends.</span>
        </div>
      </div>
      <div style={{ display: "flex", width: 630, height: 630, position: "relative" }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- next/og embeds the local basemap */}
        <img src={streets} alt="" width={630} height={630} />
        {pins.map(({ x, y, figure }) => (
          <div key={`${x},${y}`} style={{
            position: "absolute", left: x - 60, top: y - 60, display: "flex", flexDirection: "column",
            alignItems: "center", justifyContent: "center", width: 120, height: 120,
            borderRadius: 60, background: INK, color: PAPER, border: "5px solid white",
            boxShadow: "0 5px 14px rgba(0,0,0,0.18)",
          }}>
            <span style={{ fontSize: 21, fontWeight: 500 }}>from</span>
            <span style={{ fontSize: 34, letterSpacing: -1.5, fontWeight: 700 }}>{figure}</span>
          </div>
        ))}
        <span style={{ position: "absolute", right: 12, bottom: 12, padding: "4px 8px", background: PAPER, fontSize: 16 }}>{snapshot.attribution}</span>
      </div>
    </div>,
    { ...OG_SIZE, fonts: loadOgFonts() },
  );
  return sharp(await image.arrayBuffer()).png({ palette: true, effort: 3 }).toBuffer();
}

// All inputs are shipped with the build. Share one render, never a failed read.
let cached: ReturnType<typeof renderCard> | undefined;

export async function londonMapCard() {
  const pending = cached ??= renderCard();
  const bytes = await pending.catch(() => null);
  if (!bytes) {
    if (cached === pending) cached = undefined;
    return null;
  }
  return new Response(new Uint8Array(bytes), {
    headers: { ...OG_CACHE_HEADERS, "Content-Type": "image/png" },
  });
}
