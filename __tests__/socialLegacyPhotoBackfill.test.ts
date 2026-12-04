import { expect, it, vi } from "vitest";
import { SocialImageScreeningError } from "@/lib/socialPostModeration";
import { screenLegacyPhotos } from "../scripts/social/screen-legacy-photos";

it("hides a failed legacy photo and leaves a dry run unchanged", async () => {
  const photos = [{ kind: "primary" as const, id: "one", objectKey: "social/one", sha256: "abc" }];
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
  const photo = { kind: "gallery" as const, id: "two", objectKey: "social-extra/two", sha256: "def" };
  const deps = {
    list: async () => pending ? [photo] : [],
    download: vi.fn().mockResolvedValue(Buffer.from("image")),
    check: vi.fn().mockResolvedValue(undefined),
    finish: vi.fn(async () => { pending = false; return true; }),
  };
  expect(await screenLegacyPhotos(deps, false)).toMatchObject({ checked: 1, published: 1, hidden: 0 });
  expect(await screenLegacyPhotos(deps, false)).toMatchObject({ checked: 0, published: 0, hidden: 0 });
  expect(deps.check).toHaveBeenCalledTimes(1);
});


it("leaves an unavailable check pending for a later run", async () => {
  const photo = { kind: "gallery" as const, id: "three", objectKey: "social-extra/three", sha256: "ghi" };
  const finish = vi.fn();
  const deps = {
    list: async () => [photo],
    download: async () => Buffer.from("image"),
    check: async () => { throw new SocialImageScreeningError("IMAGE_CHECK_UNAVAILABLE"); },
    finish,
  };
  await expect(screenLegacyPhotos(deps, false)).rejects.toMatchObject({ code: "IMAGE_CHECK_UNAVAILABLE" });
  expect(finish).not.toHaveBeenCalled();
});
