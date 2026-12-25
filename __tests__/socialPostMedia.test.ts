import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  prepareSocialPhoto,
  purgeClaimedSocialPhotoRows,
} from "@/lib/socialPostMedia.server";

async function imageFile(
  format: "jpeg" | "png" | "webp" = "png",
  width = 1_600,
  height = 800,
): Promise<File> {
  const pipeline = sharp({
    create: { width, height, channels: 3, background: "#7d2838" },
  });
  const bytes = await pipeline[format]().toBuffer();
  return new File([bytes], `night.${format === "jpeg" ? "jpg" : format}`, {
    type: `image/${format}`,
  });
}

describe("Social post private photo processing", () => {
  it("normalises one photo to bounded metadata-free JPEG and hashes final bytes", async () => {
    const prepared = await prepareSocialPhoto(await imageFile());
    const metadata = await sharp(prepared.bytes).metadata();

    expect(prepared).toMatchObject({
      contentType: "image/jpeg",
      width: 1_200,
      height: 600,
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(metadata.format).toBe("jpeg");
    expect(metadata.exif).toBeUndefined();
    expect(metadata.icc).toBeUndefined();
    expect(prepared.byteSize).toBe(prepared.bytes.byteLength);
  });

  it("rejects mismatched magic bytes and excessive decoded pixels", async () => {
    const png = await imageFile("png", 40, 40);
    const mismatch = new File([await png.arrayBuffer()], "fake.jpg", {
      type: "image/jpeg",
    });
    await expect(prepareSocialPhoto(mismatch)).rejects.toMatchObject({
      code: "INVALID_TYPE",
    });

    await expect(prepareSocialPhoto(await imageFile("jpeg", 5_000, 5_000)))
      .rejects.toMatchObject({ code: "INVALID_DIMENSIONS" });
  });

  it("retries catalog deletion safely after object deletion succeeds", async () => {
    const removed: string[][] = [];
    let attempts = 0;
    const rows = [{
      mediaId: "media-a",
      generation: "generation-a",
      objectKey: "social/media-a/generation-a/image.jpg",
      cleanupToken: "token-a",
    }];
    const run = () => purgeClaimedSocialPhotoRows(rows, async (key) => { removed.push([key]); }, async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("database unavailable");
      return true;
    });
    await expect(run()).rejects.toThrow("database unavailable");
    await expect(run()).resolves.toBe(1);
    expect(removed).toEqual([
      ["social/media-a/generation-a/image.jpg"],
      ["social/media-a/generation-a/image.jpg"],
    ]);
  });
});
