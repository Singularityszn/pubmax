// The fit lands an 8 MB phone photo under the wire limit, and says when it
// cannot. Decoding is faked, because jsdom has no canvas: what is under test is
// the walk down the ladder and what leaves it.

import { describe, expect, it, vi } from "vitest";

import { fitMomentPhoto, type DecodedMomentPhoto } from "@/lib/momentPhotoFit";
import { photoIsCutOff } from "@/lib/photoIsCutOff";
import { UPLOAD_PHOTO_MAX_BYTES } from "@/lib/uploadBodyLimit";

/** The battle test's fixture: a 4032x3024 JPEG of 8,060,438 bytes. */
const EIGHT_MB = 8_060_438;

function fixture(size = EIGHT_MB, name = "mid.jpg"): File {
  return new File([new Uint8Array(size)], name, { type: "image/jpeg", lastModified: 1_700_000_000_000 });
}

/**
 * A fake encoder whose output weighs what a heavy JPEG of that box and quality
 * would: bytes per pixel scaled by quality. At 1.2 bytes a pixel the 2560 rung
 * still weighs over the limit and the 2048 rung sits under it.
 */
const HEAVY_BYTES_PER_PIXEL = 1.2;

function fakeDecoder(natural = { width: 4032, height: 3024 }, bytesPerPixel = HEAVY_BYTES_PER_PIXEL) {
  const draws: Array<{ width: number; height: number; quality: number }> = [];
  const close = vi.fn();
  const decode = async (): Promise<DecodedMomentPhoto> => ({
    ...natural,
    draw: async (box, quality) => {
      draws.push({ ...box, quality });
      const size = Math.round(box.width * box.height * bytesPerPixel * quality);
      return new Blob([new Uint8Array(size)], { type: "image/jpeg" });
    },
    close,
  });
  return { decode, draws, close };
}

describe("fitMomentPhoto", () => {
  it("lands the 8 MB fixture under the wire limit as a JPEG named after it", async () => {
    const deps = fakeDecoder();
    const result = await fitMomentPhoto(fixture(), UPLOAD_PHOTO_MAX_BYTES, deps);
    expect(result.outcome).toBe("fitted");
    if (result.outcome !== "fitted") return;
    expect(result.file.size).toBeLessThanOrEqual(UPLOAD_PHOTO_MAX_BYTES);
    expect(result.file.type).toBe("image/jpeg");
    expect(result.file.name).toBe("mid.jpg");
    expect(result.file.lastModified).toBe(1_700_000_000_000);
    expect(deps.close).toHaveBeenCalledTimes(1);
  });
});

describe("a photo that stops before its end", () => {
  // The JPEG has a whole small preview inside its header, as a phone writes it, and bytes after its end.
  const preview = [0xff, 0xd8, 0xff, 0xda, 0, 2, 7, 0xff, 0xd9];
  const jpeg = [0xff, 0xd8, 0xff, 0xe1, 0, 2 + preview.length, ...preview, 0xff, 0xda, 0, 3, 1, 9, 0xff, 0, 8, 0xff, 0xd0, 7, 6, 0xff, 0xd9];
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 2, 0x49, 0x44, 0x41, 0x54, 5, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 1, 1, 1, 1];
  const webp = [0x52, 0x49, 0x46, 0x46, 14, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20, 2, 0, 0, 0, 5, 5];

  it.each([["JPEG", jpeg], ["PNG", png], ["WebP", webp]] as const)("tells a whole %s from one that is cut off at any point", (_, whole) => {
    expect(photoIsCutOff(Uint8Array.from(whole))).toBe(false);
    expect(photoIsCutOff(Uint8Array.from([...whole, 0, 0xff, 1]))).toBe(false);
    for (let end = 14; end < whole.length; end += 1) expect([end, photoIsCutOff(Uint8Array.from(whole.slice(0, end)))]).toEqual([end, true]);
  });
});
