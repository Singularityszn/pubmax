import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  STORE_LISTING_FIELDS,
  STORE_LISTING_LIMITS,
  storeListingFieldFits,
  type StoreListingField,
} from "@/lib/storeListing";

// Contract for the store visual identity masters (issue #440), re-branded to the
// Wave C icon identity (#520/#523): a clean WHITE tile with the coral
// double-struck X, no text, no ember. Hexes never drift from the OG brand kit;
// geometry never drifts from the canonical 64-grid double-struck X polygons
// (components/brand/PubmaxxMark.tsx MARK_GEOMETRY, the same numbers
// scripts/gen-brand-assets.mjs and scripts/gen-native-app-icons.mjs stamp).
// These are the masters scripts/gen-store-assets.mjs renders the whole store PNG
// set from, so a drift here ships to both stores.

const DIR = join(process.cwd(), "public", "store-assets");

// The canonical double-struck X polygons, verbatim from MARK_GEOMETRY: the thick
// descending stroke, the two thin ascending strokes, and the simplified single
// ascending stroke (`slashSimple`) for the small-optics tier.

// The retired Clink arms — these MUST NOT appear on any master any more.

// Masters that draw the X at all (they all carry the thick descending stroke).

// Masters that draw the full double-struck X (both thin ascending strokes).
// icon-square-small is EXCLUDED — it takes the small-optics single-slash cut.

// White-tile masters (the icon field flips from the retired ink to pure white).
// The splash is deliberately EXCLUDED — splashes keep the ink field per #523.

// ---------------------------------------------------------------------------
// The listing itself: the copy and the screenshots the owner uploads beside
// these masters. Both stores enforce hard limits at paste time rather than at
// review, so a field that is one character over is discovered by the owner, on
// the day, in the form.
// ---------------------------------------------------------------------------

const SCREENSHOTS = join(process.cwd(), "public", "store-assets", "screenshots");

/**
 * A PNG's real dimensions, read from the IHDR chunk. A file NAMED for a size
 * proves nothing; these are the pixels each store measures on upload.
 */
function pngSize(path: string): { width: number; height: number } {
  const header = readFileSync(path).subarray(0, 33);
  expect(header.subarray(1, 4).toString("ascii"), path).toBe("PNG");
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
}

type ShotManifest = {
  width: number;
  height: number;
  shots: Array<{ file: string; route: string; caption: string }>;
};

/** What each store measures on upload, and what the generator renders at. */
const REQUIRED_SIZES = [
  { key: "ios-6.7", width: 1290, height: 2796 },
  { key: "ios-6.5", width: 1242, height: 2688 },
  { key: "play-phone", width: 1080, height: 1920 },
] as const;

/** Google Play takes at least two phone screenshots and at most eight. */
const PLAY_MIN_SHOTS = 2;
const PLAY_MAX_SHOTS = 8;

describe("store listing copy", () => {
  it("fits every field into the form that will accept it", () => {
    // Walking the record rather than listing fields by hand: a field added to
    // lib/storeListing.ts without a limit cannot slip past unchecked.
    for (const field of Object.keys(STORE_LISTING_FIELDS) as StoreListingField[]) {
      const value = STORE_LISTING_FIELDS[field];
      expect(value.length, `${field} is ${value.length} chars`).toBeLessThanOrEqual(
        STORE_LISTING_LIMITS[field],
      );
      expect(storeListingFieldFits(field), field).toBe(true);
      expect(value.trim(), field).not.toBe("");
    }
  });

  it("measures the keyword field in bytes, which is what Apple counts", () => {
    // Characters and bytes are the same number for this English field and
    // would silently stop being the same in a localisation.
    expect(Buffer.byteLength(STORE_LISTING_FIELDS.keywords, "utf8")).toBeLessThanOrEqual(
      STORE_LISTING_LIMITS.keywords,
    );
  });
});

describe("store screenshots", () => {
  it("ships every size both stores require, at its real pixel size", () => {
    for (const size of REQUIRED_SIZES) {
      const manifest = JSON.parse(
        readFileSync(join(SCREENSHOTS, size.key, "manifest.json"), "utf8"),
      ) as ShotManifest;
      expect(manifest.width, size.key).toBe(size.width);
      expect(manifest.height, size.key).toBe(size.height);

      for (const shot of manifest.shots) {
        // Rendered at the target size, never upscaled from a 430-wide frame.
        expect(pngSize(join(SCREENSHOTS, size.key, shot.file)), shot.file).toEqual({
          width: size.width,
          height: size.height,
        });
      }
    }
  });

  it("stays inside Google Play's count, which is the narrower of the two", () => {
    const manifest = JSON.parse(
      readFileSync(join(SCREENSHOTS, "play-phone", "manifest.json"), "utf8"),
    ) as ShotManifest;
    expect(manifest.shots.length).toBeGreaterThanOrEqual(PLAY_MIN_SHOTS);
    expect(manifest.shots.length).toBeLessThanOrEqual(PLAY_MAX_SHOTS);
  });
});

describe("the Play feature graphic, the one store asset that carries words", () => {
  const FEATURE = join(DIR, "png", "play", "feature-graphic-1024x500.png");

  it("is the exact canvas Play measures on upload", () => {
    // A listing without one cannot be published at all, and Play rejects
    // anything but this size outright.
    expect(pngSize(FEATURE)).toEqual({ width: 1024, height: 500 });
  });

  it("ships opaque, because Play refuses an alpha channel here", () => {
    // IHDR byte 25 is the colour type: 2 is truecolour, 6 is truecolour+alpha.
    const header = readFileSync(FEATURE).subarray(0, 33);
    expect(header.readUInt8(25)).toBe(2);
  });
});
