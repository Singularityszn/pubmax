import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fitMomentPhoto = vi.hoisted(() => vi.fn());
vi.mock("@/lib/momentPhotoFit", () => ({ fitMomentPhoto }));

import { attachPhotos } from "@/lib/attachPhotos";
import { jpegFile } from "@/__tests__/helpers/jpegFile";

const LATITUDE = { GPSLatitudeRef: "N", GPSLatitude: "51/1 30/1 49/1" };

/** A sideways picture with a location, as a phone writes it. */
function phonePhoto(format: "jpeg" | "png" | "webp", orientation: number): Promise<Buffer> {
  return sharp({ create: { width: 40, height: 20, channels: 3, background: "#c33" } })
    .composite([{ input: { create: { width: 10, height: 20, channels: 3, background: "#33c" } }, left: 0, top: 0 }])
    .withExif({ IFD0: { Make: "Phone" }, IFD3: LATITUDE })
    .withMetadata({ orientation })
    .toFormat(format)
    .toBuffer();
}

async function sent(bytes: Uint8Array, type: string): Promise<File> {
  const form = new FormData();
  await attachPhotos(form, { photo: new File([new Uint8Array(bytes)], "night", { type }) });
  return form.get("photo") as File;
}

describe("a photo that leaves the phone", () => {
  beforeEach(() => fitMomentPhoto.mockReset());

  it.each([1, 3, 6, 8])("has no location, the same pixels and the same turn (%i)", async (orientation) => {
    const original = await phonePhoto("jpeg", orientation);
    expect(original.includes("Phone")).toBe(true);

    const out = Buffer.from(await (await sent(original, "image/jpeg")).arrayBuffer());

    expect(out.includes("Phone")).toBe(false);
    expect((await sharp(out).metadata()).orientation ?? 1).toBe(orientation);
    expect(await sharp(out).rotate().raw().toBuffer()).toEqual(await sharp(original).rotate().raw().toBuffer());
    expect(fitMomentPhoto).not.toHaveBeenCalled();
  });

  it.each([1, 6])("keeps its Display P3 colours (%i)", async (orientation) => {
    const original = await sharp(await phonePhoto("jpeg", orientation)).keepExif().withIccProfile("p3").jpeg().toBuffer();
    const out = Buffer.from(await (await sent(original, "image/jpeg")).arrayBuffer());
    expect((await sharp(out).metadata()).icc).toEqual((await sharp(original).metadata()).icc);
    expect(out.includes("Phone")).toBe(false);
  });

  it.each(["png", "webp"] as const)("is redrawn when it is a turned %s, which cannot keep its turn", async (format) => {
    fitMomentPhoto.mockResolvedValue({ outcome: "fitted", file: jpegFile("redrawn.jpg") });
    expect((await sent(await phonePhoto(format, 6), `image/${format}`)).name).toBe("redrawn.jpg");
    expect((await sent(await phonePhoto(format, 1), `image/${format}`)).name).toBe("night");
  });
});
