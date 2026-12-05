// Effective PostgreSQL proof for 0183 (Social post videos).
//
// An upload intent belongs to one owner, carries a checked type and size, and
// binds once to that owner's own post. A video reads back to its author at
// once and to anybody else only after a moderator approves it. Browser roles
// hold nothing, and the rollback takes every table and function away.

import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  asBrowserRole,
  asServiceRole,
  postgresSkipReason,
  startMigratedPostgres,
  type PostgresSession,
} from "./helpers/postgres";

const skipReason = postgresSkipReason();

const ROLLBACK = join(
  process.cwd(),
  "supabase/migrations/rollback/20261017140000_0183_social_post_videos_rollback.sql",
);
const STORIES_ROLLBACK = join(
  process.cwd(),
  "supabase/migrations/rollback/20261202000200_0288_social_stories_rollback.sql",
);
const SHORT_VIDEO_ROLLBACK = join(
  process.cwd(),
  "supabase/migrations/rollback/20261201191715_0286_social_short_video_rollback.sql",
);
const SHORT_VIDEO = join(process.cwd(), "supabase/migrations/20261201191715_0286_social_short_video.sql");
const LEGACY_VIDEO = "20000000-0000-4000-8000-000000000003";
const LEGACY_BOTH = "20000000-0000-4000-8000-000000000004";
const NEW_PHOTO = "30000000-0000-4000-8000-000000000002";
const LEGACY_PHOTO = "30000000-0000-4000-8000-000000000001";
const CREATE_SHORT_VIDEO = "create_social_short_video_post";

const ALICE = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const ALICE_POST = "20000000-0000-4000-8000-000000000001";
const BOB_POST = "20000000-0000-4000-8000-000000000002";

let database: PostgresSession | null = null;
let aliceUpload = "";

function db(): PostgresSession {
  if (!database) throw new Error("PostgreSQL session unavailable.");
  return database;
}

function upload(owner: string, type: string, bytes: number): string {
  return asServiceRole(`select upload_id || '|' || object_key from public.create_social_video_upload('${owner}', '${type}', ${bytes});`);
}

function attach(post: string, owner: string, uploadId: string, bytes: number, duration = "42.5"): string {
  return asServiceRole(`select review_state from public.attach_social_post_video('${post}', '${owner}', '${uploadId}', ${bytes}, ${duration});`);
}

function visible(post: string, viewer: string): string {
  return db().sql(asServiceRole(
    `select coalesce(string_agg(review_state, ','), 'none') from public.read_social_post_videos(array['${post}']::uuid[], '${viewer}');`,
  ));
}

function createClip(uploadId: string, options: { author?: string; duration?: number; key?: string } = {}): string {
  return `select id from public.${CREATE_SHORT_VIDEO}(
    '${options.author ?? ALICE}', 'alice', 'standard', 'friends', '', null, null, '{}',
    'open', false, '${options.key ?? "prepare-short-video-1"}', repeat('a',64),
    '${uploadId}', 100, 98, ${options.duration ?? 1}
  );`;
}

