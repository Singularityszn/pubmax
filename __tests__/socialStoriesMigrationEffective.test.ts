import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const AUTHOR = "00000000-0000-4000-8000-0000000000a1";
const FOLLOWER = "00000000-0000-4000-8000-0000000000b2";
const STRANGER = "00000000-0000-4000-8000-0000000000e5";
const STORY = "10000000-0000-4000-8000-000000000001";
const CLIP = "10000000-0000-4000-8000-000000000002";
const CREW = "10000000-0000-4000-8000-000000000003";
const SKIP = postgresSkipReason();
let db: PostgresSession;

beforeAll(async () => {
  if (SKIP) return;
  db = await startMigratedPostgres({ label: "social-stories" });
  db.applyFile(join(process.cwd(), "supabase/migrations/rollback/20261204210000_0302_social_direct_publication_rollback.sql"));
  db.sql(`
    insert into public.profiles (id, handle) values ('${AUTHOR}', 'alice'), ('${FOLLOWER}', 'bob'), ('${STRANGER}', 'eve');
    insert into public.private_social_accounts (id, profile_id, clerk_user_id)
      values ('${AUTHOR}', '${AUTHOR}', 'author'), ('${FOLLOWER}', '${FOLLOWER}', 'follower'), ('${STRANGER}', '${STRANGER}', 'stranger');
    insert into public.follows (follower_id, followee_id) values ('${FOLLOWER}', '${AUTHOR}');
  `);
}, 300_000);
afterAll(async () => db?.stop());

const read = (viewer: string) => `select id from public.read_social_stories('${viewer}', '${STORY}');`;
const action = (viewer: string, kind: string) => `select public.act_on_social_story('${viewer}', '${STORY}', '${kind}');`;

