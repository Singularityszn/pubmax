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
  expect(await screenLegacyPhotos(deps, false)).toMatchObject({ checked: 1, changed: 1 });
  expect(await screenLegacyPhotos(deps, false)).toMatchObject({ checked: 0, changed: 0 });
  expect(deps.check).toHaveBeenCalledTimes(1);
});
