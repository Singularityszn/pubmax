import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const migrations = join(process.cwd(), "supabase/migrations");
const name = "20261202094500_0291_social_direct_publication";
const forward = join(migrations, name + ".sql");
const rollback = join(migrations, "rollback", name + "_rollback.sql");
const skipReason = postgresSkipReason();
const alice = "a2910000-0000-4000-8000-000000000001";
const bob = "a2910000-0000-4000-8000-000000000002";
const staff = "a2910000-0000-4000-8000-000000000003";
const moderator = "a2910000-0000-4000-8000-000000000004";
const photoId = "a2910000-0000-4000-8000-000000000005";

let db: PostgresSession;

beforeAll(async () => {
  if (skipReason) return;
  db = await startMigratedPostgres({ label: "social-direct-publication" });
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

describe.skipIf(skipReason !== null)("Social direct publication", () => {
  it("publishes old unreported text and new posts, replies and videos without losing the report gate", () => {
    db.applyFile(rollback);
    const pending = textPost("Pending under the old rules");
    expect(state(pending)).toBe("pending");
    db.applyFile(forward);
    expect(state(pending)).toBe("approved");

    const post = textPost("New public words");
    expect(state(post)).toBe("approved");
    const root = service(`select id from public.create_social_comment(
      '${bob}','${post}','pubbob','A comment',repeat('1',64),repeat('2',64)
    );`);
    expect(service(`select id from public.read_social_comments('${alice}','${post}',null,null,10);`)).toBe(root);
    const reply = service(`select id from public.create_social_comment_reply(
      '${alice}','${post}','${root}','pubalice','A reply',repeat('3',64),repeat('4',64)
    );`);
    expect(service(`select id from public.read_social_comment_thread(
      '${bob}','${post}',null,null,10,'${root}'
    );`)).toBe(reply);
    expect(db.sql(`select count(*) from public.social_interaction_moderation_jobs where content_id in ('${root}','${reply}');`)).toBe("0");

    const upload = service(`select upload_id from public.create_social_video_upload('${alice}','video/mp4',100);`);
    const video = service(`select id from public.create_social_short_video_post(
      '${alice}','pubalice','standard','public','',null,null,'{}','open',false,
      'social-video-proof-key',repeat('a',64),'${upload}',100,98,1
    );`);
    expect(state(video)).toBe("approved");
    expect(service(`select review_state from public.read_social_post_videos(array['${video}']::uuid[],'${bob}');`)).toBe("approved");

    const report = service(`select id from public.report_social_content('${bob}','post','${video}','other');`);
    const remove = `select public.remove_reported_social_content_admin('${staff}','${report}');`;
    expect(db.expectRefusal(asBrowserRole("authenticated", bob, remove))).toMatch(/permission denied/);
    expect(db.expectRefusal(asServiceRole(`select public.remove_reported_social_content_admin('${bob}','${report}');`))).toMatch(/staff required/);
    expect(service(`select public.read_reported_content_evidence_admin('${staff}','${report}') -> 'media' -> 0 ->> 'objectKey';`))
      .toBe(`social-video/${upload}/clip.mp4`);
    expect(service(remove)).toBe("t");
    expect(service(remove)).toBe("f");
    expect(db.sql(`select status from public.social_posts where id='${video}';`)).toBe("hidden");
    expect(service(`select id from public.read_social_post('${video}','${bob}');`)).toBe("");

    db.applyFile(rollback);
    expect(state(textPost("Text under the rollback"))).toBe("pending");
    expect(state(pending)).toBe("approved");
    db.applyFile(forward);
  });

  it("publishes a screened attachment and its tag, and keeps an old upload held", () => {
    const args = `'${alice}','${photoId}',repeat('a',64),800,800,100`;
    const key = service(`select object_key from public.reserve_social_post_media_upload(${args});`);
    const createPhoto = (alt: string) => service(`select id from public.create_social_post(
      '${alice}','pubalice','standard','public','A pub',null,null,'{}','open',
      '${photoId}','${key}',repeat('a',64),800,800,100,'${alt}',array['pubbob']
    );`);
    db.sql(`update public.social_post_media_uploads set screened=true where media_id='${photoId}';`);
    const checked = createPhoto("Screened upload");
    expect(state(checked)).toBe("approved");
    expect(service(`select handle from public.read_social_post_tags_many('${bob}',array['${checked}']::uuid[]);`)).toBe("pubbob");

    const oldId = "a2910000-0000-4000-8000-000000000006";
    const oldKey = service(`select object_key from public.reserve_social_post_media_upload(
      '${alice}','${oldId}',repeat('b',64),800,800,100
    );`);
    const old = service(`select id from public.create_social_post(
      '${alice}','pubalice','standard','public','An old client upload',null,null,'{}','open',
      '${oldId}','${oldKey}',repeat('b',64),800,800,100,'Old upload','{}'
    );`);
    expect(state(old)).toBe("pending");
  });
});
