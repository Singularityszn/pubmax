import { beforeEach, describe, expect, it, vi } from "vitest";

const supabase = vi.hoisted(() => ({
  calls: [] as Array<{ name: string; input: Record<string, unknown> }>,
  data: "mutual" as unknown,
  error: null as { message: string } | null,
  blockRead: vi.fn<typeof fetch>(),
}));

vi.mock("@/lib/supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient("https://social.test", "fixture", {
    auth: { persistSession: false },
    global: { fetch: supabase.blockRead },
  });
  return {
    isSupabaseConfigured: () => true,
    requiresSupabaseStore: () => false,
    requireSupabaseAdmin: () => ({
      from: client.from.bind(client),
      rpc: async (name: string, input: Record<string, unknown>) => {
        supabase.calls.push({ name, input });
        return { data: supabase.data, error: supabase.error };
      },
    }),
  };
});

import {
  readSocialBlocksBetween,
  socialRelationshipBetweenProfiles,
  type SocialRelationshipServerDependencies,
} from "@/lib/socialRelationships.server";

const ALICE_PROFILE_ID = "11111111-1111-4111-8111-111111111111";
const BOB_PROFILE_ID = "22222222-2222-4222-8222-222222222222";
const CAROL_PROFILE_ID = "33333333-3333-4333-8333-333333333333";

function graphDependencies(input: {
  follows?: ReadonlyArray<readonly [string, string]>;
  blocks?: ReadonlyArray<readonly [string, string]>;
}): SocialRelationshipServerDependencies {
  const follows = new Set(
    (input.follows ?? []).map(([follower, followed]) => `${follower}:${followed}`),
  );
  const blocks = new Set(
    (input.blocks ?? []).map(([blocker, blocked]) => `${blocker}:${blocked}`),
  );
  return {
    queryRelationship: async (firstProfileId, secondProfileId) => {
      if (
        blocks.has(`${firstProfileId}:${secondProfileId}`) ||
        blocks.has(`${secondProfileId}:${firstProfileId}`)
      ) {
        return "blocked";
      }
      return follows.has(`${firstProfileId}:${secondProfileId}`) &&
        follows.has(`${secondProfileId}:${firstProfileId}`)
        ? "mutual"
        : "not_mutual";
    },
  };
}

beforeEach(() => {
  supabase.calls = [];
  supabase.data = "mutual";
  supabase.error = null;
  supabase.blockRead.mockReset();
});

describe("stable Social relationships", () => {
  it("recovers a lost read but still honours reverse blocks and rejects unchecked pairs", async () => {
    supabase.blockRead
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(Response.json(
        [{ blocker_profile_id: BOB_PROFILE_ID, blocked_profile_id: ALICE_PROFILE_ID }],
        { headers: { "Content-Range": "0-0/1" } },
      ));
    const blocked = await readSocialBlocksBetween([ALICE_PROFILE_ID], [BOB_PROFILE_ID, CAROL_PROFILE_ID]);
    expect(blocked(ALICE_PROFILE_ID, BOB_PROFILE_ID)).toBe(true);
    expect(blocked(ALICE_PROFILE_ID, CAROL_PROFILE_ID)).toBe(false);
    expect(blocked(BOB_PROFILE_ID, CAROL_PROFILE_ID)).toBe(true);
  });

  it.each([
    ["a partial page", Response.json([], { headers: { "Content-Range": "*/1" } })],
    ["a missing count", Response.json([])],
    ["a malformed row", Response.json([{}], { headers: { "Content-Range": "0-0/1" } })],
    ["an HTTP refusal", Response.json({ message: "forbidden" }, { status: 403 })],
    ["a failed read", Response.error()],
  ] as const)("never clears a pair after %s", async (_, answer) => {
    supabase.blockRead.mockResolvedValueOnce(answer)
      .mockResolvedValueOnce(Response.json([], { headers: { "Content-Range": "*/0" } }));
    const blocked = await readSocialBlocksBetween([ALICE_PROFILE_ID], [BOB_PROFILE_ID]);
    expect(blocked(ALICE_PROFILE_ID, BOB_PROFILE_ID)).toBe(true);
  });

  it("recognises reciprocal profile follows as mutual", async () => {
    const dependencies = graphDependencies({
      follows: [
        [ALICE_PROFILE_ID, BOB_PROFILE_ID],
        [BOB_PROFILE_ID, ALICE_PROFILE_ID],
      ],
    });

    await expect(
      socialRelationshipBetweenProfiles(
        ALICE_PROFILE_ID,
        BOB_PROFILE_ID,
        dependencies,
      ),
    ).resolves.toBe("mutual");
  });

  it("does not promote a one-way profile follow to mutual", async () => {
    const dependencies = graphDependencies({
      follows: [[ALICE_PROFILE_ID, BOB_PROFILE_ID]],
    });

    await expect(
      socialRelationshipBetweenProfiles(
        ALICE_PROFILE_ID,
        BOB_PROFILE_ID,
        dependencies,
      ),
    ).resolves.toBe("not_mutual");
  });

  it.each([
    { blocks: [[ALICE_PROFILE_ID, BOB_PROFILE_ID]] as const },
    { blocks: [[BOB_PROFILE_ID, ALICE_PROFILE_ID]] as const },
  ])("treats a block in either profile direction as blocked", async ({ blocks }) => {
    const dependencies = graphDependencies({
      follows: [
        [ALICE_PROFILE_ID, BOB_PROFILE_ID],
        [BOB_PROFILE_ID, ALICE_PROFILE_ID],
      ],
      blocks,
    });

    await expect(
      socialRelationshipBetweenProfiles(
        ALICE_PROFILE_ID,
        BOB_PROFILE_ID,
        dependencies,
      ),
    ).resolves.toBe("blocked");
  });

  it("rejects self authority from the scalar RPC for distinct profiles", async () => {
    supabase.data = "self";

    await expect(
      socialRelationshipBetweenProfiles(ALICE_PROFILE_ID, BOB_PROFILE_ID),
    ).resolves.toBe("unavailable");
  });

  it("fails closed when the scalar RPC reports an error", async () => {
    supabase.error = { message: "relationship unavailable" };

    await expect(
      socialRelationshipBetweenProfiles(ALICE_PROFILE_ID, BOB_PROFILE_ID),
    ).resolves.toBe("unavailable");
  });
});
