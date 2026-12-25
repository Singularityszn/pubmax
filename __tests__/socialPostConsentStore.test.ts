import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  rows: new Map<string, unknown>(),
  calls: [] as Array<{ name: string; input: Record<string, unknown> }>,
}));

vi.mock("@/lib/supabase", () => {
  const admin = () => ({
    from: (name: string) => {
      const query = { select: () => query, eq: () => query, order: async () => ({ data: state.rows.get(name) ?? [], error: null }) };
      return query;
    },
    rpc: (name: string, input: Record<string, unknown>) => {
      if (name === "public_withdrawn_profiles") {
        const page = { order: () => page, range: async () => ({ data: state.rows.get(name) ?? [], error: null }) };
        return page;
      }
      state.calls.push({ name, input });
      return Promise.resolve({ data: state.rows.get(name) ?? [], error: null });
    },
  });
  return { getSupabaseAdmin: admin, requireSupabaseAdmin: admin, requireDynamicSupabaseAdmin: admin, isSupabaseConfigured: () => true };
});

import { __resetMemoryProfileWithdrawals } from "@/lib/accountPublicAccess.server";
import { createSocialPostConsentStore } from "@/lib/socialPostConsentStore";

const viewer = { accountId: "account-a", profileId: "profile-a", handle: "alice" };

beforeEach(() => {
  state.rows = new Map();
  state.calls = [];
  __resetMemoryProfileWithdrawals();
});

