import { describe, expect, it } from "vitest";

import {
  createMemorySocialPostStore,
  socialPostStore,
  supabaseSocialPostStore,
  type SocialPostActor,
} from "@/lib/socialPostStore";
import { socialPostConsentStore } from "@/lib/socialPostConsentStore";
import { setSocialMemoryBlock } from "@/lib/socialBlockMemory";
import { mergedEditFields } from "@/lib/socialPostWriteRules";
import { profileStore } from "@/lib/profileStore";
import { validateSocialPostCreate } from "@/lib/socialPosts";
import { defined } from "@/__tests__/helpers/defined";

const alice: SocialPostActor = { accountId: "account-a", profileId: "profile-a", handle: "alice" };
const bob: SocialPostActor = { accountId: "account-b", profileId: "profile-b", handle: "bob" };
const carol: SocialPostActor = { accountId: "account-c", profileId: "profile-c", handle: "carol" };

function fields(overrides: Record<string, unknown> = {}) {
  const result = validateSocialPostCreate({
    kind: "standard",
    visibility: "public",
    body: "A post",
    area: "camden",
    hashtags: [],
    commentPolicy: "open",
    ...overrides,
  });
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

describe("Social post store visibility and feeds", () => {
  it("counts only memories visible and attributable to each viewer", async () => {
    const store = createMemorySocialPostStore();
    const publicPost = await store.create(alice, fields({ visibility: "public" }));
    const friendsPost = await store.create(alice, fields({ visibility: "friends" }));
    const privatePost = await store.create(alice, fields({ visibility: "private" }));
    await store.create(alice, fields({ visibility: "public", nameHidden: true }));
    expect(await store.approvedMemoryDates(alice.profileId, "other")).toEqual([publicPost.createdAt]);
    expect(await store.approvedMemoryDates(alice.profileId, "mutual")).toEqual([publicPost.createdAt, friendsPost.createdAt]);
    expect(await store.approvedMemoryDates(alice.profileId, "self")).toHaveLength(4);
    expect(privatePost.visibility).toBe("private");
  });

  it("dates an author's memories when they publish and removes them when deleted", async () => {
    const store = createMemorySocialPostStore();
    const post = await store.create(alice, fields());
    await store.create(alice, fields({ kind: "feature_request" }));
    const otherPost = await store.create(bob, fields({ body: "Another post" }));
    expect(await store.approvedMemoryDates(alice.profileId)).toEqual([post.createdAt]);
    expect(await store.approvedMemoryDates(bob.profileId)).toEqual([otherPost.createdAt]);
    expect(await store.remove(post.id, alice, 0, "remove-memory-1234")).toBe(true);
    expect(await store.approvedMemoryDates(alice.profileId)).toEqual([]);
  });

  it("preserves legacy dual media on edits but refuses a new photo beside a video", async () => {
    const post = await createMemorySocialPostStore().create(alice, fields());
    const photo = { mediaId: "legacy-photo", altText: "A pub" };
    const legacy = { ...post, authorProfileId: alice.profileId, authorHandle: alice.handle,
      status: "visible" as const, moderatedAt: null, hasVideo: true, photo };
    expect(mergedEditFields(legacy, { body: "", visibility: "private" }, undefined))
      .toMatchObject({ body: "", visibility: "private", photo });
    expect(mergedEditFields(legacy, {}, { existingPhotoAltText: "The bar" }).photo)
      .toEqual({ ...photo, altText: "The bar" });
    expect(() => mergedEditFields(legacy, { photo: { ...photo, mediaId: "new-photo" } }, undefined))
      .toThrow("Choose photos or one video.");
    expect(() => mergedEditFields({ ...legacy, photo: null }, { photo }, undefined))
      .toThrow("Choose photos or one video.");
  });

  it("fences keyless removal by mutation version and request key, then removes the post", async () => {
    const store = createMemorySocialPostStore();
    const first = await store.create(alice, fields({ body: "First" }));
    const second = await store.create(alice, fields({ body: "Second" }));
    await expect(store.remove(first.id, alice, 9, "remove-key-123456")).resolves.toBe(false);
    await expect(store.remove(first.id, alice, 0, "remove-key-123456")).resolves.toBe(true);
    await expect(store.remove(second.id, alice, 0, "remove-key-123456"))
      .rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    await expect(store.read(first.id, alice)).resolves.toBeNull();
    await expect(store.read(second.id, bob)).resolves.toMatchObject({ id: second.id });
  });

  it("publishes text and edits without waiting for screening", async () => {
    const store = createMemorySocialPostStore();
    const post = await store.create(alice, fields({ hashtags: ["#Camden", "Night_Out"] }));

    await expect(store.read(post.id, bob)).resolves.toMatchObject({ id: post.id, body: "A post" });
    await store.edit(post.id, alice, post.mutationVersion, { body: "Edited" }, true);
    await expect(store.read(post.id, bob)).resolves.toMatchObject({ id: post.id, body: "Edited" });
  });




  it("applies public, mutual-friend, private, hidden, and removed gates on direct reads", async () => {
    const store = createMemorySocialPostStore({
      relationships: async (viewer) => viewer.profileId === bob.profileId
        ? { followingProfileIds: new Set([alice.profileId]), mutualProfileIds: new Set([alice.profileId]) }
        : { followingProfileIds: new Set(), mutualProfileIds: new Set() },
    });
    const friendPost = await store.create(alice, fields({ visibility: "friends", venueId: "venue-1" }));
    const privatePost = await store.create(alice, fields({ visibility: "private" }));

    await expect(store.read(friendPost.id, bob)).resolves.toMatchObject({ venueId: "venue-1" });
    await expect(store.read(friendPost.id, carol)).resolves.toBeNull();
    await expect(store.read(privatePost.id, bob)).resolves.toBeNull();
    await expect(store.read(privatePost.id, alice)).resolves.not.toBeNull();
    await store.remove(friendPost.id, alice, friendPost.mutationVersion, "remove-test-key-1234");
    await expect(store.read(friendPost.id, alice)).resolves.toBeNull();
  });

  it("projects a public Venue to author and current mutual friends but not strangers or blocked readers", async () => {
    const store = createMemorySocialPostStore({
      relationships: async (viewer) => viewer.profileId === bob.profileId
        ? {
            followingProfileIds: new Set([alice.profileId]),
            mutualProfileIds: new Set([alice.profileId]),
            blockedProfileIds: new Set<string>(),
          }
        : viewer.profileId === carol.profileId
          ? {
              followingProfileIds: new Set([alice.profileId]),
              mutualProfileIds: new Set([alice.profileId]),
              blockedProfileIds: new Set([alice.profileId]),
            }
          : {
              followingProfileIds: new Set<string>(),
              mutualProfileIds: new Set<string>(),
              blockedProfileIds: new Set<string>(),
            },
    });
    const post = await store.create(alice, fields({ visibility: "public", venueId: "venue-1" }));

    await expect(store.read(post.id, alice)).resolves.toMatchObject({
      venueId: "venue-1",
      venueProjected: true,
    });
    await expect(store.read(post.id, bob)).resolves.toMatchObject({
      venueId: "venue-1",
      venueProjected: true,
    });
    await expect(store.read(post.id, carol)).resolves.toBeNull();

    const strangerStore = createMemorySocialPostStore({
      relationships: async () => ({
        followingProfileIds: new Set<string>(),
        mutualProfileIds: new Set<string>(),
        blockedProfileIds: new Set<string>(),
      }),
    });
    const strangerPost = await strangerStore.create(alice, fields({ visibility: "public", venueId: "venue-1" }));
    await expect(strangerStore.read(strangerPost.id, carol)).resolves.toMatchObject({
      venueId: null,
      venueProjected: false,
    });
  });

  it("includes a follower’s public post once without granting friends or venue access", async () => {
    const store = createMemorySocialPostStore({
      relationships: async () => ({
        followingProfileIds: new Set<string>(), followerProfileIds: new Set([alice.profileId]), mutualProfileIds: new Set<string>(),
      }),
    });
    await store.create(alice, fields({ visibility: "public", venueId: "venue-1", body: "Public note" }));
    await store.create(alice, fields({ visibility: "friends", body: "Mutuals only" }));
    await store.create(alice, fields({ visibility: "private", body: "Private note" }));
    await store.create(carol, fields({ visibility: "public", body: "No relationship" }));
    const { posts } = await store.feed(bob, { lane: "following", limit: 10 });
    expect(posts.map(post => [post.body, post.venueId])).toEqual([["Public note", null]]);
  });

  it("returns discover, nearby, and following lanes newest-first with scoped cursors", async () => {
    let tick = Date.parse("2026-08-05T18:00:00.000Z");
    const store = createMemorySocialPostStore({
      now: () => new Date(tick += 1_000),
      relationships: async (viewer) => viewer.profileId === bob.profileId
        ? { followingProfileIds: new Set([alice.profileId]), mutualProfileIds: new Set([alice.profileId]) }
        : { followingProfileIds: new Set(), mutualProfileIds: new Set() },
    });
    await store.create(alice, fields({ body: "older public", area: "camden" }));
    await store.create(alice, fields({ body: "newer friends", visibility: "friends", area: "camden" }));
    await store.create(carol, fields({ body: "newest public", area: "shoreditch" }));
    await store.create(bob, fields({ body: "viewer's private", visibility: "private", area: "camden" }));

    const discover = await store.feed(bob, { lane: "discover", limit: 1 });
    expect(discover.posts.map((post) => post.body)).toEqual(["newest public"]);
    expect(discover.nextCursor).toEqual(expect.any(String));
    expect(discover.scannedThrough).toEqual({ id: discover.posts[0]!.id, createdAt: discover.posts[0]!.createdAt });
    const cursorParts = discover.nextCursor!.split(".");
    expect(cursorParts).toHaveLength(2);
    expect(JSON.parse(Buffer.from(defined(cursorParts[0]), "base64url").toString("utf8")))
      .not.toHaveProperty("viewer");
    const page2 = await store.feed(bob, { lane: "discover", limit: 1, cursor: discover.nextCursor });
    expect(page2.posts.map((post) => post.body)).toEqual(["older public"]);
    expect(page2.scannedThrough).toEqual({ id: page2.posts[0]!.id, createdAt: page2.posts[0]!.createdAt });
    await expect(store.feed(carol, { lane: "discover", limit: 1, cursor: discover.nextCursor }))
      .rejects.toMatchObject({ code: "INVALID_CURSOR" });

    expect((await store.feed(bob, { lane: "nearby", area: "camden", limit: 20 })).posts
      .map((post) => post.body)).toEqual(["older public"]);
    expect((await store.feed(bob, { lane: "following", limit: 20 })).posts
      .map((post) => post.body)).toEqual(["newer friends", "older public"]);
  });

  it("drops a muted author from the muter's three lanes and nowhere else", async () => {
    let tick = Date.parse("2026-08-05T18:00:00.000Z");
    const store = createMemorySocialPostStore({
      now: () => new Date(tick += 1_000),
      relationships: async (viewer) => viewer.profileId === bob.profileId
        ? {
            followingProfileIds: new Set([alice.profileId]),
            mutualProfileIds: new Set([alice.profileId]),
            mutedProfileIds: new Set([alice.profileId]),
          }
        : { followingProfileIds: new Set([bob.profileId]), mutualProfileIds: new Set([bob.profileId]) },
    });
    const muted = await store.create(alice, fields({ body: "alice public" }));
    await store.create(carol, fields({ body: "carol public" }));
    await store.create(bob, fields({ body: "bob public" }));

    const bodies = async (viewer: SocialPostActor, lane: "following" | "nearby" | "discover") =>
      (await store.feed(viewer, lane === "nearby" ? { lane, area: "camden" } : { lane })).posts.map((post) => post.body);
    expect(await bodies(bob, "following")).toEqual([]);
    expect(await bodies(bob, "nearby")).toEqual(["bob public", "carol public"]);
    expect(await bodies(bob, "discover")).toEqual(["bob public", "carol public"]);
    // One-way: the muted author still reads the muter, and a direct read is not a lane.
    expect(await bodies(alice, "following")).toEqual(["bob public"]);
    await expect(store.read(muted.id, bob)).resolves.toMatchObject({ id: muted.id });
  });

  it("uses mutation_version compare-and-swap for every reader-visible edit and publishes content edits immediately", async () => {
    const store = createMemorySocialPostStore();
    const post = await store.create(alice, fields());
    const visibilityEdit = await store.edit(post.id, alice, 0, { visibility: "friends" }, false);

    expect(visibilityEdit).toMatchObject({
      visibility: "friends",
      revision: 0,
      mutationVersion: 1,
      moderationState: "approved",
      editedAt: null,
    });
    await expect(store.edit(post.id, alice, 0, { area: "shoreditch" }, false))
      .rejects.toMatchObject({ code: "EDIT_CONFLICT" });

    const edited = await store.edit(post.id, alice, 1, { body: "Changed" }, true);

    expect(edited).toMatchObject({ body: "Changed", revision: 1, mutationVersion: 2, moderationState: "approved" });
    expect(JSON.stringify(edited)).not.toContain(alice.accountId);
    await expect(store.read(post.id, bob)).resolves.toBeNull();
  });

  it("does not mark an unchanged content value as an edit", async () => {
    const store = createMemorySocialPostStore();
    const post = await store.create(alice, fields({ body: "Same words" }));

    const unchanged = await store.edit(post.id, alice, 0, { body: "Same words" }, true);
    expect(unchanged).toMatchObject({
      revision: 0,
      mutationVersion: 0,
      editedAt: null,
      moderationState: "approved",
    });
    await expect(store.read(post.id, bob)).resolves.not.toBeNull();
  });

  it("edits an existing photo description through CAS", async () => {
    const store = createMemorySocialPostStore();
    const post = await store.create(alice, {
      ...fields(),
      photo: { mediaId: "11111111-1111-4111-8111-111111111111", altText: "Old description" },
    });
    const edited = await store.edit(post.id, alice, 0, {}, true, { existingPhotoAltText: "Corrected description" });
    expect(edited).toMatchObject({ photo: { altText: "Corrected description" }, revision: 1, mutationVersion: 1, moderationState: "approved" });
  });


});

describe("Social post backend selection", () => {
  it("selects the fail-closed durable store in deployed production without keys", () => {
    const previousVercel = process.env.VERCEL_ENV;
    const previousUrl = process.env.SUPABASE_URL;
    const previousKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    process.env.VERCEL_ENV = "production";
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
      expect(socialPostStore()).toBe(supabaseSocialPostStore);
    } finally {
      if (previousVercel === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = previousVercel;
      if (previousUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = previousUrl;
      if (previousKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = previousKey;
    }
  });
});

describe("Social post owner list (the account export's read)", () => {
  it("lists only the owner's own posts, newest first, whatever their visibility", async () => {
    let tick = 0;
    const store = createMemorySocialPostStore({ now: () => new Date(Date.UTC(2026, 8, 1, 12, tick++)) });
    const first = await store.create(alice, fields({ body: "First", visibility: "private" }));
    await store.create(bob, fields({ body: "Bob's" }));
    const third = await store.create(alice, fields({ body: "Third", visibility: "friends" }));

    const mine = await store.listOwned(alice, 10);
    expect(mine.map((post) => post.id)).toEqual([third.id, first.id]);
    expect(mine.map((post) => post.visibility)).toEqual(["friends", "private"]);
    expect(await store.listOwned(carol, 10)).toEqual([]);
  });

  it("honours the limit and leaves out a post the author removed", async () => {
    let tick = 0;
    const store = createMemorySocialPostStore({ now: () => new Date(Date.UTC(2026, 8, 1, 12, tick++)) });
    const first = await store.create(alice, fields({ body: "First" }));
    const second = await store.create(alice, fields({ body: "Second" }));
    await store.create(alice, fields({ body: "Third" }));

    expect(await store.listOwned(alice, 2)).toHaveLength(2);
    await store.remove(second.id, alice, 0, "remove-key-owner-list");
    const rest = await store.listOwned(alice, 10);
    expect(rest.map((post) => post.body)).toEqual(["Third", "First"]);
    expect(rest.map((post) => post.id)).not.toContain(second.id);
    expect(rest.map((post) => post.id)).toContain(first.id);
  });
});

describe("Social person tags without keys", () => {
  it("hides anonymous authors and blocked photo details in the tag inbox", async () => {
    const [author, friend] = await Promise.all(["privacy_author", "privacy_friend"]
      .map((handle) => profileStore().createOwned(handle, `${handle}-user`)));
    const poster: SocialPostActor = { accountId: "privacy-author", profileId: author!.id, handle: author!.handle };
    const tagged: SocialPostActor = { accountId: "privacy-friend", profileId: friend!.id, handle: friend!.handle };
    const photo = { mediaId: "11111111-1111-4111-8111-111111111111", altText: "A pub" };
    const post = await socialPostStore().create(poster, { ...fields({ nameHidden: true }), photo }, { tagHandles: [friend!.handle] });
    const namedPost = await socialPostStore().create(poster, fields(), { tagHandles: [friend!.handle] });
    const inbox = async () => (await socialPostConsentStore.tagInbox(tagged, { lane: "approved", limit: 10 })).proposals.find((tag) => tag.postId === post.id);

    expect((await socialPostConsentStore.tagInbox(tagged, { lane: "approved", limit: 10 })).proposals.find((tag) => tag.postId === namedPost.id))
      .toMatchObject({ authorHandle: poster.handle });
    expect(await inbox()).toMatchObject({ authorHandle: null, mediaId: photo.mediaId, photoAltText: photo.altText });
    for (const [blocker, blocked] of [[poster, tagged], [tagged, poster]] as const) {
      setSocialMemoryBlock(blocker.profileId, blocked.profileId, true);
      try {
        expect(await inbox()).toMatchObject({ authorHandle: null, mediaId: null, photoAltText: null });
      } finally {
        setSocialMemoryBlock(blocker.profileId, blocked.profileId, false);
      }
    }
    expect(await inbox()).toMatchObject({ authorHandle: null, mediaId: photo.mediaId, photoAltText: photo.altText });
  });

  it("keeps the person tags a post is created and edited with, as the durable store does", async () => {
    const [author, friend, other] = await Promise.all(["keyless_tagger", "keyless_friend", "keyless_other"]
      .map((handle) => profileStore().createOwned(handle, `${handle}-user`)));
    const tagger: SocialPostActor = { accountId: "account-tagger", profileId: author!.id, handle: author!.handle };
    const tagsOn = (postId: string) => socialPostConsentStore.approvedTags(tagger, [postId]);

    const post = await socialPostStore().create(tagger, fields(), { tagHandles: [friend!.handle] });
    await expect(tagsOn(post.id)).resolves.toEqual(new Map([[post.id, [{ handle: friend!.handle }]]]));

    const edited = await socialPostStore().edit(post.id, tagger, 0, {}, false, { tagHandles: [other!.handle] });
    expect(edited.mutationVersion).toBe(1);
    await expect(tagsOn(post.id)).resolves.toEqual(new Map([[post.id, [{ handle: other!.handle }]]]));

    await expect(socialPostStore().create(tagger, fields(), { tagHandles: ["nobody_by_this_name"] }))
      .rejects.toThrow("invalid Social tags");
  });

  it("carries unblocked tags across photo changes and removes blocked tags", async () => {
    const [author, friend, other] = await Promise.all(["photo_tag_author", "photo_tag_friend", "photo_tag_other"]
      .map((handle) => profileStore().createOwned(handle, `${handle}-user`)));
    const actor = (profile: typeof author): SocialPostActor => ({ accountId: `${profile!.handle}-account`, profileId: profile!.id, handle: profile!.handle });
    const [poster, tagged, blocked] = [actor(author), actor(friend), actor(other)];
    const photo = { mediaId: "11111111-1111-4111-8111-111111111111", altText: "First photo" };
    const replacement = { mediaId: "22222222-2222-4222-8222-222222222222", altText: "Replacement photo" };
    const inbox = async (viewer: SocialPostActor, postId: string) =>
      (await socialPostConsentStore.tagInbox(viewer, { lane: "approved", limit: 10 })).proposals.find((tag) => tag.postId === postId);

    for (const [initial, next, reverseBlock] of [[null, photo, false], [photo, replacement, true], [photo, null, false]] as const) {
      const post = await socialPostStore().create(poster, { ...fields(), photo: initial }, { tagHandles: [friend!.handle, other!.handle] });
      setSocialMemoryBlock(reverseBlock ? blocked.profileId : poster.profileId, reverseBlock ? poster.profileId : blocked.profileId, true);
      try {
        await socialPostStore().edit(post.id, poster, 0, { photo: next }, true);
        expect(await inbox(tagged, post.id)).toMatchObject({ postId: post.id, mediaId: next?.mediaId ?? null, photoAltText: next?.altText ?? null });
        expect(await inbox(blocked, post.id)).toBeUndefined();
      } finally {
        setSocialMemoryBlock(reverseBlock ? blocked.profileId : poster.profileId, reverseBlock ? poster.profileId : blocked.profileId, false);
      }
      expect(await inbox(blocked, post.id)).toBeUndefined();
    }
  });

  it("lets the tagged person see and withdraw a tag, and the author cancel one", async () => {
    const [author, friend, stranger] = await Promise.all(["withdraw_author", "withdraw_friend", "withdraw_stranger"]
      .map((handle) => profileStore().createOwned(handle, `${handle}-user`)));
    const actor = (profile: typeof author): SocialPostActor => ({ accountId: `${profile!.handle}-account`, profileId: profile!.id, handle: profile!.handle });
    const [poster, tagged, outsider] = [actor(author), actor(friend), actor(stranger)];
    const inbox = async () => (await socialPostConsentStore.tagInbox(tagged, { lane: "approved", limit: 10 })).proposals;

    const first = await socialPostStore().create(poster, fields(), { tagHandles: [friend!.handle] });
    const second = await socialPostStore().create(poster, fields(), { tagHandles: [friend!.handle] });
    const tags = await inbox();
    expect(tags.map((tag) => tag.postId).sort()).toEqual([first.id, second.id].sort());
    const firstTag = tags.find((tag) => tag.postId === first.id);
    const secondTag = tags.find((tag) => tag.postId === second.id);
    await expect(socialPostConsentStore.tagInbox(tagged, { lane: "proposed", limit: 10 })).resolves.toEqual({ proposals: [], nextCursor: null });

    await expect(socialPostConsentStore.actOnTag(outsider, firstTag!.id, "withdraw")).rejects.toThrow("Tag choice was not saved.");
    await expect(socialPostConsentStore.actOnTag(poster, firstTag!.id, "withdraw")).rejects.toThrow("Tag choice was not saved.");
    await socialPostConsentStore.actOnTag(tagged, firstTag!.id, "withdraw");
    await expect(socialPostConsentStore.approvedTags(poster, [first.id])).resolves.toEqual(new Map());

    await expect(socialPostConsentStore.actOnTag(tagged, secondTag!.id, "cancel")).rejects.toThrow("Tag choice was not saved.");
    await socialPostConsentStore.actOnTag(poster, secondTag!.id, "cancel");
    await expect(inbox()).resolves.toEqual([]);
  });
});