describe.skipIf(SKIP !== null)("Social story access on PostgreSQL", () => {
  it("consumes story uploads once, frees capacity, and retains raw sources until expiry", async () => {
    const uploads: string[] = [];
    const createUpload = () => db.sql(asServiceRole(`select upload_id from public.create_social_video_upload('${AUTHOR}', 'video/mp4', 100);`));
    const reserve = () => {
      const id = randomUUID();
      db.sql(asServiceRole(`insert into public.social_stories (id, author_profile_id, kind, request_digest, duration_seconds)
        values ('${id}', '${AUTHOR}', 'video', repeat('b', 64), 15);`));
      return id;
    };
    const complete = (story: string, upload: string, author = AUTHOR) => asServiceRole(
      `select public.complete_social_story_upload('${author}', '${story}', 'pending', '${upload}');`,
    );
    for (let index = 0; index < 5; index++) uploads.push(createUpload());
    expect(db.expectRefusal(asServiceRole(`select * from public.create_social_video_upload('${AUTHOR}', 'video/mp4', 100);`)))
      .toMatch(/too many open Social video uploads/);
    const first = reserve();
    expect(db.sql(complete(first, uploads[0]!, FOLLOWER))).toBe("f");
    expect(db.sql(asServiceRole(`select public.complete_social_story_upload('${AUTHOR}', '${first}', 'pending');`))).toBe("f");
    const foreignUpload = db.sql(asServiceRole(`select upload_id from public.create_social_video_upload('${FOLLOWER}', 'video/mp4', 100);`));
    expect(db.expectRefusal(complete(first, foreignUpload))).toMatch(/Social video upload not found/);
    const expiry = db.sql(`select expires_at from public.social_video_uploads where id = '${uploads[0]}';`);
    expect(db.sql(complete(first, uploads[0]!))).toBe("t");
    expect(db.sql(complete(first, uploads[0]!))).toBe("f");
    expect(db.sql(asServiceRole(`select id from public.read_social_stories('${AUTHOR}', '${first}');`))).toBe(first);
    expect(db.sql(`select expires_at from public.social_video_uploads where id = '${uploads[0]}';`)).toBe(expiry);
    uploads.push(createUpload());
    for (const upload of uploads.slice(1)) expect(db.sql(complete(reserve(), upload))).toBe("t");
    expect(db.sql(`select count(*) from public.social_video_uploads
      where owner_profile_id = '${AUTHOR}' and claimed_post_id is null and source_cleanup_due and expires_at > now();`)).toBe("6");
    const unclaimed = createUpload();
    const contenders = [reserve(), reserve()];
    const results = await Promise.all(contenders.map((story) => db.attempt(complete(story, unclaimed))));
    expect(results.filter(({ ok }) => ok)).toHaveLength(1);
    expect(results.find(({ ok }) => !ok)?.said).toMatch(/Social video upload not found/);
    const post = randomUUID();
    db.sql(`insert into public.social_posts (id, author_profile_id, author_handle, kind, visibility, body, comment_policy)
      values ('${post}', '${AUTHOR}', 'alice', 'standard', 'friends', 'A clip', 'open');`);
    const attach = (upload: string) => asServiceRole(
      `select post_id from public.attach_social_post_video('${post}', '${AUTHOR}', '${upload}', 100, 15);`,
    );
    expect(db.expectRefusal(attach(uploads[0]!))).toMatch(/Social video upload not found/);
    expect(db.expectRefusal(asServiceRole(`select id from public.create_social_short_video_post(
      '${AUTHOR}', 'alice', 'standard', 'friends', '', null, null, '{}', 'open', false,
      'story-consumed-upload', repeat('c',64), '${uploads[0]}', 100, 98, 15);`)))
      .toMatch(/Social video upload not found/);
    const ordinary = createUpload();
    expect(db.sql(attach(ordinary))).toBe(post);
    expect(db.sql(attach(ordinary))).toBe(post);
    expect(db.expectRefusal(complete(reserve(), ordinary))).toMatch(/Social video upload not found/);
    const photo = randomUUID();
    db.sql(`insert into public.social_stories (id, author_profile_id, kind, request_digest)
      values ('${photo}', '${AUTHOR}', 'photo', repeat('a', 64));`);
    expect(db.sql(asServiceRole(`select public.complete_social_story_upload('${AUTHOR}', '${photo}', 'approved');`))).toBe("t");
    db.sql(`delete from public.social_stories where author_profile_id = '${AUTHOR}';`);
    expect(db.sql(`select count(*) from public.social_video_uploads
      where owner_profile_id = '${AUTHOR}' and claimed_post_id is null and expires_at > now();`)).toBe("7");
    db.sql(`update public.social_video_uploads set expires_at = now() - interval '1 second'
      where owner_profile_id = '${AUTHOR}' and claimed_post_id is null;`);
    expect(db.sql(asServiceRole(`select count(*) from public.social_video_uploads
      where claimed_post_id is null and expires_at < now() and owner_profile_id = '${AUTHOR}';`))).toBe("7");
    db.sql(`delete from public.social_posts where id = '${post}';
      delete from public.social_video_uploads where owner_profile_id = '${AUTHOR}' or id = '${foreignUpload}';`);
  });

  it("preserves new reports against stale approval and rejection, including concurrent review", async () => {
    // The review contract requires a fresh decision to leave reports from later revisions intact.
    for (const kind of ["photo", "video"]) {
      const id = randomUUID();
      db.sql(`insert into public.social_stories (id, author_profile_id, kind, request_digest, state, duration_seconds)
        values ('${id}', '${AUTHOR}', '${kind}', repeat('e', 64), 'pending', ${kind === "video" ? 15 : "null"});`);
      const revision = () => db.sql(asServiceRole(`select review_revision from public.social_stories_for_review() where id = '${id}';`));
      const decide = (version: string, decision = "approved") => asServiceRole(
        `select public.review_social_story('${id}', '${decision}', ${version});`,
      );
      const original = revision();
      expect(original).toBe("0");
      expect(db.sql(decide(original))).toBe("t");
      const report = (viewer: string) => asServiceRole(`select public.act_on_social_story('${viewer}', '${id}', 'report');`);
      expect(db.sql(report(FOLLOWER))).toBe("t");
      expect(revision()).toBe("2");
      for (const decision of ["approved", "rejected"]) expect(db.sql(decide(original, decision))).toBe("f");
      expect(db.sql(`select count(*) from public.social_story_activity where story_id = '${id}' and reported_at is not null;`)).toBe("1");
      db.sql(`insert into public.follows (follower_id, followee_id) values ('${STRANGER}', '${AUTHOR}') on conflict do nothing;`);
      const [reviewed, reported] = await Promise.all([db.sqlAsync(decide("2")), db.sqlAsync(report(STRANGER))]);
      expect(reported).toBe("t");
      expect(["t", "f"]).toContain(reviewed);
      expect(revision()).toBe(reviewed === "t" ? "4" : "3");
      expect(db.sql(`select reported_at is not null from public.social_story_activity where story_id = '${id}' and viewer_profile_id = '${STRANGER}';`)).toBe("t");
      expect(db.sql(asServiceRole(`select reported from public.social_stories_for_review() where id = '${id}';`))).toBe("t");
      expect(db.sql(decide(revision(), "rejected"))).toBe("t");
      expect(revision()).toBe("");
      expect(db.sql(`select state from public.social_stories where id = '${id}';`)).toBe("rejected");
      expect(db.sql(`select count(*) from public.social_story_activity where story_id = '${id}' and reported_at is not null;`)).toBe("0");
      db.sql(`delete from public.social_stories where id = '${id}';`);
    }
    db.sql(`delete from public.follows where follower_id = '${STRANGER}' and followee_id = '${AUTHOR}';`);
  });

  it("checks access at every read and write, expires media, and rolls back its schema", () => {
    expect(db.sql(asServiceRole(read(FOLLOWER)))).toBe("");
    db.sql(`insert into public.social_stories (id, author_profile_id, kind, request_digest, state)
      values ('${STORY}', '${AUTHOR}', 'photo', '${"a".repeat(64)}', 'approved');`);
    expect(db.sql(asServiceRole(read(FOLLOWER)))).toBe(STORY);
    expect(db.sql(asServiceRole(read(STRANGER)))).toBe("");
    db.sql(`
      insert into public.plans (id, title, start_time, status, social_owner_account_id)
        values ('${CREW}', 'Proof crew', now(), 'active', '${AUTHOR}');
      insert into public.social_crews (id, plan_id, owner_account_id) values ('${CREW}', '${CREW}', '${AUTHOR}');
      insert into public.plan_crew_members (id, plan_id, name, token_hash, status, social_account_id)
        values ('${AUTHOR}', '${CREW}', 'Author', '${"1".repeat(64)}', 'in', '${AUTHOR}'),
               ('${STRANGER}', '${CREW}', 'Guest', '${"2".repeat(64)}', 'in', '${STRANGER}');
      insert into public.social_crew_members (crew_id, social_account_id, plan_member_id, role)
        values ('${CREW}', '${AUTHOR}', '${AUTHOR}', 'owner'), ('${CREW}', '${STRANGER}', '${STRANGER}', 'member');
    `);
    expect(db.sql(asServiceRole(read(STRANGER)))).toBe(STORY);
    db.sql(`update public.social_crew_members set state = 'left', ended_at = now() where social_account_id = '${STRANGER}';`);
    expect(db.sql(asServiceRole(read(STRANGER)))).toBe("");
    expect(db.sql(asServiceRole(action(STRANGER, "seen")))).toBe("f");
    expect(db.sql(asServiceRole(action(FOLLOWER, "delete")))).toBe("f");
    expect(db.sql(asServiceRole(action(FOLLOWER, "seen")))).toBe("t");
    expect(db.sql(asServiceRole(action(FOLLOWER, "seen")))).toBe("t");
    const viewers = (who: string) => `select handle from public.read_social_story_viewers('${who}', '${STORY}');`;
    expect(db.sql(asServiceRole(viewers(AUTHOR)))).toBe("bob");
    expect(db.sql(asServiceRole(viewers(STRANGER)))).toBe("");

    db.sql(`update public.profiles set visibility = 'private' where id = '${AUTHOR}';`);
    expect(db.sql(asServiceRole(read(FOLLOWER)))).toBe("");
    db.sql(`insert into public.follows (follower_id, followee_id) values ('${AUTHOR}', '${FOLLOWER}');`);
    expect(db.sql(asServiceRole(read(FOLLOWER)))).toBe(STORY);
    db.sql(`select public.set_social_mute('${FOLLOWER}', '${AUTHOR}', true);`);
    expect(db.sql(asServiceRole(read(FOLLOWER)))).toBe("");
    db.sql(`select public.set_social_mute('${FOLLOWER}', '${AUTHOR}', false);`);
    db.sql(`select public.set_social_block('${AUTHOR}', '${FOLLOWER}', true);`);
    expect(db.sql(asServiceRole(read(FOLLOWER)))).toBe("");
    db.sql(`select public.set_social_block('${AUTHOR}', '${FOLLOWER}', false);`);
    db.sql(`insert into public.follows (follower_id, followee_id) values ('${AUTHOR}', '${FOLLOWER}'), ('${FOLLOWER}', '${AUTHOR}') on conflict do nothing;`);
    expect(db.sql(asServiceRole(action(FOLLOWER, "report")))).toBe("t");
    expect(db.sql(asServiceRole(read(FOLLOWER)))).toBe("");
    expect(db.sql(asServiceRole(read(AUTHOR)))).toBe(STORY);
    expect(db.sql(asServiceRole(`select reported from public.social_stories_for_review() where id = '${STORY}';`))).toBe("t");
    expect(db.sql(asServiceRole(`select public.review_social_story('${STORY}', 'approved', 1);`))).toBe("t");
    expect(db.sql(asServiceRole(read(FOLLOWER)))).toBe("");

    db.sql(`insert into public.social_stories (id, author_profile_id, kind, request_digest, duration_seconds)
      values ('${CLIP}', '${AUTHOR}', 'video', '${"b".repeat(64)}', 15);`);
    const upload = db.sql(asServiceRole(`select upload_id from public.create_social_video_upload('${AUTHOR}', 'video/mp4', 100);`));
    const completeClip = (state: string) => `select public.complete_social_story_upload('${AUTHOR}', '${CLIP}', '${state}', '${upload}');`;
    expect(db.sql(asServiceRole(completeClip("approved")))).toBe("f");
    expect(db.sql(asServiceRole(completeClip("pending")))).toBe("t");
    const clipState = (viewer: string) => `select state from public.read_social_stories('${viewer}', '${CLIP}');`;
    expect(db.sql(asServiceRole(clipState(AUTHOR)))).toBe("pending");
    expect(db.sql(asServiceRole(clipState(FOLLOWER)))).toBe("");
    expect(db.sql(asServiceRole(`select public.review_social_story('${CLIP}', 'approved', 0);`))).toBe("t");
    expect(db.sql(asServiceRole(clipState(FOLLOWER)))).toBe("approved");

    for (const role of ["anon", "authenticated"] as const) {
      for (const sql of [read(AUTHOR), viewers(AUTHOR), action(AUTHOR, "delete"), completeClip("approved"),
        "select * from public.social_stories", "select * from public.social_story_activity", "select * from public.social_stories_for_review()",
        `select public.review_social_story('${STORY}', 'approved', 1)`, "select * from public.social_stories_for_cleanup(10)"]) {
        expect(db.expectRefusal(asBrowserRole(role, AUTHOR, sql))).toMatch(/permission denied/);
      }
    }
    expect(db.sql(asServiceRole(action(AUTHOR, "delete")))).toBe("t");
    expect(db.sql(asServiceRole(read(AUTHOR)))).toBe("");
    db.sql(`update public.social_stories set state = 'approved', created_at = now() - interval '25 hours' where id = '${STORY}';`);
    expect(db.sql(asServiceRole(read(AUTHOR)))).toBe("");
    expect(db.sql(asServiceRole(action(FOLLOWER, "seen")))).toBe("f");
    expect(db.sql(asServiceRole(`select id from public.social_stories_for_cleanup(10);`))).toBe(STORY);
    db.sql(`update public.profiles set tombstoned_at = now() where id = '${STRANGER}';`);
    expect(db.expectRefusal(asServiceRole(`insert into public.social_stories (author_profile_id, kind, request_digest)
      values ('${STRANGER}', 'photo', '${"d".repeat(64)}');`))).toMatch(/author_account_deleted/);
    db.applyFile(join(process.cwd(), "supabase/migrations/rollback/20261202000200_0288_social_stories_rollback.sql"));
    expect(db.expectRefusal(asServiceRole(read(AUTHOR)))).toMatch(/does not exist/);
  });
});
