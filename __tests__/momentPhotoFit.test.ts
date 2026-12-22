// The fit lands an 8 MB phone photo under the wire limit, and says when it
// cannot. Decoding is faked, because jsdom has no canvas: what is under test is
// the walk down the ladder and what leaves it.

import { describe, expect, it, vi } from "vitest";

import { fitMomentPhoto, type DecodedMomentPhoto } from "@/lib/momentPhotoFit";
import { MOMENT_FIT_LONG_EDGES, MOMENT_FIT_QUALITIES, planMomentFitAttempts } from "@/lib/momentPhotoIntake";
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

  it("takes the first rung that fits, so no more is thrown away than has to be", async () => {
    const deps = fakeDecoder();
    const result = await fitMomentPhoto(fixture(), UPLOAD_PHOTO_MAX_BYTES, deps);
    if (result.outcome !== "fitted") throw new Error(result.outcome);
    const plan = planMomentFitAttempts({ width: 4032, height: 3024 });
    expect(deps.draws).toHaveLength(result.attempts);
    expect(result.attempt).toEqual(plan[result.attempts - 1]);
    // Every earlier rung really was too heavy.
    for (const draw of deps.draws.slice(0, -1)) {
      expect(Math.round(draw.width * draw.height * HEAVY_BYTES_PER_PIXEL * draw.quality)).toBeGreaterThan(UPLOAD_PHOTO_MAX_BYTES);
    }
    // The rung it stopped on keeps the top edge and gives up quality first,
    // which is the ladder's order: pixels are what a screen shows.
    expect(result.attempt.longEdge).toBe(MOMENT_FIT_LONG_EDGES[0]);
    expect(result.attempt.quality).toBe(MOMENT_FIT_QUALITIES[2]);
  });

  it.each([[4032, 3024, 2048, 1536], [3024, 4032, 1536, 2048]])(
    "caps message preparation at 2048 for %ix%i", async (width, height, expectedWidth, expectedHeight) => {
      const deps = fakeDecoder({ width, height }, 0.1);
      const result = await fitMomentPhoto(fixture(), UPLOAD_PHOTO_MAX_BYTES, deps, 2048);
      expect(result).toMatchObject({ outcome: "fitted", width: expectedWidth, height: expectedHeight });
      expect(deps.draws[0]).toEqual({ width: expectedWidth, height: expectedHeight, quality: 0.86 });
    },
  );

  it("says unreadable when the browser cannot decode the file, and draws nothing", async () => {
    const decode = vi.fn(async () => null);
    expect(await fitMomentPhoto(fixture(), UPLOAD_PHOTO_MAX_BYTES, { decode })).toEqual({ outcome: "unreadable" });
    const throwing = vi.fn(async () => { throw new Error("no decoder"); });
    expect(await fitMomentPhoto(fixture(), UPLOAD_PHOTO_MAX_BYTES, { decode: throwing })).toEqual({ outcome: "unreadable" });
  });

  it("says too-large when even the floor of the ladder weighs too much", async () => {
    // Twenty bytes a pixel is no JPEG; it proves the honest exit exists.
    const deps = fakeDecoder({ width: 4032, height: 3024 }, 20);
    const result = await fitMomentPhoto(fixture(), UPLOAD_PHOTO_MAX_BYTES, deps);
    expect(result).toEqual({ outcome: "too-large" });
    expect(deps.draws).toHaveLength(planMomentFitAttempts({ width: 4032, height: 3024 }).length);
    expect(deps.close).toHaveBeenCalledTimes(1);
  });

  it("skips a rung the encoder refused rather than giving up", async () => {
    const deps = fakeDecoder();
    let calls = 0;
    const flaky = {
      decode: async () => {
        const decoded = await deps.decode();
        return {
          ...decoded,
          draw: async (box: { width: number; height: number }, quality: number) => {
            calls += 1;
            if (calls === 1) throw new Error("encoder hiccup");
            return decoded.draw(box, quality);
          },
        };
      },
    };
    const result = await fitMomentPhoto(fixture(), UPLOAD_PHOTO_MAX_BYTES, flaky);
    expect(result.outcome).toBe("fitted");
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

  it("does not send the part that a browser still opens", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 4032, height: 3024, close: () => {} })));
    const cut = new File([Uint8Array.from(jpeg.slice(0, -2))], "bill.jpg", { type: "image/jpeg" });
    expect(await fitMomentPhoto(cut)).toEqual({ outcome: "unreadable" });
    vi.unstubAllGlobals();
  });
});
