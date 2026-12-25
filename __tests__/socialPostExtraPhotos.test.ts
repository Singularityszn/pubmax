import { describe, expect, it } from "vitest";

import { createMemorySocialPostExtraPhotoStore } from "@/lib/socialPostExtraPhotoStore";

const prepared = {
  bytes: Buffer.from("jpeg-bytes"),
  contentType: "image/jpeg" as const,
  width: 800,
  height: 1000,
  byteSize: 10,
  sha256: "a".repeat(64),
};

describe("memory Social extra photo store", () => {
  it("shows an attached photo and only allows one per slot", async () => {
    const store = createMemorySocialPostExtraPhotoStore();
    const alice = { profileId: "alice" };
    const bob = { profileId: "bob" };
    const photo = await store.attach(alice, "post-1", 2, prepared, "The snug");
    expect(photo).toMatchObject({ slot: 2, altText: "The snug", moderationState: "approved" });
    await expect(store.attach(alice, "post-1", 2, prepared, "Again")).rejects.toThrow(/already filled/);
    await expect(store.attach(bob, "post-1", 3, prepared, "Not mine")).rejects.toThrow(/not found/);

    expect((await store.forPosts(["post-1"], bob)).get("post-1")).toHaveLength(1);
    expect(await store.read(bob, photo.mediaId)).toMatchObject({ contentType: "image/jpeg" });
  });
});
