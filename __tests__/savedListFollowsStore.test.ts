import { beforeEach, describe, expect, it } from "vitest";

import { __resetMemoryProfiles } from "@/lib/profileStore";
import {
  __resetMemorySavedListFollows,
  __resetMemorySavedPubs,
  savedListFollowsStore,
} from "@/lib/savedPubsStore";

beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  __resetMemoryProfiles();
  __resetMemorySavedPubs();
  __resetMemorySavedListFollows();
});

describe("savedListFollowsStore — in-memory list follows", () => {
  it("unfollows one followed list without disturbing other followed lists", async () => {
    const store = savedListFollowsStore();
    await store.followList("ken", "sam", "Date Night");
    await store.followList("ken", "lee", "Sunday Roasts");

    expect(await store.unfollowList("ken", "sam", "Date Night")).toBe(true);

    expect(await store.isFollowingList("ken", "sam", "Date Night")).toBe(false);
    expect(await store.isFollowingList("ken", "lee", "Sunday Roasts")).toBe(true);
    expect((await store.listFollowedBy("ken")).map((list) => list.ownerHandle)).toEqual(["lee"]);
  });
});
