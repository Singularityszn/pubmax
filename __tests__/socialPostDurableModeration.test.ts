import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  editInput: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/supabase", () => ({
  requiresSupabaseStore: () => true,
  requireSupabaseAdmin: () => {
    const currentRow = {
      id: "post-1",
      author_profile_id: "profile-a",
      author_handle: "alice",
      kind: "standard",
      visibility: "public",
      status: "visible",
      body: "Original",
      area_slug: "camden",
      venue_id: null,
      hashtags: ["original"],
      comment_policy: "open",
      photo_media_id: null,
      photo_alt_text: null,
      feature_status: null,
      feature_staff_response: null,
      moderation_state: "approved",
      revision: 3,
      mutation_version: 7,
      edited_at: null,
      moderated_at: "2026-08-06T10:00:00.000Z",
      created_at: "2026-08-06T09:00:00.000Z",
      updated_at: "2026-08-06T10:00:00.000Z",
    };
    type Query = {
      select(...args: unknown[]): Query;
      eq(...args: unknown[]): Query;
      maybeSingle(): Promise<{ data: typeof currentRow; error: null }>;
    };
    const query: Query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: currentRow, error: null }),
    };
    return {
      from: () => query,
      rpc: async (name: string, input: Record<string, unknown>) => {
        if (name === "edit_social_post") {
          state.editInput = input;
          return input.p_expected_mutation_version === 7
            ? {
                data: [{
                  ...currentRow,
                  visibility: input.p_visibility,
                  comment_policy: input.p_comment_policy,
                  mutation_version: 8,
                }],
                error: null,
              }
            : { data: null, error: new Error("missing mutation version") };
        }
        throw new Error(`Unexpected RPC ${name}`);
      },
    };
  },
}));

import { supabaseSocialPostStore } from "@/lib/socialPostStore";

beforeEach(() => {
  state.editInput = null;
});

describe("durable Social post edits", () => {
  it("uses the independent mutation version for edit conflicts", async () => {
    await expect(supabaseSocialPostStore.edit(
      "post-1",
      { accountId: "account-a", profileId: "profile-a", handle: "alice" },
      7,
      { visibility: "private" },
      false,
    )).resolves.toMatchObject({ visibility: "private", revision: 3, mutationVersion: 8 });

    expect(state.editInput).toMatchObject({
      p_expected_mutation_version: 7,
      p_visibility: "private",
    });
    expect(state.editInput).not.toHaveProperty("p_expected_revision");
  });
});
