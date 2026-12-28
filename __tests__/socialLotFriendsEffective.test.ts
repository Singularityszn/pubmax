import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startRlsSession, type RlsSession } from "../scripts/rls/session-harness.mjs";
import { postgresSkipReason } from "./helpers/postgres";

const skipReason = postgresSkipReason();
const nativeFetch = globalThis.fetch;
const id = (n: number) => `a4760000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const people = ["me", "friend", "busy", "stranger", "ifollow", "followsme", "unfollowed", "blockedbyme", "blocksme", "suspended"] as const;
type Person = (typeof people)[number];
const profile = (person: Person) => id(people.indexOf(person) + 1);
const PUB = "lot-friends-pub";
const me = { profileId: profile("me") };

let session: RlsSession | undefined;
let store: import("@/lib/socialPostReviewStore").SocialPostReviewStore;
let relationships: typeof import("@/lib/socialRelationships.server").socialRelationshipsWithProfiles;
let requests: string[] = [];
let failing = "";
let posts = 100;

function run(sql: string): void {
  const result = session?.sql(sql);
  if (!result?.ok) throw new Error(result?.err ?? "PostgreSQL session unavailable.");
}

function scored(person: Person, rating: number, at: string, options: { venue?: string; visibility?: string; hidden?: boolean } = {}): string {
  const post = id(posts += 1);
  return `insert into public.social_posts(id,author_profile_id,author_handle,kind,visibility,body,area_slug,venue_id,comment_policy,moderation_state,moderated_at,created_at,author_name_hidden)
    values ('${post}','${profile(person)}','lot${person}','standard','${options.visibility ?? "friends"}','words','camden','${options.venue ?? PUB}','open','approved','${at}','${at}',${options.hidden ?? false});
    select public.attach_social_post_review('${post}','${profile(person)}',${rating});`;
}

const follow = (from: Person, to: Person) =>
  `insert into public.follows(follower_id,followee_id) values ('${profile(from)}','${profile(to)}');`;

beforeAll(async () => {
  if (skipReason) return;
  session = await startRlsSession();
  try {
    run(people.map((person) => `insert into public.profiles(id,handle) values ('${profile(person)}','lot${person}');`).join(""));
    run((["friend", "busy", "unfollowed", "blockedbyme", "blocksme", "suspended"] as const).map((person) => follow("me", person) + follow(person, "me")).join(""));
    run(follow("me", "ifollow") + follow("followsme", "me"));
    // A hundred followed profiles hold the lowest edge ids, so they fill the first list of authors and every friend is read in a later one.
    run(Array.from({ length: 100 }, (_, n) => `insert into public.profiles(id,handle) values ('${id(1000 + n)}','lotfiller${n}');
      insert into public.follows(id,follower_id,followee_id) values ('00000000-0000-4000-8000-${String(n).padStart(12, "0")}','${profile("me")}','${id(1000 + n)}');`).join(""));
    run(`delete from public.follows where follower_id = '${profile("unfollowed")}';
      insert into public.social_blocks(blocker_profile_id,blocked_profile_id)
      values ('${profile("me")}','${profile("blockedbyme")}'), ('${profile("blocksme")}','${profile("me")}');
      insert into public.private_social_accounts(clerk_user_id,profile_id,ownership_state)
      values ('lot-suspended','${profile("suspended")}','suspended');`);
    let sql = scored("friend", 2, "2026-10-01T10:00:00Z") + scored("friend", 1, "2026-09-01T10:00:00Z", { visibility: "public" });
    sql += scored("friend", 5, "2026-10-09T10:00:00Z", { visibility: "public", hidden: true });
    sql += scored("friend", 5, "2026-10-09T10:00:00Z", { visibility: "private" });
    for (const person of ["ifollow", "followsme", "unfollowed", "blockedbyme", "blocksme", "suspended"] as const) {
      sql += scored(person, 1, "2026-10-03T10:00:00Z") + scored(person, 1, "2026-10-04T10:00:00Z", { visibility: "public" });
    }
    for (let index = 0; index < 600; index += 1) {
      const at = new Date(Date.UTC(2026, 10, 1, 0, index)).toISOString();
      sql += scored("stranger", 5, at, { visibility: "public" }) + scored("busy", 4, at);
      // Linux takes at most 128 KiB in one argument of psql.
      if (index % 50 === 49) {
        run(sql);
        sql = "";
      }
    }
    sql += scored("stranger", 5, "2026-10-01T10:00:00Z", { visibility: "public", venue: "lot-stranger-pub" });
    run(sql);
    await session.reloadPostgrestSchema();
    vi.stubEnv("SUPABASE_URL", session.restBaseUrl);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", session.serviceRoleKey);
    vi.stubEnv("VERCEL_ENV", "preview");
    const base = session.restBaseUrl;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const requested = input instanceof Request ? input.url : String(input);
      if (new URL(requested).origin !== new URL(base).origin) throw new Error("Unexpected external HTTP request");
      requests.push(requested);
      if (failing && requested.includes(failing)) return Promise.resolve(Response.json({ message: "page failed" }, { status: 500 }));
      const local = requested.replace(`${base}/rest/v1`, base);
      return nativeFetch(input instanceof Request ? new Request(local, input) : local, init);
    });
    vi.resetModules();
    store = (await import("@/lib/socialPostReviewStore")).socialPostReviewStore();
    relationships = (await import("@/lib/socialRelationships.server")).socialRelationshipsWithProfiles;
  } catch (error) {
    await session.stop();
    session = undefined;
    throw error;
  }
}, 600_000);

afterAll(async () => {
  try { await session?.stop(); } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

describe.skipIf(skipReason !== null)("your lot on migrated PostgreSQL", () => {
  it("shows and counts mutual friends only, behind any number of other posts", async () => {
    requests = [];
    const { reviews, scores } = await store.lotVenue(me, PUB, 20);
    expect(new Set(reviews.map((review) => review.authorHandle))).toEqual(new Set(["lotbusy"]));
    expect(reviews).toHaveLength(20);
    expect(scores.map((score) => [score.authorHandle, score.rating]).sort()).toEqual([["lotbusy", 4], ["lotfriend", 2]]);
    // Two pages of scores and one read of the words shown, for any number of friends.
    expect(requests.filter((request) => request.includes("/social_posts?"))).toHaveLength(3);
    // A page sorted on the post's own id lets Postgres walk every post in id order.
    expect(requests.filter((request) => request.includes("order=id."))).toEqual([]);
  });

  it("ranks only the pubs that mutual friends scored", async () => {
    requests = [];
    expect((await store.lotRanking(me)).map((entry) => [entry.venueId, entry.averageRating, entry.raterCount, entry.raterHandles]))
      .toEqual([[PUB, 3, 2, ["lotbusy", "lotfriend"]]]);
    // Each read of posts names its authors. A read that names none visits every post.
    expect(requests.filter((request) => request.includes("/social_posts?") && !request.includes("author_profile_id=in."))).toEqual([]);
  });

  it("answers a list of profiles as the database function answers each pair", async () => {
    const everyone = [...people.map(profile), id(999)];
    const listed = everyone.map((other) => `('${other}'::uuid)`).join(",");
    const asked = session!.sql(`select string_agg(a.id || ' ' || b.id || ' ' || public.social_relationship_between_profiles(a.id, b.id), ',')
      from (values ${listed}) a(id), (values ${listed}) b(id)`);
    if (!asked.ok) throw new Error(asked.err);
    const database = new Map(asked.out.split(",").map((pair) => {
      const [reader, other, relationship] = pair.split(" ");
      return [`${reader} ${other}`, relationship];
    }));
    expect(new Set(database.values())).toEqual(new Set(["self", "blocked", "mutual", "not_mutual"]));

    for (const spelled of [(value: string) => value, (value: string) => value.toUpperCase()]) {
      for (const reader of everyone) {
        const answer = await relationships(spelled(reader), everyone.map(spelled));
        expect(answer === "unavailable" ? answer : Object.fromEntries(answer), reader)
          .toEqual(Object.fromEntries(everyone.map((other) => [spelled(other), database.get(`${reader} ${other}`)])));
      }
    }
  });

  it("fails when a page of scores cannot be read", async () => {
    failing = "id=gt.";
    try {
      await expect(store.lotVenue(me, PUB, 20)).rejects.toBeTruthy();
      await expect(store.lotRanking(me)).rejects.toBeTruthy();
    } finally {
      failing = "";
    }
  });
});