beforeAll(async () => {
  if (skipReason) return;
  database = await startMigratedPostgres({ label: "post-videos", database: "pubmax_post_videos" });
  database.applyFile(join(process.cwd(), "supabase/migrations/rollback/20261204210000_0302_social_direct_publication_rollback.sql"));
  db().applyFile(STORIES_ROLLBACK);
  db().applyFile(SHORT_VIDEO_ROLLBACK);
  db().sql(`insert into public.profiles (id, handle) values ('${ALICE}', 'alice'), ('${BOB}', 'bob');`);
  for (const [id, author, handle] of [[ALICE_POST, ALICE, "alice"], [BOB_POST, BOB, "bob"], [LEGACY_VIDEO, ALICE, "alice"], [LEGACY_BOTH, BOB, "bob"]]) {
    db().sql(
      "insert into public.social_posts (id, author_profile_id, author_handle, kind, visibility, body, comment_policy) " +
        `values ('${id}', '${author}', '${handle}', 'standard', 'friends', 'Reel', 'open');`,
    );
  }
  db().sql(`insert into public.social_post_media
    (id,generation,owner_profile_id,object_key,sha256,width,height,byte_size)
    values ('${LEGACY_PHOTO}','${LEGACY_PHOTO}','${BOB}',
      'social/${LEGACY_PHOTO}/${LEGACY_PHOTO}/image.jpg',repeat('a',64),1,1,10),
      ('${NEW_PHOTO}','${NEW_PHOTO}','${BOB}',
      'social/${NEW_PHOTO}/${NEW_PHOTO}/image.jpg',repeat('b',64),1,1,10);
    update public.social_posts set photo_media_id='${LEGACY_PHOTO}',photo_alt_text='A pub' where id='${LEGACY_BOTH}';`);
  for (const [post, owner] of [[LEGACY_VIDEO, ALICE], [LEGACY_BOTH, BOB]]) {
    const [id] = db().sql(upload(owner!, "video/mp4", 100)).split("|");
    db().sql(attach(post!, owner!, id!, 100));
    db().sql(asServiceRole(`select public.review_social_post_video('${post}', 'approved');`));
  }
  db().applyFile(SHORT_VIDEO);
}, 300_000);

afterAll(async () => {
  await database?.stop();
  database = null;
});

