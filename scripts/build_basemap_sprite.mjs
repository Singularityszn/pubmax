// Cut the basemap's sprite sheet down to the icons our two styles draw.
//
// OpenFreeMap serves one sheet of 264 icons, 117 KB on a phone. Its dark and
// positron styles name only these on a map of the UK. Run it again if
// lib/mapBasemapStyles.ts moves to another style:
//   node scripts/build_basemap_sprite.mjs
// and put the version it prints in lib/mapBasemapTaste.ts.
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import sharp from "sharp";

const SOURCE = "https://tiles.openfreemap.org/sprites/ofm_f384/ofm";
const TARGET = "public/map-icons/basemap";
const ICONS = ["oneway", "circle_11_black", "airport_11", "road_1", "road_2", "road_3", "road_4", "road_5", "road_6"];

async function read(url, kind) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return kind === "json" ? response.json() : Buffer.from(await response.arrayBuffer());
}

const version = createHash("sha256");
await mkdir("public/map-icons", { recursive: true });
for (const ratio of ["", "@2x"]) {
  const index = await read(`${SOURCE}${ratio}.json`, "json");
  const sheet = await read(`${SOURCE}${ratio}.png`, "png");
  const cut = {};
  const layers = [];
  let x = 0;
  let height = 0;
  for (const name of ICONS) {
    const icon = index[name];
    if (!icon) throw new Error(`The source sheet has no ${name}`);
    const area = { left: icon.x, top: icon.y, width: icon.width, height: icon.height };
    layers.push({ input: await sharp(sheet).extract(area).png().toBuffer(), left: x, top: 0 });
    cut[name] = { ...icon, x, y: 0 };
    // Two clear pixels keep one icon's edge out of the next.
    x += icon.width + 2;
    height = Math.max(height, icon.height);
  }
  const png = await sharp({ create: { width: x, height, channels: 4, background: "#0000" } })
    .composite(layers).png({ compressionLevel: 9, palette: true }).toBuffer();
  const json = JSON.stringify(cut);
  await writeFile(`${TARGET}${ratio}.png`, png);
  await writeFile(`${TARGET}${ratio}.json`, json);
  version.update(png).update(json);
  console.log(`${TARGET}${ratio}: ${png.length} bytes`);
}
console.log(`BASEMAP_SPRITE version: ${version.digest("hex").slice(0, 12)}`);
