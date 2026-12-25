import { statSync } from "node:fs";
import { join } from "node:path";

import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  LONDON_COLLAGE_PHOTOS,
  LONDON_COLLAGE_WIDTHS,
  londonCollageSrc,
} from "@/lib/landingLondonCollage";

const root = process.cwd();

describe("founder collage assets are stripped and within budget", () => {
  it("keeps the phone file under the landing weight budget with no EXIF", async () => {
    for (const photo of LONDON_COLLAGE_PHOTOS) {
      const file = join(
        root,
        "public",
        londonCollageSrc(photo, LONDON_COLLAGE_WIDTHS[0], "avif").replace(/^\//, ""),
      );
      expect(statSync(file).size, `${photo.id} narrow AVIF`).toBeLessThan(150_000);
      const meta = await sharp(file).metadata();
      expect(meta.exif == null || meta.exif.length === 0, `${photo.id} EXIF`).toBe(true);
    }
  });
});