describe.skipIf(skipReason !== null)("0183 social post videos", () => {
  it("backfills existing videos and preserves both legacy attachments through owner edits", () => {
    for (const post of [LEGACY_VIDEO, LEGACY_BOTH]) {
      expect(db().sql(`select has_video from public.social_posts where id='${post}';`)).toBe("t");
      db().sql(`update public.social_posts set body='',visibility='private',photo_media_id=photo_media_id where id='${post}';`);
      expect(visible(post, post === LEGACY_BOTH ? BOB : ALICE)).toBe("approved");
    }
    expect(db().sql(`select photo_media_id from public.social_posts where id='${LEGACY_BOTH}';`)).toBe(LEGACY_PHOTO);
    expect(db().sql(`select count(*) from public.social_post_videos where post_id in ('${LEGACY_VIDEO}','${LEGACY_BOTH}');`)).toBe("2");
    expect(db().expectRefusal(`update public.social_posts set photo_media_id='${NEW_PHOTO}' where id='${LEGACY_BOTH}';`))
      .toMatch(/photos or one video/);
    const [id] = db().sql(upload(BOB, "video/mp4", 100)).split("|");
    db().sql(`update public.social_posts set photo_media_id='${NEW_PHOTO}',photo_alt_text='Another pub' where id='${BOB_POST}';`);
    expect(db().expectRefusal(attach(BOB_POST, BOB, id!, 100))).toMatch(/photos or one video/);
    db().sql(`update public.social_posts set photo_media_id=null,photo_alt_text=null where id='${BOB_POST}';`);
    expect(db().expectRefusal(attach(LEGACY_BOTH, BOB, id!, 100))).toMatch(/photos or one video/);
    expect(db().sql(`select claimed_post_id is null from public.social_video_uploads where id='${id}';`)).toBe("t");
    expect(db().expectRefusal(asServiceRole(`select * from public.attach_social_post_extra_photo(
      '${LEGACY_BOTH}','${BOB}',gen_random_uuid(),2,repeat('b',64),1,1,10,'Another pub');`)))
      .toMatch(/photos or one video/);
    db().sql(`delete from public.social_video_uploads where id='${id}';`);
    expect(db().expectRefusal(`insert into public.social_posts
      (author_profile_id,author_handle,kind,visibility,body,has_video,photo_media_id,photo_alt_text)
      values ('${BOB}','bob','standard','friends','New mixed post',true,'${LEGACY_PHOTO}','A pub');`))
      .toMatch(/photos or one video/);
  });

  it("opens an upload intent with a server-made key for a listed type and size", () => {
    const [id, key] = db().sql(upload(ALICE, "video/mp4", 5_000_000)).split("|");
    aliceUpload = id!;
    expect(key).toBe(`social-video/${id}/video.mp4`);
    expect(db().sql(upload(ALICE, "video/quicktime", 10)).split("|")[1]).toMatch(/video\.mov$/);
  });

  it("refuses an unlisted type, an empty or oversize file, and a sixth open intent", () => {
    expect(db().expectRefusal(upload(ALICE, "video/x-msvideo", 10))).toMatch(/invalid Social video type/);
    expect(db().expectRefusal(upload(ALICE, "video/mp4", 0))).toMatch(/invalid Social video size/);
    expect(db().expectRefusal(upload(ALICE, "video/mp4", 104_857_601))).toMatch(/invalid Social video size/);
    for (let i = 0; i < 3; i += 1) db().sql(upload(ALICE, "video/webm", 10));
    expect(db().expectRefusal(upload(ALICE, "video/webm", 10))).toMatch(/too many open/);
  });

  it("binds an intent once, to its owner's own post, within its declared size", () => {
    expect(db().expectRefusal(attach(BOB_POST, ALICE, aliceUpload, 100))).toMatch(/post not found/);
    expect(db().expectRefusal(attach(ALICE_POST, BOB, aliceUpload, 100))).toMatch(/post not found/);
    expect(db().expectRefusal(attach(ALICE_POST, ALICE, aliceUpload, 5_000_001))).toMatch(/invalid Social video size/);
    expect(db().expectRefusal(attach(ALICE_POST, ALICE, aliceUpload, 100, "601"))).toMatch(/invalid Social video duration/);
    expect(db().sql(attach(ALICE_POST, ALICE, aliceUpload, 4_900_000))).toBe("held");
    // A retried post re-attaches the same upload to the same post and gets the
    // video already there, rather than a refusal it could never get past.
    expect(db().sql(attach(ALICE_POST, ALICE, aliceUpload, 100))).toBe("held");
    expect(db().sql(asServiceRole(`select count(*) from public.social_post_videos where post_id = '${ALICE_POST}';`))).toBe("1");
    // Anybody else naming that upload still gets nothing.
    expect(db().expectRefusal(attach(BOB_POST, BOB, aliceUpload, 100))).toMatch(/upload not found/);
  });

  it("refuses an expired intent", () => {
    const [id] = db().sql(upload(BOB, "video/mp4", 100)).split("|");
    db().sql(`update public.social_video_uploads set expires_at = now() - interval '1 second' where id = '${id}';`);
    expect(db().expectRefusal(attach(BOB_POST, BOB, id!, 50))).toMatch(/upload not found/);
  });

  it("shows a held video to its author only, and to everybody once approved", () => {
    expect(visible(ALICE_POST, ALICE)).toBe("held");
    expect(visible(ALICE_POST, BOB)).toBe("none");
    expect(db().sql(asServiceRole("select count(*) from public.read_held_social_post_videos(50);"))).toBe("1");
    expect(db().sql(asServiceRole(`select public.review_social_post_video('${ALICE_POST}', 'approved');`))).toBe("t");
    expect(visible(ALICE_POST, BOB)).toBe("approved");
    expect(db().sql(asServiceRole("select count(*) from public.read_held_social_post_videos(50);"))).toBe("0");
    // 0228: a reviewed video is not reviewed again, so a stale tab cannot overturn it.
    expect(db().sql(asServiceRole(`select public.review_social_post_video('${ALICE_POST}', 'rejected');`))).toBe("f");
    expect(visible(ALICE_POST, BOB)).toBe("approved");
    expect(db().expectRefusal(asServiceRole(`select public.review_social_post_video('${ALICE_POST}', 'maybe');`))).toMatch(/invalid Social video decision/);
  });

  it("excludes removed videos before applying the oldest-first queue limit", () => {
    db().sql(`update public.social_post_videos set review_state='held',reviewed_at=null,created_at='2020-01-01' where post_id='${LEGACY_BOTH}';
      update public.social_posts set status='removed' where id='${LEGACY_BOTH}';
      update public.social_post_videos set review_state='held',reviewed_at=null,created_at='2020-01-02' where post_id='${LEGACY_VIDEO}';`);
    try {
      expect(db().sql(asServiceRole("select post_id from public.read_held_social_post_videos(1);"))).toBe(LEGACY_VIDEO);
    } finally {
      db().sql(`update public.social_posts set status='visible' where id='${LEGACY_BOTH}';
        update public.social_post_videos set review_state='approved',reviewed_at=now() where post_id in ('${LEGACY_BOTH}','${LEGACY_VIDEO}');`);
    }
  });

  it("gives browser roles nothing on the tables or the functions", () => {
    for (const role of ["anon", "authenticated"] as const) {
      for (const table of ["social_video_uploads", "social_post_videos"]) {
        expect(db().sql(`select has_table_privilege('${role}', 'public.${table}', 'select,insert,update,delete');`)).toBe("f");
      }
      for (const fn of [
        "create_social_video_upload(uuid,text,bigint)",
        "attach_social_post_video(uuid,uuid,uuid,bigint,numeric)",
        "read_social_post_videos(uuid[],uuid)",
        "review_social_post_video(uuid,text)",
        "read_held_social_post_videos(integer)",
        `${CREATE_SHORT_VIDEO}(uuid,text,text,text,text,text,text,text[],text,boolean,text,text,uuid,bigint,bigint,numeric)`,
      ]) {
        expect(db().sql(`select has_function_privilege('${role}', 'public.${fn}', 'execute');`)).toBe("f");
      }
      expect(db().expectRefusal(asBrowserRole(role, ALICE, "select * from public.social_post_videos;"))).toMatch(/permission denied/);
    }
  });

  it("publishes a captionless clip atomically, with one owner and one post", () => {
    const [id] = db().sql(upload(ALICE, "video/mp4", 100)).split("|");
    expect(db().expectRefusal(asServiceRole(createClip(id!, { author: BOB })))).toMatch(/upload not found/);
    expect(db().expectRefusal(asServiceRole(createClip(id!, { duration: 61 })))).toMatch(/invalid Social video limits/);
    expect(db().sql("select count(*) from public.social_posts;")).toBe("4");
    for (const role of ["anon", "authenticated"] as const) {
      expect(db().expectRefusal(asBrowserRole(role, ALICE, createClip(id!)))).toMatch(/permission denied/);
    }

    const postId = db().sql(asServiceRole(createClip(id!)));
    expect(db().sql(asServiceRole(createClip(id!)))).toBe(postId);
    expect(db().expectRefusal(asServiceRole(createClip(id!, { key: "other-short-video-1" })))).toMatch(/upload not found/);
    expect(db().sql(asServiceRole(`select body = '' and has_video from public.social_posts where id = '${postId}';`))).toBe("t");
    expect(db().sql(asServiceRole(`select object_key from public.read_social_post_videos(array['${postId}']::uuid[], '${ALICE}');`))).toBe(`social-video/${id}/clip.mp4`);
    expect(visible(postId, BOB)).toBe("none");
    expect(db().sql(asServiceRole(`select public.review_social_post_video('${postId}', 'approved');`))).toBe("t");
    expect(visible(postId, BOB)).toBe("approved");
    expect(db().sql(asServiceRole(`select source_cleanup_due from public.social_video_uploads where id = '${id}';`))).toBe("t");

    db().applyFile(SHORT_VIDEO_ROLLBACK);
    expect(db().sql(`select body <> '' from public.social_posts where id = '${postId}';`)).toBe("t");
    expect(visible(postId, ALICE)).toBe("approved");
    expect(db().sql(`select photo_media_id from public.social_posts where id='${LEGACY_BOTH}';`)).toBe(LEGACY_PHOTO);
    expect(visible(LEGACY_BOTH, BOB)).toBe("approved");
    expect(db().sql(`select body <> '' from public.social_posts where id='${LEGACY_VIDEO}';`)).toBe("t");
  });

  it("rolls back to no tables and no functions, and a second rollback is a no-op", () => {
    db().applyFile(ROLLBACK);
    db().applyFile(ROLLBACK);
    expect(db().sql("select to_regclass('public.social_post_videos') is null and to_regclass('public.social_video_uploads') is null;")).toBe("t");
    expect(db().sql("select count(*) from pg_proc where proname like '%social%video%';")).toBe("0");
    expect(db().sql("select count(*) from public.social_posts;")).toBe("5");
  });
});
