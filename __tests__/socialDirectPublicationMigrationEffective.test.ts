import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const migrations = join(process.cwd(), "supabase/migrations");
const name = "20261202120000_0293_social_direct_publication";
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

  it.each(["remove", "replace"])("publishes a held photo post after a screened %s edit", (action) => {
    const media = db.sql(`select gen_random_uuid();`);
    const key = service(`select object_key from public.reserve_social_post_media_upload(
      '${alice}','${media}',repeat('c',64),800,800,100
    );`);
    const post = service(`select id from public.create_social_post(
      '${alice}','pubalice','standard','public','Legacy photo',null,null,'{}','open',
      '${media}','${key}',repeat('c',64),800,800,100,'Held photo','{}'
    );`);
    expect(state(post)).toBe("pending");
    if (action === "replace") {
      const replacement = db.sql(`select gen_random_uuid();`);
      const replacementKey = service(`select object_key from public.reserve_social_post_media_upload(
        '${alice}','${replacement}',repeat('d',64),800,800,100
      );`);
      db.sql(`update public.social_post_media_uploads set screened=true where media_id='${replacement}';`);
      service(`select id from public.edit_social_post_with_media(
        '${post}','${alice}',0,'standard','public','Legacy photo',null,null,'{}','open',
        '${replacement}','Screened replacement',true,'${replacementKey}',repeat('d',64),800,800,100,'{}'
      );`);
    } else {
      service(`select id from public.edit_social_post(
        '${post}','${alice}',0,'standard','public','Legacy photo',null,null,'{}','open',null,null,true
      );`);
    }
    expect(state(post)).toBe("approved");
    expect(service(`select id from public.read_social_post('${post}','${bob}');`)).toBe(post);
    expect(db.sql(`select moderated_at is not null from public.social_posts where id='${post}';`)).toBe("t");
    expect(db.sql(`select attachment_state from public.social_post_media where id='${media}';`)).toBe("detached");
  });

  it.each([
    ["reported", "pending", "pending"],
    ["needs_review", "needs_review", "needs_review"],
    ["primary", "pending", "pending"],
    ["primary", "needs_review", "pending"],
    ["primary", "approved", "approved"],
    ["gallery", "pending", "pending"],
    ["gallery", "needs_review", "pending"],
    ["gallery", "approved", "approved"],
    ["video", "held", "pending"],
    ["video", "rejected", "pending"],
    ["video", "approved", "approved"],
  ])("keeps %s media in %s consistent with publication", (hold, mediaState, expected) => {
    const media = db.sql(`select gen_random_uuid();`);
    const key = service(`select object_key from public.reserve_social_post_media_upload(
      '${alice}','${media}',repeat('e',64),800,800,100
    );`);
    const post = service(`select id from public.create_social_post(
      '${alice}','pubalice','standard','public','Held post',null,null,'{}','open',
      '${media}','${key}',repeat('e',64),800,800,100,'Held photo','{}'
    );`);
    if (hold === "reported") {
      db.sql(`update public.social_posts set moderation_state='approved', moderated_at=now() where id='${post}';`);
      service(`select id from public.report_social_content('${bob}','post','${post}','other');`);
      db.sql(`update public.social_posts set moderation_state='pending', moderated_at=null where id='${post}';`);
    }
    if (hold === "needs_review") {
      db.sql(`update public.social_posts set moderation_state='needs_review', moderated_at=now() where id='${post}';`);
    }
    if (hold === "primary") db.sql(`update public.social_post_media set moderation_state='${mediaState}' where id='${media}';`);
    if (hold === "gallery") {
      service(`select media_id from public.attach_social_post_extra_photo(
        '${post}','${alice}',gen_random_uuid(),2,repeat('f',64),800,800,100,'Held gallery photo'
      );`);
      db.sql(`update public.social_post_extra_photos set moderation_state='${mediaState}' where post_id='${post}';`);
    }
    if (hold === "video") {
      db.sql(`update public.social_posts set photo_media_id=null,photo_alt_text=null where id='${post}';`);
      const upload = service(`select upload_id from public.create_social_video_upload('${alice}','video/mp4',100);`);
      service(`select post_id from public.attach_social_post_video('${post}','${alice}','${upload}',100,1);`);
      const reviewedAt = mediaState === "held" ? "null" : "now()";
      db.sql(`update public.social_post_videos set review_state='${mediaState}', reviewed_at=${reviewedAt} where post_id='${post}';`);
    }
    service(`select id from public.edit_social_post(
      '${post}','${alice}',0,'standard','public','Edited words',null,null,'{}','open',
      ${hold === "primary" ? `'${media}','Held photo'` : "null,null"},true
    );`);
    expect(state(post)).toBe(expected);
    expect(service(`select id from public.read_social_post('${post}','${bob}');`)).toBe(expected === "approved" ? post : "");
  });
});
