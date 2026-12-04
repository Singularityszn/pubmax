import { expect, it, vi } from "vitest";
import { SocialImageScreeningError } from "@/lib/socialPostModeration";
import { screenLegacyPhotos } from "../scripts/social/screen-legacy-photos";

it("hides a failed legacy photo and leaves a dry run unchanged", async () => {
  const photos = [{ kind: "primary" as const, id: "one", objectKey: "social/one", sha256: "abc", pending: true, approved: true }];
  const finish = vi.fn().mockResolvedValue(true);
  const deps = {
    list: vi.fn().mockResolvedValue(photos),
    download: vi.fn().mockResolvedValue(Buffer.from("image")),
    check: vi.fn().mockRejectedValue(new SocialImageScreeningError("IMAGE_REFUSED")),
    finish,
  };
  expect(await screenLegacyPhotos(deps, true)).toMatchObject({ failed: 1 });
  expect(finish).not.toHaveBeenCalled();
  expect(await screenLegacyPhotos(deps, false)).toMatchObject({ failed: 1 });
  expect(finish).toHaveBeenCalledWith(photos[0], "hidden");
});

it("does not check or change a photo again after it is marked complete", async () => {
  let pending = true;
  const photo = { kind: "gallery" as const, id: "two", objectKey: "social-extra/two", sha256: "def", pending: true, approved: true };
  const deps = {
    list: async () => [{ ...photo, pending }],
    download: vi.fn().mockResolvedValue(Buffer.from("image")),
    check: vi.fn().mockResolvedValue(undefined),
    finish: vi.fn(async () => { pending = false; return true; }),
  };
  expect(await screenLegacyPhotos(deps, false)).toMatchObject({ checked: 1, published: 1, hidden: 0 });
  expect(await screenLegacyPhotos(deps, false)).toMatchObject({ checked: 0, published: 1, hidden: 0 });
  expect(deps.check).toHaveBeenCalledTimes(1);
});


it("leaves an unavailable check pending for a later run", async () => {
  const photo = { kind: "gallery" as const, id: "three", objectKey: "social-extra/three", sha256: "ghi", pending: true, approved: true };
  const finish = vi.fn();
  const deps = {
    list: async () => [photo],
    download: async () => Buffer.from("image"),
    check: async () => { throw new SocialImageScreeningError("IMAGE_CHECK_UNAVAILABLE"); },
    finish,
  };
  expect(await screenLegacyPhotos(deps, false)).toMatchObject({ checked: 0, errors: [{ id: "three" }] });
  expect(finish).not.toHaveBeenCalled();
});


it("continues after download and check errors and counts later photos", async () => {
  const photos = ["download", "check", "pass", "refused"].map((id) => ({ kind: "primary" as const, id, objectKey: id, sha256: id, pending: true, approved: true }));
  const finish = vi.fn().mockResolvedValue(true);
  const result = await screenLegacyPhotos({
    list: async () => photos,
    download: async (photo) => { if (photo.id === "download") throw new Error("unavailable"); return Buffer.from(photo.id); },
    check: async (bytes) => {
      if (bytes.toString() === "check") throw new Error("check unavailable");
      if (bytes.toString() === "refused") throw new SocialImageScreeningError("IMAGE_REFUSED");
    },
    finish,
  }, false);
  expect(result).toMatchObject({ checked: 2, failed: 1, published: 3, hidden: 1, errors: [{ id: "download" }, { id: "check" }] });
  expect(finish).toHaveBeenCalledTimes(2);
});
