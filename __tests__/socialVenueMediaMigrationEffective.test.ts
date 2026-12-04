import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession,
} from "./helpers/postgres";

const author = "00000000-0000-4000-8000-0000000000a1";
const reader = "00000000-0000-4000-8000-0000000000b2";
const venue = "venue-proof-crown";
const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const skipReason = postgresSkipReason();
let session: PostgresSession | undefined;

function db(): PostgresSession {
  if (!session) throw new Error("Missing disposable PostgreSQL session.");
  return session;
}

function scope(actor: string | null, venueId = venue, limit = 12): string {
  const viewer = actor === null ? "null" : `'${actor}'`;
  return `select coalesce(string_agg(id::text, ',' order by id), 'empty')
    from public.read_social_venue_posts(${viewer}, '${venueId}', ${limit});`;
}

function read(actor: string | null, venueId = venue, limit = 12): string {
  return db().sql(asServiceRole(scope(actor, venueId, limit)));
}

function makeMates() {
  db().sql(`insert into public.follows (follower_id, followee_id)
    values ('${author}', '${reader}'), ('${reader}', '${author}') on conflict do nothing;`);
}

beforeAll(async () => {
  if (skipReason) return;
  session = await startMigratedPostgres({ label: "venue-social-media", database: "pubmax_venue_social_media" });
  db().sql(`insert into public.profiles (id, handle) values ('${author}', 'alice'), ('${reader}', 'bob');`);

  const fixtures = [
    { n: 1, visibility: "public", approved: true },
    { n: 2, visibility: "friends", approved: true },
    { n: 3, visibility: "private", approved: true },
    { n: 4, visibility: "friends", approved: false },
    { n: 5, visibility: "friends", approved: false },
  ];
  for (const { n, visibility, approved } of fixtures) {
    const postId = id(n);
    db().sql(`insert into public.social_posts
      (id, author_profile_id, author_handle, kind, visibility, body, venue_id, comment_policy, moderation_state, moderated_at)
      values ('${postId}', '${author}', 'alice', 'standard', '${visibility}', 'A round', '${venue}', 'open', 'approved', now());`);
    if (n === 5) continue;
    const upload = db().sql(asServiceRole(`select upload_id from public.create_social_video_upload('${author}', 'video/mp4', 100);`));
    db().sql(asServiceRole(`update public.social_video_uploads set video_screened_at=now() where id='${upload}';`));
    db().sql(asServiceRole(`select * from public.attach_social_post_video('${postId}', '${author}', '${upload}', 100, 1);`));
    if (!approved) {
      db().sql(`update public.social_post_videos set review_state='held', reviewed_at=null where post_id='${postId}';`);
    }
  }
  for (const [number, moderation] of [[6, "approved"], [7, "pending"]] as const) {
    const mediaId = id(20 + number);
    const generation = id(30 + number);
    db().sql(`insert into public.social_post_media
      (id, generation, owner_profile_id, object_key, sha256, width, height, byte_size, moderation_state)
      values ('${mediaId}', '${generation}', '${author}', 'social/${mediaId}/${generation}/image.jpg',
        repeat('a',64), 60, 80, 100, '${moderation}');`);
    db().sql(`insert into public.social_posts
      (id, author_profile_id, author_handle, kind, visibility, body, venue_id, comment_policy,
        moderation_state, moderated_at, photo_media_id, photo_alt_text)
      values ('${id(number)}', '${author}', 'alice', 'standard', 'friends', '', '${venue}', 'open',
        'approved', now(), '${mediaId}', 'A pub doorway');`);
  }
});

afterAll(async () => { await session?.stop(); });

describe.skipIf(skipReason !== null)("0290 Social venue media", () => {
  it("shows approved media only under the exact venue and existing audience rules", () => {
    expect(read(null)).toBe("empty");
    expect(read(reader)).toBe("empty");
    expect(read(author)).toBe([id(1), id(2), id(3), id(6)].join(","));
    makeMates();
    expect(read(reader)).toBe([id(1), id(2), id(6)].join(","));
    expect(read(reader, "another-pub")).toBe("empty");
    expect(read(reader, venue, 1)).toBe(id(6));
    db().sql(asServiceRole(`select public.set_social_mute('${reader}', '${author}', true);`));
    expect(read(reader)).toBe("empty");
    db().sql(asServiceRole(`select public.set_social_mute('${reader}', '${author}', false);`));
    for (const [who, whom] of [[author, reader], [reader, author]]) {
      db().sql(asServiceRole(`select public.set_social_block('${who}', '${whom}', true);`));
      expect(read(reader)).toBe("empty");
      db().sql(asServiceRole(`select public.set_social_block('${who}', '${whom}', false);`));
      makeMates();
    }
  });

  it("denies the browser roles and rolls back without removing posts", () => {
    for (const role of ["anon", "authenticated"] as const) {
      expect(db().expectRefusal(asBrowserRole(role, reader, scope(reader)))).toMatch(/permission denied/);
    }
    db().applyFile(join(process.cwd(), "supabase/migrations/rollback/20261202001100_0290_social_venue_media_rollback.sql"));
    expect(db().sql("select to_regprocedure('public.read_social_venue_posts(uuid,text,integer)') is null;")).toBe("t");
    expect(db().sql("select count(*) from public.social_posts;")).toBe("7");
  });
});