describe("Social post consent and private read store", () => {
  it("keeps the author absent in the tagged person's hidden-name view", async () => {
    state.rows.set("read_social_tag_inbox", [{ proposal_id: "proposal", post_id: "post", media_id: null,
      author_handle: null, state: "approved", visibility: "public", photo_alt_text: null,
      review_revision: 0, audience_visibility: "public", audience_revision: 0,
      audience_shown_at: null, created_at: "2026-08-05T09:00:00.000Z" }]);
    const page = await createSocialPostConsentStore().tagInbox(viewer, { lane: "approved", limit: 20 });
    expect(page.proposals[0]).toMatchObject({ authorHandle: null, postId: "post" });
  });

  it("batches only approved current-handle tags by visible post", async () => {
    state.rows.set("read_social_post_tags_many", [
      { post_id: "post-a", proposal_id: "proposal-a", handle: "bob_new" },
      { post_id: "post-a", proposal_id: "proposal-b", handle: "carol" },
    ]);
    const result = await createSocialPostConsentStore().approvedTags(viewer, ["post-a", "post-b"]);

    expect(result).toEqual(new Map([
      ["post-a", [{ handle: "bob_new" }, { handle: "carol" }]],
    ]));
    expect(state.calls[0]).toEqual({
      name: "read_social_post_tags_many",
      input: { p_viewer: "profile-a", p_post_ids: ["post-a", "post-b"] },
    });
  });

  it("applies the feed's account filter to tags", async () => {
    state.rows.set("read_social_post_tags_many", [
      { post_id: "post-a", proposal_id: "proposal-a", handle: "bob" },
      { post_id: "post-a", proposal_id: "proposal-b", handle: "carol" },
    ]);
    state.rows.set("public_withdrawn_profiles", [{ profile_id: "profile-c", handle: "carol" }]);
    expect(await createSocialPostConsentStore().approvedTags(viewer, ["post-a"]))
      .toEqual(new Map([["post-a", [{ handle: "bob" }]]]));
  });

  it("keeps stored tags the author is not shown when the author changes the tags", async () => {
    state.rows.set("read_social_post_tags_many", ["bob", "carol", "dan"].map((handle) => (
      { post_id: "post-a", proposal_id: `proposal-${handle}`, handle })));
    state.rows.set("public_withdrawn_profiles", [{ profile_id: "profile-c", handle: "carol" }]);
    expect(await createSocialPostConsentStore().editedTagHandles(viewer, "post-a", ["bob", "erin"]))
      .toEqual(["bob", "erin", "carol"]);
  });

  it("does not tag a person again after they took this post's tag off", async () => {
    state.rows.set("social_post_tag_proposals", [
      { state: "withdrawn", target: { handle: "bob" } },
      { state: "withdrawn", target: { handle: "dan" } },
      { state: "approved", target: { handle: "dan" } },
      { state: "cancelled", target: { handle: "erin" } },
    ]);
    expect(await createSocialPostConsentStore().editedTagHandles(viewer, "post-a", ["bob", "dan", "erin"]))
      .toEqual(["dan", "erin"]);
  });

  it("keeps a tag inbox row and drops the name and photo of an author the feed filters", async () => {
    state.rows.set("read_social_tag_inbox", ["bob", "carol"].map((handle) => ({ proposal_id: `proposal-${handle}`, post_id: "post",
      media_id: "media", author_handle: handle, state: "approved", visibility: "public", photo_alt_text: "A pint",
      review_revision: 0, audience_visibility: "public", audience_revision: 0,
      audience_shown_at: null, created_at: "2026-08-05T09:00:00.000Z" })));
    state.rows.set("public_withdrawn_profiles", [{ profile_id: "profile-c", handle: "carol" }]);
    const page = await createSocialPostConsentStore().tagInbox(viewer, { lane: "approved", limit: 20 });
    expect(page.proposals.map(({ id, authorHandle, mediaId, photoAltText }) => [id, authorHandle, mediaId, photoAltText]))
      .toEqual([["proposal-bob", "bob", "media", "A pint"], ["proposal-carol", null, null, null]]);
  });

  it("reauthorises each media read and exposes no object key on denial", async () => {
    const store = createSocialPostConsentStore();
    state.rows.set("read_social_post_media", [{ object_key: "social/profile-a/media-a/image.jpg" }]);
    await expect(store.mediaObjectKey(viewer, "media-a")).resolves.toBe("social/profile-a/media-a/image.jpg");
    state.rows.set("read_social_post_media", []);
    await expect(store.mediaObjectKey(viewer, "media-a")).resolves.toBeNull();
    expect(state.calls).toHaveLength(2);
  });

  it("scopes tag actions and the pending outbox to the verified actor", async () => {
    const store = createSocialPostConsentStore();
    state.rows.set("act_social_post_tag", true);
    state.rows.set("read_social_tag_inbox", [{
      proposal_id: "proposal-a",
      post_id: "post-a",
      media_id: "media-a",
      author_handle: "bob",
      state: "proposed",
      visibility: "private",
      photo_alt_text: "Bob beside the bar",
      review_revision: 4,
      audience_visibility: null,
      audience_revision: null,
      audience_shown_at: null,
      created_at: "2026-08-05T12:00:00.000Z",
    }]);
    state.rows.set("read_social_post_outbox", []);

    await store.actOnTag(viewer, "proposal-a", "approve", 4);
    await expect(store.tagInbox(viewer, { lane: "proposed", limit: 20 })).resolves.toEqual({
      proposals: [{
        id: "proposal-a",
        postId: "post-a",
        mediaId: "media-a",
        authorHandle: "bob",
        state: "proposed",
        visibility: "private",
        photoAltText: "Bob beside the bar",
        reviewRevision: 4,
        audienceAtApproval: null,
        createdAt: "2026-08-05T12:00:00.000Z",
      }],
      nextCursor: null,
    });
    await store.outbox(viewer, { limit: 20 });

    expect(state.calls.map((call) => call.input.p_actor ?? call.input.p_owner ?? call.input.p_viewer))
      .toEqual(["profile-a", "profile-a", "profile-a"]);
    expect(state.calls[0]?.input.p_expected_audience_revision).toBe(4);
    expect(state.calls[1]?.input).toMatchObject({
      p_lane: "proposed", p_before_created_at: null, p_before_id: null, p_limit: 21,
    });
  });

  it("binds consent cursors to stable viewer and lane", async () => {
    const proposal = (id: string, createdAt: string) => ({
      proposal_id: id,
      post_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      media_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      author_handle: "bob",
      state: "proposed",
      visibility: "private",
      photo_alt_text: "Bob beside the bar",
      review_revision: 2,
      audience_visibility: null,
      audience_revision: null,
      audience_shown_at: null,
      created_at: createdAt,
    });
    state.rows.set("read_social_tag_inbox", [
      proposal("11111111-1111-4111-8111-111111111111", "2026-08-05T12:00:00.000Z"),
      proposal("22222222-2222-4222-8222-222222222222", "2026-08-05T11:00:00.000Z"),
    ]);
    const store = createSocialPostConsentStore();
    const first = await store.tagInbox(viewer, { lane: "proposed", limit: 1 });
    expect(first.nextCursor).toEqual(expect.any(String));
    await expect(store.tagInbox({ ...viewer, profileId: "other-profile" }, {
      lane: "proposed", limit: 1, cursor: first.nextCursor,
    })).rejects.toThrow(/page is not valid/i);
    await expect(store.tagInbox(viewer, {
      lane: "approved", limit: 1, cursor: first.nextCursor,
    })).rejects.toThrow(/page is not valid/i);
    await expect(store.outbox(viewer, {
      limit: 1, cursor: first.nextCursor,
    })).rejects.toThrow(/page is not valid/i);
    await expect(store.tagInbox(viewer, {
      lane: "proposed", limit: 1, cursor: `${first.nextCursor}x`,
    })).rejects.toThrow(/page is not valid/i);
  });

  it("keeps approved withdrawal rows after their moderated photo is unavailable", async () => {
    state.rows.set("read_social_tag_inbox", [{
      proposal_id: "11111111-1111-4111-8111-111111111111",
      post_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      media_id: null,
      author_handle: "bob",
      state: "approved",
      visibility: "friends",
      photo_alt_text: null,
      review_revision: 5,
      audience_visibility: "friends",
      audience_revision: 3,
      audience_shown_at: "2026-08-05T10:00:00.000Z",
      created_at: "2026-08-05T09:00:00.000Z",
    }]);

    const page = await createSocialPostConsentStore().tagInbox(viewer, {
      lane: "approved",
      limit: 20,
    });

    expect(page.proposals[0]).toMatchObject({
      id: "11111111-1111-4111-8111-111111111111",
      mediaId: null,
      photoAltText: null,
      state: "approved",
      audienceAtApproval: { visibility: "friends", revision: 3 },
    });
    expect(page.proposals[0]).not.toHaveProperty("body");
  });

  it("returns full stable-owned posts in the owner lane", async () => {
    state.rows.set("read_social_post_outbox", [{
      id: "33333333-3333-4333-8333-333333333333",
      author_profile_id: "profile-a",
      author_handle: "alice_renamed",
      kind: "standard",
      visibility: "private",
      status: "visible",
      body: "Owner copy",
      area_slug: null,
      venue_id: null,
      hashtags: [],
      comment_policy: "locked",
      photo_media_id: null,
      photo_alt_text: null,
      moderation_state: "approved",
      revision: 3,
      edited_at: null,
      moderated_at: "2026-08-05T12:00:00.000Z",
      created_at: "2026-08-05T11:00:00.000Z",
      updated_at: "2026-08-05T12:00:00.000Z",
    }]);
    const page = await createSocialPostConsentStore().outbox(viewer, { limit: 20 });
    expect(page).toMatchObject({
      posts: [{
        id: "33333333-3333-4333-8333-333333333333",
        author: { handle: "alice_renamed" },
        ownedByViewer: true,
        visibility: "private",
        moderationState: "approved",
      }],
      nextCursor: null,
    });
  });
});
