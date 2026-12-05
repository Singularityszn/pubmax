import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";
const migrations = join(process.cwd(), "supabase/migrations");
const name = "20261205130000_0303_social_direct_publication";
const forward = join(migrations, name + ".sql");
const rollback = join(migrations, "rollback", name + "_rollback.sql");
const skipReason = postgresSkipReason();
const alice = "a2920000-0000-4000-8000-000000000001";
const bob = "a2920000-0000-4000-8000-000000000002";
const staff = "a2920000-0000-4000-8000-000000000003";
const moderator = "a2920000-0000-4000-8000-000000000004";
let db: PostgresSession;
beforeAll(async () => {
  if (skipReason) return;
  db = await startMigratedPostgres({ label: "social-direct-publication-rolling-deploy" });
  db.sql(`
    insert into public.profiles(id, handle)
    values ('${alice}', 'pubalice'), ('${bob}', 'pubbob'), ('${moderator}', 'pubmod');
    insert into public.private_social_staff_roles(id, profile_id, display_name, role, active)
    values ('${staff}', '${moderator}', 'Example moderator', 'moderator', true);
  `);
}, 300_000);
afterAll(async () => db?.stop());
function service(statement: string): string {
  return db.sql(asServiceRole(statement));
}
function textPost(body: string): string {
  return service(`select id from public.create_social_post(
    '${alice}','pubalice','standard','public','${body}',null,null,'{}','open',
    null,null,null,null,null,null,null,'{}'
  );`);
}
function state(id: string): string {
  return db.sql(`select moderation_state from public.social_posts where id='${id}';`);
}
describe.skipIf(skipReason !== null)("Migration 0303 and the deployed app", () => {
  it("shows the legacy video completion remains private until review", () => {
    db.applyFile(rollback);
    try {
      const upload = service(`select upload_id from public.create_social_video_upload('${alice}','video/mp4',100);`);
      const story = service(`insert into public.social_stories(author_profile_id,kind,request_digest)
        values ('${alice}','video',repeat('d',64)) returning id;`);
      expect(service(`select public.complete_social_story_upload('${alice}','${story}','approved','${upload}');`)).toBe("f");
      expect(service(`select public.complete_social_story_upload('${alice}','${story}','pending','${upload}');`)).toBe("t");
      expect(db.sql(`select state from public.social_stories where id='${story}';`)).toBe("pending");
      expect(service(`select count(*) from public.read_social_stories('${bob}','${story}');`)).toBe("0");
    } finally {
      db.applyFile(forward);
    }
  });
  it("keeps every call that the deployed app makes working once 0303 is applied", () => {
    const oldVideoPost = (upload: string, key: string) => service(`select id from public.create_social_short_video_post(
      '${alice}','pubalice','standard','public','Old app video',null,null,'{}','open',false,
      '${key}',repeat('c',64),'${upload}',100,98,1
    );`);
    const upload = service(`select upload_id from public.create_social_video_upload('${alice}','video/mp4',100);`);
    const video = oldVideoPost(upload, "old-app-video-key-0001");
    expect(state(video)).toBe("approved");
    expect(service(`select object_key || '|' || review_state from public.read_social_post_videos(array['${video}']::uuid[],'${bob}');`))
      .toBe(`social-video/${upload}/clip.mp4|approved`);

    const story = service(`insert into public.social_stories(author_profile_id,kind,request_digest)
      values ('${alice}','photo',repeat('b',64)) returning id;`);
    expect(service(`select public.complete_social_story_upload('${alice}','${story}','pending');`)).toBe("t");
    expect(db.sql(`select state from public.social_stories where id='${story}';`)).toBe("approved");
    db.sql(`insert into public.social_story_activity(story_id,viewer_profile_id,reported_at) values ('${story}','${bob}',now());`);
    expect(service(`select public.review_social_story('${story}','rejected',0);`)).toBe("t");
    expect(db.sql(`select state from public.social_stories where id='${story}';`)).toBe("rejected");

    const source = textPost("Old app comment source");
    const comment = service(`select id from public.create_social_comment(
      '${bob}','${source}','pubbob','Reported reply',repeat('3',64),repeat('4',64)
    );`);
    service(`select id from public.report_social_content('${alice}','comment','${comment}','harassment');`);
    expect(service(`select public.moderate_social_interaction('${moderator}','comment','${comment}','hide');`)).toBe("t");
    expect(db.sql(`select status from public.social_comments where id='${comment}';`)).toBe("hidden");

    const [profile, current, older, firstPhoto, secondPhoto] = Array.from({ length: 5 }, () => db.sql("select gen_random_uuid();"));
    db.sql(`insert into public.profiles(id, handle, cover_object_key, cover_generation, cover_moderation_state)
      values ('${profile}', 'oldappcover', 'covers/${profile}/${current}/cover.jpg', '${current}', 'approved');
      insert into public.profile_cover_photos(id, profile_id, position, generation, object_key)
      values ('${firstPhoto}', '${profile}', 1, '${current}', 'covers/${profile}/${current}/cover.jpg'),
        ('${secondPhoto}', '${profile}', 2, '${older}', 'covers/${profile}/${older}/cover.jpg');`);
    const covers = () => db.sql(`select (select cover_moderation_state from public.profiles where id='${profile}') || ':' ||
      string_agg(moderation_state, ',' order by position) from public.profile_cover_photos where profile_id='${profile}';`);
    expect(service(`select public.moderate_profile_cover_across_stores('oldappcover','hidden','reviewed');`)).toBe("t");
    expect(covers()).toBe("hidden:hidden,hidden");
    expect(service(`select public.moderate_profile_cover_across_stores('oldappcover','approved',null);`)).toBe("t");
    expect(covers()).toBe("approved:approved,approved");

    db.applyFile(rollback);
    try {
      const again = service(`select upload_id from public.create_social_video_upload('${alice}','video/mp4',100);`);
      expect(oldVideoPost(again, "old-app-video-key-0002")).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      db.applyFile(forward);
    }
  });
});
