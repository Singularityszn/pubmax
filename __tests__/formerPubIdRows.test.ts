import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { __resetKitchenReports } from "@/lib/kitchenReportsStore";
import { createMemorySocialPostReviewStore, reviewsOnCurrentPubs } from "@/lib/socialPostReviewStore";
import { createMemorySocialPubRankingStore, onePlacePerPub } from "@/lib/socialPubRankingStore";
import { resetVenueAliasesForTests, setVenueAliasesPathForTests } from "@/lib/venueAliases";

// A pub that got a new id. What people ranked, scored and reported under the
// former id is read, counted once and removed at the pub.

const OLD = "venue-former";
const PUB = "venue-current";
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

  it("removes both rows at once", async () => {
    const { stored, list } = await ranked();
    expect(await list.remove(me, PUB)).toBe(true);
    expect(ids(await stored.read(me)).sort()).toEqual(["a", "b", "c"]);
  });
});

it("counts each friend once in the lot's score of a pub with two ids, also behind many newer posts", async () => {
  const score = (postId: string, author: string, rating: number, day: number, venueId: string) => ({
    postId, venueId, authorProfileId: author, authorHandle: `${author}_name`, rating,
    createdAt: `2026-12-${String(day).padStart(2, "0")}T12:00:00Z`,
  });
  const ada = Array.from({ length: 20 }, (_, index) => score(`a${index}`, "ada", 5, 30 - index, PUB));
  const scores = [score("p1", "ada", 1, 1, OLD), score("p2", "bob", 3, 2, OLD), ...ada, score("p3", "bob", 4.5, 3, "other")];
  const store = reviewsOnCurrentPubs({
    ...createMemorySocialPostReviewStore(),
    lotScores: async (_actor, venueIds) => scores.filter((row) => !venueIds || venueIds.includes(row.venueId)),
    lotPosts: async (postIds) => new Map(postIds.map((id) => [id, { body: id, photo: null }])),
  });
  const pub = await store.lotVenue(me, PUB);
  expect(pub.reviews.map((entry) => entry.postId)).toEqual(ada.map((entry) => entry.postId));
  expect(pub.scores.map((entry) => entry.rating).sort()).toEqual([3, 5]);
  expect((await store.lotRanking(me)).map((entry) => [entry.venueId, entry.averageRating, entry.raterCount, entry.raterHandles]))
    .toEqual([["other", 4.5, 1, ["bob_name"]], [PUB, 4, 2, ["ada_name", "bob_name"]]]);
});
