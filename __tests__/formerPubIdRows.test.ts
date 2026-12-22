import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { __resetKitchenReports, memoryKitchenReportsStore } from "@/lib/kitchenReportsStore";
import { createMemorySocialPostReviewStore, reviewsOnCurrentPubs } from "@/lib/socialPostReviewStore";
import type { SocialLotVenueReview } from "@/lib/socialPostReviews";
import { createMemorySocialPubRankingStore, onePlacePerPub } from "@/lib/socialPubRankingStore";
import { resetVenueAliasesForTests, setVenueAliasesPathForTests } from "@/lib/venueAliases";

// A pub that got a new id. What people ranked, scored and reported under the
// former id is read, counted once and removed at the pub.

const OLD = "venue-former";
const PUB = "venue-current";
const PIN = "venue-uk-n900000001";
const me = { profileId: "me" };

const dir = mkdtempSync(path.join(tmpdir(), "former-pub-id-"));
const aliases = path.join(dir, "aliases.json");
const joined = path.join(dir, "joined.json");
writeFileSync(aliases, JSON.stringify({ aliases: { [OLD]: PUB } }));
writeFileSync(joined, JSON.stringify({ joined: { n900000001: PUB } }));

beforeEach(() => setVenueAliasesPathForTests(aliases, joined));
afterEach(() => resetVenueAliasesForTests());

describe("a ranked list with a pub under two ids", () => {
  async function ranked(first = OLD, latest = PUB) {
    let day = 0;
    const stored = createMemorySocialPubRankingStore({ now: () => new Date(Date.UTC(2026, 10, ++day)) });
    await stored.place(me, "a", "loved", null, null);
    await stored.place(me, first, "loved", "a", null);
    await stored.place(me, "b", "loved", first, null);
    await stored.place(me, latest, "loved", "b", null);
    await stored.place(me, "c", "loved", latest, null);
    return { stored, list: onePlacePerPub(stored) };
  }
  const ids = (rows: { venueId: string }[]) => rows.map((row) => row.venueId);

  it.each([["current", OLD, PUB], ["former", PUB, OLD]])("shows it once, where the person put it last under the %s id", async (_name, first, latest) => {
    const { list } = await ranked(first, latest);
    expect(ids(await list.read(me))).toEqual(["a", "b", PUB, "c"]);
    expect(ids(await list.readStored(me)).sort()).toEqual(["a", "b", "c", PUB, OLD].sort());
  });

  it("keeps a newer Not for me over an older Loved it, also after another pub is placed", async () => {
    const { stored, list } = await ranked();
    await stored.place(me, PUB, "not_for_me", null, null);
    await list.place(me, "new", "fine", null, null);
    expect((await list.read(me)).find((row) => row.venueId === PUB)?.band).toBe("not_for_me");
    expect(ids(await stored.read(me)).sort()).toEqual(["a", "b", "c", "new", PUB, OLD].sort());
  });

  it("places a pub where the hidden row stood, and moves the pub itself", async () => {
    const { stored, list } = await ranked();
    await list.place(me, "new", "loved", "a", "b");
    await list.place(me, PUB, "loved", "c", null);
    expect(ids(await list.read(me))).toEqual(["a", "new", "b", "c", PUB]);
    await stored.place(me, "c", "fine", null, null);
    await stored.place(me, OLD, "fine", "c", null);
    await stored.place(me, PUB, "loved", "b", null);
    await list.place(me, "last", "fine", "c", null);
    await list.place(me, "first", "loved", null, "a");
    expect(ids(await list.read(me))).toEqual(["first", "a", "new", "b", PUB, "c", "last"]);
    expect(ids(await list.readStored(me))).toContain(OLD);
  });

  it("keeps the pub in its place when its move is refused", async () => {
    const { list } = await ranked();
    await expect(list.place(me, PUB, "loved", "a", "c")).rejects.toThrow(/changed/);
    expect(ids(await list.read(me))).toEqual(["a", "b", PUB, "c"]);
    expect(ids(await list.readStored(me))).toContain(OLD);
  });

  it("removes both rows at once", async () => {
    const { stored, list } = await ranked();
    expect(await list.remove(me, PUB)).toBe(true);
    expect(ids(await stored.read(me)).sort()).toEqual(["a", "b", "c"]);
  });
});

it("counts each friend once in the lot's score of a pub with two ids, also behind many newer posts", async () => {
  const review = (postId: string, authorProfileId: string, rating: number, day: number): SocialLotVenueReview => ({
    postId, authorProfileId, authorHandle: `${authorProfileId}_name`, rating, body: "", photo: null,
    createdAt: `2026-12-${String(day).padStart(2, "0")}T12:00:00Z`,
  });
  const ada = Array.from({ length: 20 }, (_, index) => review(`a${index}`, "ada", 5, 30 - index));
  const posts: Record<string, SocialLotVenueReview[]> = {
    [OLD]: [review("p1", "ada", 1, 1), review("p2", "bob", 3, 2)],
    [PUB]: ada,
  };
  const row = (venueId: string, averageRating: number, raterCount: number) => ({
    venueId, averageRating, raterCount, raterHandles: ["ada_name"], lastReviewedAt: "2026-12-03T12:00:00Z",
  });
  const store = reviewsOnCurrentPubs({
    ...createMemorySocialPostReviewStore(),
    lotRanking: async () => [row(PUB, 5, 1), row("other", 4.5, 1), row(OLD, 2, 2)],
    lotVenue: async (_actor, venueId, limit) => {
      const reviews = posts[venueId] ?? [];
      return { reviews: reviews.slice(0, limit), scores: reviews };
    },
  });
  expect((await store.lotVenue(me, PUB)).reviews.map((entry) => entry.postId)).toEqual(ada.map((entry) => entry.postId));
  expect((await store.lotRanking(me)).map((entry) => [entry.venueId, entry.averageRating, entry.raterCount, entry.raterHandles]))
    .toEqual([["other", 4.5, 1, ["ada_name"]], [PUB, 4, 2, ["ada_name", "bob_name"]]]);
});

it("reads a kitchen report from the joined pin at the pub, where only another drinker confirms it", async () => {
  __resetKitchenReports();
  await memoryKitchenReportsStore.tap({ venueId: PIN, state: "open", userId: "ada" });
  expect((await memoryKitchenReportsStore.readLatest(PUB)).report?.state).toBe("open");
  expect((await memoryKitchenReportsStore.tap({ venueId: PUB, state: "open", userId: "ada" })).outcome).toBe("own");
  expect((await memoryKitchenReportsStore.tap({ venueId: PUB, state: "open", userId: "bob" })).outcome).toBe("confirmed");
});

it("reports a failed read when the ids cannot be read, and never an empty list", async () => {
  setVenueAliasesPathForTests(path.join(dir, "missing.json"));
  await expect(onePlacePerPub(createMemorySocialPubRankingStore()).read(me)).rejects.toThrow("Venue ids unavailable");
  await expect(reviewsOnCurrentPubs(createMemorySocialPostReviewStore()).lotVenue(me, PUB)).rejects.toThrow("Venue ids unavailable");
  expect(await memoryKitchenReportsStore.readLatest(PUB)).toEqual({ status: "degraded", report: null });
});
