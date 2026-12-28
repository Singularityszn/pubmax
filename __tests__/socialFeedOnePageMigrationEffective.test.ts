import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const skipReason = postgresSkipReason();
const migrations = join(process.cwd(), "supabase/migrations");
const name = "20261227140000_0334_social_feed_one_page";
const circle = "20261227153000_0335_social_circle";
const forward = join(migrations, `${name}.sql`);
const rollback = join(migrations, "rollback", `${name}_rollback.sql`);
const id = (n: number) => `a3340000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const viewer = id(1);
const mutual = id(2);
const followed = id(3);
const stranger = id(4);
const blocked = id(5);
const blocker = id(6);
const muted = id(7);
const busy = id(8);
const filler = id(9);

type Post = { label: string; author: string; visibility?: string; area?: string; status?: string; moderation?: string; hiddenName?: boolean; minute: number };
const posts: Post[] = [
  { label: "mutual public", author: mutual, minute: 1 },
  { label: "mutual friends", author: mutual, visibility: "friends", minute: 2 },
  { label: "followed public", author: followed, minute: 3 },
  { label: "followed friends", author: followed, visibility: "friends", minute: 4 },
  { label: "followed hidden name", author: followed, hiddenName: true, minute: 5 },
  { label: "stranger public", author: stranger, minute: 6 },
  { label: "blocked by the reader", author: blocked, minute: 7 },
  { label: "blocks the reader", author: blocker, minute: 8 },
  { label: "muted", author: muted, minute: 9 },
  { label: "mutual pending", author: mutual, moderation: "pending", minute: 10 },
  { label: "mutual held", author: mutual, moderation: "needs_review", minute: 11 },
  { label: "mutual hidden", author: mutual, status: "hidden", minute: 12 },
  { label: "mutual removed", author: mutual, status: "removed", minute: 13 },
  { label: "mutual private", author: mutual, visibility: "private", minute: 14 },
  { label: "own public", author: viewer, area: "brixton", minute: 15 },
  { label: "own private", author: viewer, visibility: "private", minute: 16 },
  ...[1, 2, 3, 4, 5].map((n) => ({ label: `busy same minute ${n}`, author: busy, minute: 17 })),
  { label: "followed elsewhere", author: followed, area: "peckham", minute: 18 },
];
const postId = (index: number) => id(100 + index);
const labelOf = new Map(posts.map((post, index) => [postId(index), post.label]));
const busyNewestFirst = [5, 4, 3, 2, 1].map((n) => `busy same minute ${n}`);
let db: PostgresSession;

type Row = { id: string; created_at: string; venue_id: string | null };
/** Every page of a lane, two posts at a time, so a cursor lands inside the posts that share a minute. */
function lane(reader: string | null, laneName: string, area: string | null = null): Row[] {
  const rows: Row[] = [];
  let cursor = "null, null";
  for (;;) {
    const page = JSON.parse(db.sql(asServiceRole(`select coalesce(jsonb_agg(to_jsonb(post) order by post.ordinality), '[]')
      from public.read_social_post_feed(${reader ? `'${reader}'` : "null"}, '${laneName}', ${area ? `'${area}'` : "null"}, ${cursor}, 2)
      with ordinality post`))) as Row[];
    rows.push(...page);
    const last = page.at(-1);
    if (!last || page.length < 2) return rows;
    cursor = `'${last.created_at}', '${last.id}'`;
  }
}
const labels = (rows: Row[]) => rows.map((row) => labelOf.get(row.id));
const everyRead = () => [viewer, null].flatMap((reader) => [
  lane(reader, "following"), lane(reader, "discover"), lane(reader, "nearby", "camden"), lane(reader, "nearby", "peckham"),
]);
/** The first call in a session reads the catalogue, so the second call is the one counted. */
function pageBuffers(reader: string, laneName: string): number {
  const call = `public.read_social_post_feed('${reader}', '${laneName}', null, null, null, 21)`;
  const said = db.sql(asServiceRole(`select count(*) from ${call}; explain (analyze, buffers, format json) select * from ${call}`));
  const [{ Plan: plan }] = JSON.parse(said.slice(said.indexOf("[")));
  return plan["Shared Hit Blocks"] + plan["Shared Read Blocks"];
}

describe.skipIf(skipReason !== null)("the Social feed reads one page on PostgreSQL", () => {
  beforeAll(async () => {
    db = await startMigratedPostgres({ label: "social-feed-0334" });
    db.sql(`set session_replication_role = replica;
      insert into public.profiles(id, handle)
        select ('a3340000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'feed_' || n from generate_series(1, 9) n;
      insert into public.follows(follower_id, followee_id) values
        ('${viewer}','${mutual}'), ('${mutual}','${viewer}'), ('${viewer}','${followed}'), ('${viewer}','${blocked}'),
        ('${viewer}','${blocker}'), ('${viewer}','${muted}'), ('${viewer}','${busy}');
      insert into public.social_blocks(blocker_profile_id, blocked_profile_id) values ('${viewer}','${blocked}'), ('${blocker}','${viewer}');
      insert into public.social_mutes(muter_profile_id, muted_profile_id) values ('${viewer}','${muted}');
      ${posts.map((post, index) => `insert into public.social_posts(id, author_profile_id, author_handle, kind, visibility, status, body,
          area_slug, venue_id, comment_policy, moderation_state, moderated_at, created_at, author_name_hidden)
        values ('${postId(index)}', '${post.author}', 'feed', 'standard', '${post.visibility ?? "public"}', '${post.status ?? "visible"}', 'Pint',
          '${post.area ?? "camden"}', 'pub-${index}', 'open', '${post.moderation ?? "approved"}',
          ${post.moderation === "pending" ? "null" : "now()"}, timestamptz '2026-12-01 20:00+00' - interval '${post.minute} minutes', ${post.hiddenName ?? false});`).join("\n")}`);
  }, 300_000);
  afterAll(async () => { await db?.stop(); });

  it("shows each reader the posts the rules allow, in order, on every page", () => {
    expect(labels(lane(viewer, "following"))).toEqual([
      "mutual public", "mutual friends", "followed public", ...busyNewestFirst, "followed elsewhere",
    ]);
    expect(labels(lane(viewer, "discover"))).toEqual([
      "mutual public", "followed public", "followed hidden name", "stranger public", "own public", ...busyNewestFirst, "followed elsewhere",
    ]);
    expect(labels(lane(viewer, "nearby", "camden"))).toEqual([
      "mutual public", "followed public", "followed hidden name", "stranger public", ...busyNewestFirst,
    ]);
    expect(labels(lane(null, "following"))).toEqual([]);
    expect(labels(lane(null, "discover"))).toEqual([
      "mutual public", "followed public", "followed hidden name", "stranger public", "blocked by the reader", "blocks the reader", "muted",
      "own public", ...busyNewestFirst, "followed elsewhere",
    ]);
    const venues = new Map(lane(viewer, "following").map((row) => [labelOf.get(row.id), row.venue_id]));
    expect(venues.get("mutual public")).toBe("pub-0");
    expect(venues.get("followed public")).toBeNull();
  });

  it("shares only a follower's public post without its venue, and rolls back to following only", () => {
    const rows = lane(followed, "following");
    expect(labels(rows)).toEqual(["own public"]);
    expect(rows[0]?.venue_id).toBeNull();
    try {
      db.applyFile(join(migrations, "rollback", `${circle}_rollback.sql`));
      expect(lane(followed, "following")).toEqual([]);
    } finally {
      db.applyFile(join(migrations, `${circle}.sql`));
    }
    expect(lane(followed, "following")).toEqual(rows);
  });

  it("returns the rows of the feed it replaces and reads fewer pages of the table", () => {
    try {
      const after = everyRead();
      db.applyFile(rollback);
      expect(everyRead()).toEqual(after);
      db.sql(`insert into public.social_posts(author_profile_id, author_handle, kind, visibility, body, area_slug, comment_policy, moderated_at, created_at)
        select '${filler}', 'feed', 'standard', 'public', 'Pint', 'camden', 'open', now(), timestamptz '2026-11-01 20:00+00' - n * interval '1 minute'
        from generate_series(1, 4000) n; analyze public.social_posts;`);
      const before = { discover: pageBuffers(viewer, "discover"), following: pageBuffers(viewer, "following") };
      db.applyFile(forward);
      expect(pageBuffers(viewer, "discover") * 10).toBeLessThan(before.discover);
      expect(pageBuffers(viewer, "following") * 10).toBeLessThan(before.following);
    } finally {
      db.applyFile(forward);
      db.applyFile(join(migrations, `${circle}.sql`));
    }
  });
});
