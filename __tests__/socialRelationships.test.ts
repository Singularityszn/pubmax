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

import { readInboxBlocks } from "@/lib/pintDropWithTagInbox.server";
import {
  readSocialBlocksBetween,
  socialRelationshipBetweenProfiles,
  socialRelationshipsWithProfiles,
  type SocialRelationshipServerDependencies,
} from "@/lib/socialRelationships.server";
import {
  createPintDropWithTagsStore,
  defaultWithTagDependencies,
  memoryWithTagRows,
} from "@/lib/pintDropWithTagsStore";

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
  it("keeps diary blocks specific to the tagger and hides tags with an incomplete block read in both views", async () => {
    const entries = [ALICE_PROFILE_ID, CAROL_PROFILE_ID].map((id) => ({ id, ownerUserId: "owner" }));
    const rows = entries.map(({ id }) => ({
      id, diaryEntryId: id, dropId: null, taggerProfileId: id, taggerHandle: "owner",
      targetProfileId: BOB_PROFILE_ID, targetHandle: "bob", state: "approved" as const,
      createdAt: "2026-01-01T00:00:00Z", decidedAt: null,
    }));
    const store = createPintDropWithTagsStore({
      ...defaultWithTagDependencies({ ...memoryWithTagRows, listForDiaryEntries: async () => rows }),
      currentHandles: async () => new Map([[BOB_PROFILE_ID, "bob"]]),
      hiddenHandles: async () => new Set(),
    });
    let incomplete = false;
    supabase.blockRead.mockImplementation(async (input) => {
      const filter = new URL(String(input)).searchParams.get("or") ?? "";
      if (filter.includes(ALICE_PROFILE_ID)) {
        return Response.json([{ blocker_profile_id: BOB_PROFILE_ID, blocked_profile_id: ALICE_PROFILE_ID }],
          { headers: { "Content-Range": "0-0/1" } });
      }
      return Response.json([], { headers: { "Content-Range": incomplete ? "*/1" : "*/0" } });
    });
    for (const read of [store.diarySummaries, store.diaryTagList]) {
      incomplete = false;
      expect([...(await read("owner", entries)).keys()]).toEqual([CAROL_PROFILE_ID]);
      incomplete = true;
      expect((await read("owner", entries)).size).toBe(0);
    }
  });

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

  it("lets the inbox retry an incomplete block read but accepts a fully blocked page", async () => {
    supabase.blockRead
      .mockResolvedValueOnce(Response.json([], { headers: { "Content-Range": "*/1" } }))
      .mockResolvedValueOnce(Response.json(
        [{ blocker_profile_id: BOB_PROFILE_ID, blocked_profile_id: ALICE_PROFILE_ID }],
        { headers: { "Content-Range": "0-0/1" } },
      ));
    await expect(readInboxBlocks(ALICE_PROFILE_ID, [BOB_PROFILE_ID])).rejects.toThrow();
    const blocked = await readInboxBlocks(ALICE_PROFILE_ID, [BOB_PROFILE_ID]);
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

  it("answers a list as the scalar rule answers each pair, and gives no partial answer", async () => {
    const DAVE_PROFILE_ID = "44444444-4444-4444-8444-444444444444";
    const ERIN_PROFILE_ID = "55555555-5555-4555-8555-555555555555";
    const others = [BOB_PROFILE_ID, CAROL_PROFILE_ID, DAVE_PROFILE_ID, ERIN_PROFILE_ID];
    const graph = (follows: "ok" | "fail") => supabase.blockRead.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/social_blocks")) {
        return Response.json([
          { blocker_profile_id: ALICE_PROFILE_ID, blocked_profile_id: CAROL_PROFILE_ID },
          { blocker_profile_id: DAVE_PROFILE_ID, blocked_profile_id: ALICE_PROFILE_ID },
        ]);
      }
      if (follows === "fail") return Response.json({ message: "forbidden" }, { status: 403 });
      return url.searchParams.get("follower_id") === `eq.${ALICE_PROFILE_ID}`
        ? Response.json(others.map((followee_id) => ({ followee_id })))
        : Response.json([BOB_PROFILE_ID, CAROL_PROFILE_ID, DAVE_PROFILE_ID].map((follower_id) => ({ follower_id })));
    });

    graph("ok");
    const answer = await socialRelationshipsWithProfiles(ALICE_PROFILE_ID, others);
    expect(answer === "unavailable" ? answer : Object.fromEntries(answer)).toEqual({
      [BOB_PROFILE_ID]: "mutual",
      [CAROL_PROFILE_ID]: "blocked",
      [DAVE_PROFILE_ID]: "blocked",
      [ERIN_PROFILE_ID]: "not_mutual",
    });

    graph("fail");
    await expect(socialRelationshipsWithProfiles(ALICE_PROFILE_ID, others)).resolves.toBe("unavailable");
  });
});
