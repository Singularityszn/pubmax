import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";
const migrations = join(process.cwd(), "supabase/migrations");
const name = "20261205130000_0303_social_direct_publication";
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
  it("publishes and edits a post with 60 person tags", () => {
    db.sql("insert into public.profiles(id,handle) select gen_random_uuid(), 'limitperson' || n from generate_series(1,60) n;");
    const handles = `array[${Array.from({ length: 60 }, (_, i) => `'limitperson${i + 1}'`).join(",")}]::text[]`;
    const post = service(`select id from public.create_social_post('${alice}','pubalice','standard','public','Tags',null,null,'{}','open',null,null,null,null,null,null,null,${handles});`);
    expect(db.sql(`select count(*) from public.social_post_tag_proposals where post_id='${post}' and state='approved';`)).toBe("60");
    expect(service(`select id from public.edit_social_post_with_tags('${post}','${alice}',0,'standard','public','Updated',null,null,'{}','open',null,null,true,${handles});`)).toBe(post);
    expect(db.sql(`select count(*) from public.social_post_tag_proposals where post_id='${post}' and state='approved';`)).toBe("60");
  });
  it("publishes the fresh clip after a failed video creation", () => {
    const upload = service(`select upload_id from public.create_social_video_upload('${alice}','video/mp4',100);`);
    const firstKey = `social-video/${alice}/videos/${upload}/00000000-0000-4000-8000-000000000001/clip.mp4`;
    const retryKey = `social-video/${alice}/videos/${upload}/00000000-0000-4000-8000-000000000002/clip.mp4`;
    const create = (key: string, tags: string) => `select id from public.create_social_short_video_post(
      '${alice}','pubalice','standard','public','Retry video',null,null,'{}','open',false,
      'retry-video-creation',repeat('a',64),'${upload}',100,98,1,'${key}',${tags}
    );`;
    expect(db.expectRefusal(asServiceRole(create(firstKey, "array['missing_user']")))).toMatch(/invalid Social tags/);
    expect(db.sql(`select claimed_post_id is null from public.social_video_uploads where id='${upload}';`)).toBe("t");
    const post = service(create(retryKey, "'{}'::text[]"));
    expect(service(`select object_key from public.read_social_post_videos(array['${post}']::uuid[],'${alice}');`)).toBe(retryKey);
    expect(db.sql(`select claimed_post_id from public.social_video_uploads where id='${upload}';`)).toBe(post);
  });
  it("keeps hidden-name tag notifications anonymous while allowing a pub", () => {
    const author = db.sql("select gen_random_uuid();");
    const target = db.sql("select gen_random_uuid();");
    db.sql(`insert into public.profiles(id,handle) values ('${author}','hiddenpubauthor'),('${target}','hiddentagtarget');`);
    const post = service(`select id from public.create_social_post_hidden_name('${author}','hiddenpubauthor','standard','public','Hello',null,'venue-1','{}','open',null,null,null,null,null,null,null,array['hiddentagtarget'],gen_random_uuid()::text,repeat('d',64));`);
    expect(db.sql(`select venue_id from public.social_posts where id='${post}';`)).toBe('venue-1');
    expect(service(`select coalesce(author_handle,'anonymous') from public.read_social_tag_inbox('${target}','approved',null,null,20) where post_id='${post}';`)).toBe('anonymous');
    expect(service(`select count(*) from public.read_social_notifications('${target}',null,null,20) where source_post_id='${post}' and kind='tag_proposal';`)).toBe('1');
    expect(service(`select id from public.edit_social_post_with_tags('${post}','${author}',0,'standard','public','Updated',null,'venue-1','{}','open',null,null,true,array['hiddentagtarget']);`)).toBe(post);
    const upload = service(`select upload_id from public.create_social_video_upload('${author}','video/mp4',100);`);
    const video = service(`select id from public.create_social_short_video_post('${author}','hiddenpubauthor','standard','public','',null,'venue-1','{}','open',true,'hidden-video-key',repeat('e',64),'${upload}',100,98,1,'social-video/' || '${author}' || '/videos/' || '${upload}' || '/00000000-0000-4000-8000-000000000001/clip.mp4',array['hiddentagtarget']);`);
    expect(service(`select coalesce(author_handle,'anonymous') from public.read_social_tag_inbox('${target}','approved',null,null,20) where post_id='${video}';`)).toBe('anonymous');
    db.applyFile(rollback);
    try { expect(service(`select coalesce(author_handle,'anonymous') from public.read_social_tag_inbox('${target}','approved',null,null,20) where post_id='${post}';`)).toBe('anonymous'); }
    finally { db.applyFile(forward); }
  });
  it("requires an open report and illegal category for a durable cover takedown", () => {
    const profile = db.sql("select gen_random_uuid();");
    const generation = db.sql("select gen_random_uuid();");
    const photo = db.sql("select gen_random_uuid();");
    const key = `covers/${profile}/${generation}/cover.jpg`;
    db.sql(`insert into public.profiles(id, handle, cover_object_key, cover_generation, cover_moderation_state)
      values ('${profile}', 'coverreportcheck', '${key}', '${generation}', 'approved');
      insert into public.profile_cover_photos(id, profile_id, position, generation, object_key)
      values ('${photo}', '${profile}', 1, '${generation}', '${key}');`);
    const hide = (category: string) => service(`select public.remove_reported_profile_cover('coverreportcheck','${photo}','${category}','${staff}');`);
    expect(hide("terrorism")).toBe("f");
    db.sql(`update public.profile_cover_photos set report_count=1, report_actors=array['actor'], reported_at=now(), report_reason='other' where id='${photo}';`);
    expect(hide("spam")).toBe("f");
    expect(db.sql(`select moderation_state from public.profile_cover_photos where id='${photo}';`)).toBe("approved");
    expect(hide("terrorism")).toBe("t");
    expect(db.sql(`select cover_moderator_note from public.profiles where id='${profile}';`)).toBe("terrorism");
    expect(db.sql(`select moderation_state from public.profile_cover_photos where id='${photo}';`)).toBe("hidden");
    expect(db.sql(`select object_key || '|' || decision_category || '|' || report_reason from public.profile_cover_illegal_evidence where cover_id='${photo}';`)).toBe(`${key}|terrorism|other`);
    const otherPhoto = db.sql("select gen_random_uuid();");
    const otherGeneration = db.sql("select gen_random_uuid();");
    const otherKey = `covers/${profile}/${otherGeneration}/cover.jpg`;
    db.sql(`insert into public.profile_cover_photos(id, profile_id, position, generation, object_key)
      values ('${otherPhoto}', '${profile}', 2, '${otherGeneration}', '${otherKey}');`);
    expect(service(`select public.mirror_profile_cover_if_approved('coverreportcheck','${otherPhoto}','${otherKey}');`)).toBe("t");
    expect(service(`select public.mirror_profile_cover_if_approved('coverreportcheck','${photo}','${key}');`)).toBe("f");
    expect(db.sql(`select cover_generation from public.profiles where id='${profile}';`)).toBe(otherGeneration);
    const moderatorUser = db.sql("select gen_random_uuid();");
    const readerUser = db.sql("select gen_random_uuid();");
    db.sql(`insert into auth.users(id) values ('${moderatorUser}'),('${readerUser}');
      update public.profiles set user_id='${moderatorUser}' where id='${moderator}';`);
    expect(db.expectRefusal(asBrowserRole("authenticated", moderatorUser, `select count(*) from public.profile_cover_illegal_evidence where cover_id='${photo}';`))).toMatch(/permission denied/);
    expect(db.expectRefusal(asBrowserRole("authenticated", readerUser, `select count(*) from public.profile_cover_illegal_evidence where cover_id='${photo}';`))).toMatch(/permission denied/);
    expect(service(`select count(*) from public.profile_cover_illegal_evidence where cover_id='${photo}';`)).toBe("1");
    expect(db.expectRefusal(asBrowserRole("anon", null, `select * from public.profile_cover_illegal_evidence;`))).toMatch(/permission denied/);
    expect(service(`select public.remove_profile_cover_for_owner('${profile}','${photo}')->>'preserve_object';`)).toBe("true");
    expect(db.sql(`select object_key from public.profile_cover_illegal_evidence where cover_id='${photo}';`)).toBe(key);
    expect(service(`select public.remove_profile_cover_for_owner('${profile}','${otherPhoto}')->>'preserve_object';`)).toBe("false");
    expect(service(`select public.remove_reported_profile_cover('coverreportcheck','${otherPhoto}','terrorism','${staff}');`)).toBe("f");
    expect(service(`select '${key}' = any(public.detach_profile_covers_for_purge('${profile}'));`)).toBe("t");
    expect(db.sql(`select count(*) from public.profile_cover_photos where profile_id='${profile}';`)).toBe("0");
  });
  it("removes a reported mirror-only cover and records its object key", () => {
    const profile = db.sql("select gen_random_uuid();");
    const generation = db.sql("select gen_random_uuid();");
    const key = `covers/${profile}/${generation}/cover.jpg`;
    db.sql(`insert into public.profiles(id, handle, cover_object_key, cover_generation, cover_moderation_state, cover_report_count, cover_report_actors, cover_report_reason)
      values ('${profile}', 'mirroronlycover', '${key}', '${generation}', 'approved', 1, array['actor'], 'other');`);
    expect(service(`select public.remove_reported_profile_cover('mirroronlycover',null,'terrorism','${staff}');`)).toBe("t");
    expect(db.sql(`select cover_moderation_state from public.profiles where id='${profile}';`)).toBe("hidden");
    expect(db.sql(`select object_key || '|' || decision_category || '|' || report_reason from public.profile_cover_illegal_evidence where profile_id='${profile}';`)).toBe(`${key}|terrorism|other`);
  });
  it("keeps held photo metadata private after rollback", () => {
    const primary = db.sql("select gen_random_uuid();");
    const gallery = db.sql("select gen_random_uuid();");
    const key = service(`select object_key from public.reserve_social_post_media_upload(
      '${alice}','${primary}',repeat('e',64),800,600,100
    );`);

    const post = service(`select id from public.create_social_post(
      '${alice}','pubalice','standard','public','Visible text',null,null,'{}','open',
      '${primary}','${key}',repeat('e',64),800,600,100,'Private primary alt','{}'
    );`);
    service(`select media_id from public.attach_social_post_extra_photo(
      '${post}','${alice}','${gallery}',2,repeat('f',64),640,480,100,'Private gallery alt'
    );`);
    db.sql(`update public.social_post_media set moderation_state='needs_review' where id='${primary}';
      update public.social_post_extra_photos set moderation_state='needs_review' where media_id='${gallery}';`);
    db.applyFile(rollback);
    try {
      expect(service(`select body from public.read_social_post('${post}','${bob}');`)).toBe("Visible text");
      expect(service(`select concat_ws('|',photo_media_id,photo_alt_text) from public.read_social_post('${post}','${bob}');`)).toBe("");
      expect(service(`select concat_ws('|',feed.photo_media_id,feed.photo_alt_text)
        from public.social_posts post, public.read_social_post_feed(
          '${bob}','discover',null,post.created_at + interval '1 microsecond','${post}',51
        ) feed where post.id='${post}' and feed.id=post.id;`)).toBe("");
      expect(service(`select concat_ws('|',photo_media_id,photo_alt_text) from public.read_social_post('${post}','${alice}');`)).toBe(`${primary}|Private primary alt`);
      expect(service(`select object_key from public.read_social_post_media('${bob}','${primary}');`)).toBe("");
      expect(service(`select concat_ws('|',media_id,alt_text) from public.read_social_post_extra_photos(array['${post}']::uuid[],'${bob}');`)).toBe("");
      expect(service(`select object_key from public.read_social_post_extra_photo_object('${bob}','${gallery}');`)).toBe("");
      expect(service(`select concat_ws('|',media_id,alt_text) from public.read_social_post_extra_photos(array['${post}']::uuid[],'${alice}');`)).toBe(`${gallery}|Private gallery alt`);
    } finally {
      db.applyFile(forward);
    }
    expect(db.sql(`select moderation_state from public.social_post_media where id='${primary}';`)).toBe("approved");
    expect(db.sql(`select moderation_state from public.social_post_extra_photos where media_id='${gallery}';`)).toBe("approved");
  });
  it("publishes legacy photo, Pint Drop and diary proposals without restoring removed tags", () => {
    db.applyFile(rollback);
    db.sql(`insert into auth.users(id) values ('${alice}') on conflict do nothing;`);
    const cases = [
      ["proposed", "approved"],
      ["approved", "approved"],
      ["declined", "declined"],
      ["withdrawn", "withdrawn"],
      ["cancelled", "cancelled"],
    ] as const;
    const tags = cases.map(([initial, expected]) => {
      const media = db.sql(`select gen_random_uuid();`);
      const key = service(`select object_key from public.reserve_social_post_media_upload(
        '${alice}','${media}',repeat('a',64),800,800,100
      );`);
      const post = service(`select id from public.create_social_post(
        '${alice}','pubalice','standard','public','Legacy tagged photo',null,null,'{}','open',
        '${media}','${key}',repeat('a',64),800,800,100,'A pub',array['pubbob']
      );`);
      db.sql(`
        update public.social_posts set moderation_state='approved',moderated_at=now() where id='${post}';
        update public.social_post_media set moderation_state='approved' where id='${media}';
        update public.social_post_tag_proposals set state='${initial}',
          decided_at=${initial === "proposed" ? "null" : "'2026-12-01T00:00:00Z'"},
          audience_visibility=${initial === "proposed" ? "null" : "'public'"},
          audience_revision=${initial === "proposed" ? "null" : "0"}
        where post_id='${post}';
      `);
      const photo = db.sql(`select id from public.social_post_tag_proposals where post_id='${post}';`);
      const drop = service(`insert into public.pint_drops(venue_id,handle,price_gbp) values ('legacy-${initial}','pubalice',5.50) returning id;`);
      const diary = service(`insert into public.diary_entries(owner_user_id,venue_id,venue_name,visited_on)
        values ('${alice}','legacy-${initial}','The Pub','2026-12-01') returning id;`);
      const withTags = [
        ["drop_id", drop],
        ["diary_entry_id", diary],
      ].map(([column, subject]) => service(`insert into public.pint_drop_with_tags(
        ${column},tagger_profile_id,tagger_handle,target_profile_id,target_handle,state,decided_at
      ) values ('${subject}','${alice}','pubalice','${bob}','pubbob','${initial}',
        ${initial === "proposed" ? "null" : "'2026-12-01T00:00:00Z'"}) returning id;`));
      return { initial, expected, post, photo, withTags };
    });
    expect(service(`select count(*) from public.read_social_tag_inbox('${bob}','approved');`)).toBe("1");
    expect(db.sql(`select count(*) from public.pint_drop_with_tags where state='proposed';`)).toBe("2");
    db.applyFile(forward);
    for (const { initial, expected, post, photo, withTags } of tags) {
      expect(db.sql(`select state from public.social_post_tag_proposals where id='${photo}';`)).toBe(expected);
      for (const id of withTags) {
        expect(db.sql(`select state from public.pint_drop_with_tags where id='${id}';`)).toBe(expected);
        expect(db.sql(`select decided_at is not null from public.pint_drop_with_tags where id='${id}';`)).toBe("t");
      }
      if (initial !== "proposed") continue;
      expect(service(`select audience_visibility || ':' || audience_revision from public.read_social_tag_inbox(
        '${bob}','approved'
      ) where proposal_id='${photo}';`)).toBe("public:0");
      expect(service(`select handle from public.read_social_post_tags_many('${bob}',array['${post}']::uuid[]);`)).toBe("pubbob");
      expect(db.sql(`select decided_at is not null from public.social_post_tag_proposals where id='${photo}';`)).toBe("t");
      expect(service(`select public.act_social_post_tag('${bob}','${photo}','withdraw');`)).toBe("t");
      expect(service(`select handle from public.read_social_post_tags_many('${bob}',array['${post}']::uuid[]);`)).toBe("");
      expect(service(`select proposal_id from public.read_social_tag_inbox('${bob}','approved')
        where proposal_id='${photo}';`)).toBe("");
    }
    expect(db.sql(`select count(*) from public.social_post_tag_proposals where state='proposed';`)).toBe("0");
    expect(db.sql(`select count(*) from public.pint_drop_with_tags where state='proposed';`)).toBe("0");
    db.applyFile(rollback);
    for (const { initial, expected, photo, withTags } of tags) {
      expect(db.sql(`select state from public.social_post_tag_proposals where id='${photo}';`))
        .toBe(initial === "proposed" ? "withdrawn" : expected);
      for (const id of withTags) {
        expect(db.sql(`select state from public.pint_drop_with_tags where id='${id}';`)).toBe(expected);
      }
    }
    db.applyFile(forward);
  });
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
      'social-video-proof-key',repeat('a',64),'${upload}',100,98,1,'social-video/' || '${alice}' || '/videos/' || '${upload}' || '/00000000-0000-4000-8000-000000000001/clip.mp4',array['pubbob']
    );`);
    expect(service(`select handle from public.read_social_post_tags_many('${bob}',array['${video}']::uuid[]);`)).toBe('pubbob');
    expect(state(video)).toBe("approved");
    expect(service(`select review_state from public.read_social_post_videos(array['${video}']::uuid[],'${bob}');`)).toBe("approved");
    const report = service(`select id from public.report_social_content('${bob}','post','${video}','other');`);
    const remove = `select public.remove_reported_social_content_admin('${staff}','${report}','terrorism');`;
    expect(db.expectRefusal(asBrowserRole("authenticated", bob, remove))).toMatch(/permission denied/);
    expect(db.expectRefusal(asServiceRole(`select public.remove_reported_social_content_admin('${bob}','${report}','terrorism');`))).toMatch(/staff required/);
    expect(service(`select public.read_reported_content_evidence_admin('${staff}','${report}') -> 'media' -> 0 ->> 'objectKey';`))
      .toBe(`social-video/${alice}/videos/${upload}/00000000-0000-4000-8000-000000000001/clip.mp4`);
    db.applyFile(rollback);
    try {
      expect(service(`select public.read_reported_content_evidence_admin('${staff}','${report}') -> 'media' -> 0 ->> 'objectKey';`))
        .toBe(`social-video/${alice}/videos/${upload}/00000000-0000-4000-8000-000000000001/clip.mp4`);
    } finally { db.applyFile(forward); }
    expect(service(remove)).toBe("t");
    expect(db.sql(`select illegal_content_category from public.social_content_reports where id='${report}';`)).toBe("terrorism");
    expect(service(remove)).toBe("f");
    expect(db.sql(`select status from public.social_posts where id='${video}';`)).toBe("hidden");
    expect(service(`select id from public.read_social_post('${video}','${bob}');`)).toBe("");
    db.applyFile(rollback);
    expect(state(textPost("Text under the rollback"))).toBe("pending");
    expect(state(pending)).toBe("approved");
    db.applyFile(forward);
  });
  it("creates a text post with a person tag and updates its audience", () => {
    const post = service(`select id from public.create_social_post(
      '${alice}','pubalice','standard','public','A text post',null,null,'{}','open',
      null,null,null,null,null,null,null,array['pubbob']
    );`);
    expect(db.sql(`select state from public.social_post_tag_proposals where post_id='${post}';`)).toBe("approved");
    service(`select id from public.edit_social_post(
      '${post}','${alice}',0,'standard','friends','A text post',null,null,'{}','open',null,null,false
    );`);
    expect(db.sql(`select audience_visibility from public.social_post_tag_proposals where post_id='${post}';`)).toBe("friends");
  });
  it("keeps a withdrawn or declined tag off when the author edits, and restores a cancelled one", () => {
    const tagged = () => textPost("Tag edit");
    const edit = (post: string, version: number, handles: string) => service(`select id from public.edit_social_post_with_tags(
      '${post}','${alice}',${version},'standard','public','Tag edit ${version}',null,null,'{}','open',null,null,true,${handles});`);
    const tagState = (post: string) => db.sql(`select state from public.social_post_tag_proposals where post_id='${post}';`);
    for (const refused of ["withdrawn", "declined"]) {
      const post = tagged();
      edit(post, 0, "array['pubbob']");
      db.sql(`update public.social_post_tag_proposals set state='${refused}' where post_id='${post}';`);
      expect(edit(post, 1, "array['pubbob']")).toBe(post);
      expect(tagState(post)).toBe(refused);
    }
    const post = tagged();
    edit(post, 0, "array['pubbob']");
    edit(post, 1, "'{}'::text[]");
    expect(tagState(post)).toBe("cancelled");
    edit(post, 2, "array['pubbob']");
    expect(tagState(post)).toBe("approved");
  });
  it("publishes photos without a content check", () => {
    const args = `'${alice}','${photoId}',repeat('a',64),800,800,100`;
    const key = service(`select object_key from public.reserve_social_post_media_upload(${args});`);
    const createPhoto = (alt: string) => service(`select id from public.create_social_post(
      '${alice}','pubalice','standard','public','A pub',null,null,'{}','open',
      '${photoId}','${key}',repeat('a',64),800,800,100,'${alt}',array['pubbob']
    );`);

    const checked = createPhoto("Screened upload");
    expect(state(checked)).toBe("approved");
    expect(service(`select handle from public.read_social_post_tags_many('${bob}',array['${checked}']::uuid[]);`)).toBe("pubbob");
    for (const slot of [2, 3, 4]) {
      const media = db.sql(`select gen_random_uuid();`);
      expect(service(`select moderation_state from public.attach_social_post_extra_photo(
        '${checked}','${alice}','${media}',${slot},repeat('a',64),800,800,100,'Screened extra photo'
      );`)).toBe("approved");
      expect(service(`select object_key from public.read_social_post_extra_photo_object('${bob}','${media}');`))
        .toBe(`social-extra/${media}/image.jpg`);
    }
    const oldId = "a2910000-0000-4000-8000-000000000006";
    const oldKey = service(`select object_key from public.reserve_social_post_media_upload(
      '${alice}','${oldId}',repeat('b',64),800,800,100
    );`);
    const oldCreate = service(`select id from public.create_social_post(
      '${alice}','pubalice','standard','public','An old client upload',null,null,'{}','open',
      '${oldId}','${oldKey}',repeat('b',64),800,800,100,'Old upload','{}'
    );`);
    expect(state(oldCreate)).toBe("approved");
    const replacement = db.sql(`select gen_random_uuid();`);
    const replacementKey = service(`select object_key from public.reserve_social_post_media_upload(
      '${alice}','${replacement}',repeat('c',64),800,800,100
    );`);
    service(`select id from public.edit_social_post_with_media(
      '${checked}','${alice}',0,'standard','public','A pub',null,null,'{}','open',
      '${replacement}','Replacement',true,'${replacementKey}',repeat('c',64),800,800,100,'{}'
    );`);
    expect(db.sql(`select photo_media_id from public.social_posts where id='${checked}';`)).toBe(replacement);
    expect(state(checked)).toBe("approved");
  });
  it.each(["remove", "replace"])("keeps released photo posts published after a %s edit", (action) => {
    db.applyFile(rollback);
    const media = db.sql(`select gen_random_uuid();`);
    const key = service(`select object_key from public.reserve_social_post_media_upload(
      '${alice}','${media}',repeat('c',64),800,800,100
    );`);
    const post = service(`select id from public.create_social_post(
      '${alice}','pubalice','standard','public','Legacy photo',null,null,'{}','open',
      '${media}','${key}',repeat('c',64),800,800,100,'Held photo','{}'
    );`);
    expect(state(post)).toBe("pending");
    db.applyFile(forward);
    expect(state(post)).toBe("approved");
    if (action === "replace") {
      const replacement = db.sql(`select gen_random_uuid();`);
      const replacementKey = service(`select object_key from public.reserve_social_post_media_upload(
        '${alice}','${replacement}',repeat('d',64),800,800,100
      );`);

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
  it.each(["comment", "reply", "quote"])("releases machine-hidden %s text even when reported without staff action", (kind) => {
    db.applyFile(rollback);
    const source = textPost("Source for machine-hidden interactions");
    db.sql(`update public.social_posts set moderation_state='approved', moderated_at=now() where id='${source}';`);
    const rootKey = db.sql(`select replace(gen_random_uuid()::text,'-','');`).repeat(2);
    const root = service(`select id from public.create_social_comment(
      '${alice}','${source}','pubalice','Thread root','${rootKey}',repeat('b',64)
    );`);
    db.sql(`update public.social_comments set moderation_state='approved' where id='${root}';`);
    const records = [false, true].map((reported) => {
      const key = db.sql(`select replace(gen_random_uuid()::text,'-','');`).repeat(2);
      const id = kind === "quote"
        ? service(`select id from public.create_social_quote(
          '${alice}','${source}','pubalice','Machine-hidden quote','public','${key}',repeat('c',64)
        );`)
        : kind === "reply"
          ? service(`select id from public.create_social_comment_reply(
            '${alice}','${source}','${root}','pubalice','Machine-hidden reply','${key}',repeat('d',64)
          );`)
          : service(`select id from public.create_social_comment(
            '${alice}','${source}','pubalice','Machine-hidden comment','${key}',repeat('e',64)
          );`);
      const table = kind === "quote" ? "social_quotes" : "social_comments";
      const contentKind = kind === "quote" ? "quote" : "comment";
      if (reported) {
        db.sql(`update public.${table} set moderation_state='approved' where id='${id}';`);
        service(`select id from public.report_social_content('${bob}','${contentKind}','${id}','other');`);
        db.sql(`update public.${table} set moderation_state='pending' where id='${id}';`);
      }
      expect(service(`select public.complete_social_interaction_moderation('${contentKind}','${id}','needs_review');`)).toBe("t");
      expect(db.sql(`select status || ':' || moderation_state from public.${table} where id='${id}';`)).toBe("hidden:approved");
      const read = kind === "quote" ? `public.read_social_derivatives('${bob}',null,null,50)`
        : `public.read_social_comment_thread('${bob}','${source}',null,null,50,${kind === "reply" ? `'${root}'` : "null"})`;
      expect(service(`select id from ${read} where id='${id}';`)).toBe("");
      return { id, table, read };
    });
    db.applyFile(forward);
    for (const { id, table, read } of records) {
      expect(db.sql(`select status || ':' || moderation_state from public.${table} where id='${id}';`)).toBe("visible:approved");
      expect(service(`select id from ${read} where id='${id}';`)).toBe(id);
    }
    db.applyFile(rollback);
    for (const { id, table, read } of records) {
      expect(db.sql(`select status || ':' || moderation_state from public.${table} where id='${id}';`)).toBe("visible:approved");
      expect(service(`select id from ${read} where id='${id}';`)).toBe(id);
    }
    db.applyFile(forward);
  });
  it("releases historical text holds and preserves staff-hidden and removed content", () => {
    db.applyFile(rollback);
    const source = textPost("Source for legacy interactions");
    db.sql(`update public.social_posts set moderation_state='approved', moderated_at=now() where id='${source}';`);
    const root = service(`select id from public.create_social_comment(
      '${alice}','${source}','pubalice','Thread root',repeat('5',64),repeat('6',64)
    );`);
    db.sql(`update public.social_comments set moderation_state='approved' where id='${root}';`);
    const records = [];
    for (const initial of ["pending", "needs_review", "approved"]) {
      for (const status of ["visible", "hidden", "removed"]) {
        for (const kind of ["post", "comment", "reply", "quote"]) {
          const key = db.sql(`select replace(gen_random_uuid()::text,'-','');`).repeat(2);
          const id = kind === "post" ? textPost("Legacy text") : kind === "quote"
            ? service(`select id from public.create_social_quote(
              '${alice}','${source}','pubalice','Legacy quote','public','${key}',repeat('7',64)
            );`)
            : kind === "reply"
              ? service(`select id from public.create_social_comment_reply(
                '${alice}','${source}','${root}','pubalice','Legacy reply','${key}',repeat('8',64)
              );`)
              : service(`select id from public.create_social_comment(
                '${alice}','${source}','pubalice','Legacy comment','${key}',repeat('9',64)
              );`);
          const table = kind === "post" ? "social_posts" : kind === "quote" ? "social_quotes" : "social_comments";
          db.sql(`update public.${table} set moderation_state='approved'${kind === "post" ? ", moderated_at=now()" : ""} where id='${id}';`);
          service(`select id from public.report_social_content('${bob}','${kind === "reply" ? "comment" : kind}','${id}','other');`);
          if (status === "hidden" && kind !== "post") {
            service(`select public.moderate_social_interaction('${moderator}','${kind === "reply" ? "comment" : kind}','${id}','hide');`);
          }
          db.sql(`update public.${table} set status='${status}', moderation_state='${initial}'${kind === "post" ? `, moderated_at=${initial === "pending" ? "null" : "now()"}` : ""} where id='${id}';`);
          records.push({ kind, table, id, status, initial });
        }
      }
    }
    db.applyFile(forward);
    for (const { kind, table, id, status, initial } of records) {
      expect(db.sql(`select status from public.${table} where id='${id}';`)).toBe(status);
      expect(db.sql(`select moderation_state from public.${table} where id='${id}';`))
        .toBe(status === "visible" ? "approved" : initial);
      const read = kind === "post" ? `public.read_social_post('${id}','${bob}')`
        : kind === "quote" ? `public.read_social_derivatives('${bob}',null,null,50)`
          : `public.read_social_comment_thread('${bob}','${source}',null,null,50,${kind === "reply" ? `'${root}'` : "null"})`;
      expect(service(`select id from ${read} where id='${id}';`)).toBe(status === "visible" ? id : "");
      if (kind === "post" && status === "visible") {
        service(`select id from public.edit_social_post(
          '${id}','${alice}',0,'standard','public','Edited legacy text',null,null,'{}','open',null,null,true
        );`);
        expect(state(id)).toBe("approved");
        expect(service(`select id from public.read_social_post('${id}','${bob}');`)).toBe(id);
      }
    }
    db.applyFile(rollback);
    for (const { table, id, status } of records.filter((record) => record.status === "visible")) {
      expect(db.sql(`select status || ':' || moderation_state from public.${table} where id='${id}';`)).toBe(`${status}:approved`);
    }
    db.applyFile(forward);
  });
  it("keeps an all-held photo post hidden after an alt-text edit", () => {
    const post = db.sql("select gen_random_uuid();");
    const media = db.sql("select gen_random_uuid();");
    const gallery = db.sql("select gen_random_uuid();");
    db.sql(`insert into public.social_post_media
      (id,generation,owner_profile_id,object_key,sha256,width,height,byte_size,moderation_state)
      values ('${media}','${media}','${alice}','social/${media}/${media}/image.jpg',repeat('a',64),800,800,100,'needs_review');
      insert into public.social_posts
      (id,author_profile_id,author_handle,kind,visibility,body,comment_policy,photo_media_id,photo_alt_text,moderation_state,moderated_at)
      values ('${post}','${alice}','pubalice','standard','public','','open','${media}','Old alt','needs_review',now());
      insert into public.social_post_extra_photos
      (media_id,post_id,owner_profile_id,position,object_key,sha256,width,height,byte_size,alt_text,moderation_state)
      values ('${gallery}','${post}','${alice}',2,'social-extra/${gallery}/image.jpg',repeat('b',64),800,800,100,'Gallery','needs_review');`);
    expect(service(`select id from public.edit_social_post(
      '${post}','${alice}',0,'standard','public','',null,null,'{}','open','${media}','New alt',true
    );`)).toBe(post);
    expect(state(post)).toBe("needs_review");
    expect(service(`select id from public.read_social_post('${post}','${bob}');`)).toBe("");
    db.sql(`update public.social_post_extra_photos set moderation_state='approved' where media_id='${gallery}';`);
    service(`select id from public.edit_social_post(
      '${post}','${alice}',1,'standard','public','',null,null,'{}','open','${media}','Another alt',true
    );`);
    expect(state(post)).toBe("approved");
    expect(service(`select id from public.read_social_post('${post}','${bob}');`)).toBe(post);
  });
  it.each(["pending", "needs_review"])("publishes a held photo-only post when a gallery photo is attached from %s", (parentState) => {
    const media = db.sql("select gen_random_uuid();");
    const post = db.sql("select gen_random_uuid();");
    const gallery = db.sql("select gen_random_uuid();");
    db.sql(`insert into public.social_post_media(id,generation,owner_profile_id,object_key,sha256,width,height,byte_size,moderation_state)
      values ('${media}','${media}','${alice}','social/${media}/${media}/image.jpg',repeat('a',64),800,800,100,'needs_review');
      insert into public.social_posts(id,author_profile_id,author_handle,kind,visibility,body,comment_policy,photo_media_id,photo_alt_text,moderation_state,moderated_at)
      values ('${post}','${alice}','pubalice','standard','public','','open','${media}','Held photo','${parentState}',${parentState === "pending" ? "null" : "now()"});`);
    expect(service(`select count(*) from public.read_social_post_extra_photos(array['${post}']::uuid[], '${bob}');`)).toBe("0");
    expect(service(`select moderation_state from public.attach_social_post_extra_photo(
      '${post}','${alice}','${gallery}',2,repeat('b',64),800,800,100,'Screened photo');`)).toBe("approved");
    expect(state(post)).toBe("approved");
    expect(service(`select media_id from public.read_social_post_extra_photos(array['${post}']::uuid[], '${bob}');`)).toBe(gallery);
    expect(db.sql(`select moderation_state from public.social_post_media where id='${media}';`)).toBe("needs_review");
  });
  it("keeps posts with more than ten hashtags editable and removable after the rollback", () => {
    const tags = (count: number) => `array[${Array.from({ length: count }, (_, i) => `'tag${i}'`).join(",")}]::text[]`;
    const create = (count: number) => `select id from public.create_social_post(
      '${alice}','pubalice','standard','public','Many tags',null,null,${tags(count)},'open',
      null,null,null,null,null,null,null,'{}'
    );`;
    const edit = (id: string, version: number, count: number) => `select id from public.edit_social_post(
      '${id}','${alice}',${version},'standard','public','Edited v${version}',null,null,${tags(count)},'open',null,null,true
    );`;
    const id = service(create(11));
    db.applyFile(rollback);
    expect(service(edit(id, 0, 11))).toBe(id);
    expect(db.expectRefusal(asServiceRole(edit(id, 1, 12)))).toMatch(/invalid Social hashtags/);
    expect(db.expectRefusal(asServiceRole(create(11)))).toMatch(/invalid Social hashtags/);
    expect(service(`select public.remove_social_post_idempotent('${id}','${alice}',1,'remove-many-hashtags-key');`)).toBe("t");
    expect(db.sql(`select status from public.social_posts where id='${id}';`)).toBe("removed");
    const capped = service(create(10));
    expect(db.expectRefusal(asServiceRole(edit(capped, 0, 11)))).toMatch(/invalid Social hashtags/);
    db.applyFile(forward);
  });
  it("releases pending photo and video stories and completes new stories without another hold", () => {
    db.applyFile(rollback);
    db.sql(`insert into public.private_social_accounts(id,profile_id,clerk_user_id)
      values ('${alice}','${alice}','legacy-author'),('${bob}','${bob}','legacy-reader');
      insert into public.follows(follower_id,followee_id) values ('${bob}','${alice}');`);
    const stories = ["photo", "video"].flatMap((kind) =>
      ["pending", "approved", "rejected", "deleted", "uploading"].map((initial) => {
        const id = service(`insert into public.social_stories(author_profile_id,kind,request_digest,state,duration_seconds)
          values ('${alice}','${kind}',repeat('a',64),'${initial}',${kind === "video" ? 1 : "null"}) returning id;`);
        return { id, kind, initial };
      }),
    );
    db.applyFile(forward);
    for (const { id, kind, initial } of stories) {
      const expected = initial === "pending" ? "approved" : initial;
      expect(db.sql(`select state from public.social_stories where id='${id}';`)).toBe(expected);
      expect(service(`select id from public.read_social_stories('${bob}','${id}');`)).toBe(expected === "approved" ? id : "");
      if (initial !== "uploading") continue;
      const upload = kind === "video"
        ? service(`select upload_id from public.create_social_video_upload('${alice}','video/mp4',100);`)
        : null;
      const complete = (state: string) => `select public.complete_social_story_upload(
        '${alice}','${id}','${state}',${upload ? `'${upload}'` : "null"}
      );`;
      expect(service(complete(kind === "video" ? "pending" : "approved"))).toBe("t");
      expect(service(`select id from public.read_social_stories('${bob}','${id}');`)).toBe(id);
      expect(service(`select id from public.social_stories_for_review() where id='${id}';`)).toBe("");
      expect(service(`select public.act_on_social_story('${bob}','${id}','report');`)).toBe("t");
      const revision = service(`select review_revision from public.social_stories_for_review() where id='${id}';`);
      expect(service(`select public.review_social_story('${id}','rejected',${revision},'terrorism');`)).toBe("t");
      expect(service(`select id from public.read_social_stories('${bob}','${id}');`)).toBe("");
    }
  });
  it("keeps owner checks on new video attachments, story uploads and story reviews", () => {
    const [owner, other] = ["pubclipowner", "pubclipother"].map((handle) =>
      db.sql(`insert into public.profiles(id, handle) values (gen_random_uuid(), '${handle}') returning id;`));
    const [ownerPost, otherPost] = [[owner, "pubclipowner"], [other, "pubclipother"]].map(([author, handle]) =>
      db.sql(`insert into public.social_posts(author_profile_id,author_handle,kind,visibility,body,comment_policy,moderated_at)
        values ('${author}','${handle}','standard','friends','Reel','open',now()) returning id;`));
    const upload = (who: string) =>
      service(`select upload_id from public.create_social_video_upload('${who}','video/mp4',100);`);
    const attach = (post: string, who: string, id: string) =>
      asServiceRole(`select review_state from public.attach_social_post_video('${post}','${who}','${id}',100,1);`);
    const ownerUpload = upload(owner!);
    expect(db.expectRefusal(attach(otherPost!, owner!, ownerUpload))).toMatch(/post not found/);
    expect(db.expectRefusal(attach(ownerPost!, other!, ownerUpload))).toMatch(/post not found/);
    expect(db.expectRefusal(attach(otherPost!, other!, ownerUpload))).toMatch(/upload not found/);
    expect(db.sql(attach(ownerPost!, owner!, ownerUpload))).toBe("approved");
    expect(db.expectRefusal(attach(otherPost!, other!, ownerUpload))).toMatch(/upload not found/);
    const story = service(`insert into public.social_stories(author_profile_id,kind,request_digest,duration_seconds)
      values ('${owner}','video',repeat('a',64),1) returning id;`);
    const complete = (who: string, id: string) =>
      asServiceRole(`select public.complete_social_story_upload('${who}','${story}','approved','${id}');`);
    const otherUpload = upload(other!);
    expect(db.sql(complete(other!, otherUpload))).toBe("f");
    expect(db.expectRefusal(complete(owner!, otherUpload))).toMatch(/upload not found/);
    expect(db.sql(`select state from public.social_stories where id='${story}';`)).toBe("uploading");
    const ownStoryUpload = upload(owner!);
    expect(db.sql(complete(owner!, ownStoryUpload))).toBe("t");

    const review = (revision: number) => service(`select public.review_social_story('${story}','rejected',${revision});`);
    expect(review(0)).toBe("f");
    db.sql(`insert into public.social_story_activity(story_id,viewer_profile_id,reported_at)
      values ('${story}','${other}',now());`);
    expect(review(1)).toBe("f");
    expect(service(`select public.review_social_story('${story}','rejected',0,'spam');`)).toBe("f");
    expect(service(`select public.review_social_story('${story}','rejected',0,'terrorism');`)).toBe("t");
    expect(db.sql(`select illegal_content_category from public.social_story_activity where story_id='${story}';`)).toBe("terrorism");
    expect(db.sql(`select state from public.social_stories where id='${story}';`)).toBe("rejected");
  });
  it("serves no gallery photo of a removed reported post, not even to its author", () => {
    const [primary, gallery] = [db.sql("select gen_random_uuid();"), db.sql("select gen_random_uuid();")];
    const key = service(`select object_key from public.reserve_social_post_media_upload('${alice}','${primary}',repeat('9',64),800,600,100);`);
    const post = service(`select id from public.create_social_post(
      '${alice}','pubalice','standard','public','Reported gallery',null,null,'{}','open',
      '${primary}','${key}',repeat('9',64),800,600,100,'Primary','{}'
    );`);
    service(`select media_id from public.attach_social_post_extra_photo('${post}','${alice}','${gallery}',2,repeat('8',64),640,480,100,'Second');`);
    const report = service(`select id from public.report_social_content('${bob}','post','${post}','terrorism');`);
    expect(service(`select public.remove_reported_social_content_admin('${staff}','${report}','terrorism');`)).toBe("t");
    const ownerReads = () => ({
      primary: service(`select count(*) from public.read_social_post_media('${alice}','${primary}');`),
      gallery: service(`select count(*) from public.read_social_post_extra_photo_object('${alice}','${gallery}');`),
    });
    expect(ownerReads()).toEqual({ primary: "0", gallery: "0" });
    db.applyFile(rollback);
    try {
      expect(ownerReads()).toEqual({ primary: "0", gallery: "1" });
    } finally {
      db.applyFile(forward);
    }
  });
  it("puts child abuse imagery and terrorism reports at the top of the moderator queue", () => {
    db.sql(`update public.social_content_reports set state='resolved', resolved_at=now(), resolved_by_staff_role_id='${staff}'
      where state in ('queued','reviewing');`);
    for (const reason of ["other", "child_abuse_imagery", "terrorism"]) {
      service(`select id from public.report_social_content('${bob}','post','${textPost(`Reported for ${reason}`)}','${reason}');`);
    }
    const queue = () => (JSON.parse(service(`select public.read_social_report_queue_admin('${staff}',50);`)) as { reason: string }[])
      .map((report) => report.reason);
    expect(queue()).toEqual(["child_abuse_imagery", "terrorism", "other"]);
    db.applyFile(rollback);
    try {
      expect(queue()).toEqual(["other", "child_abuse_imagery", "terrorism"]);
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

  const isPrimaryHold = (hold: string) => hold === "primary" || hold === "photo-only-primary";
  const isGalleryHold = (hold: string) => hold === "gallery" || hold === "photo-only-gallery";

  it.each([
    ["reported", "pending"],
    ["needs_review", "needs_review"],
    ["photo-only", "needs_review"],
    ["photo-only-primary", "pending"],
    ["photo-only-primary", "approved"],
    ["photo-only-primary", "needs_review"],
    ["photo-only-gallery", "pending"],
    ["photo-only-gallery", "approved"],
    ["photo-only-gallery", "needs_review"],
    ["primary", "pending"],
    ["primary", "needs_review"],
    ["primary", "approved"],
    ["gallery", "pending"],
    ["gallery", "needs_review"],
    ["gallery", "approved"],
    ["video", "held"],
    ["video", "rejected"],
    ["video", "approved"],
  ].flatMap(([hold, mediaState]) => hold!.startsWith("photo-only")
    ? [[hold!, mediaState!, "needs_review"], [hold!, mediaState!, "pending"]]
    : [[hold!, mediaState!, "needs_review"]]))("releases legacy %s holds in %s with parent %s", (hold, mediaState, parentState) => {
    db.applyFile(rollback);
    const media = db.sql(`select gen_random_uuid();`);
    const key = service(`select object_key from public.reserve_social_post_media_upload(
      '${alice}','${media}',repeat('e',64),800,800,100
    );`);
    const post = service(`select id from public.create_social_post(
      '${alice}','pubalice','standard','public','${hold.startsWith("photo-only") ? "" : "Held post"}',null,null,'{}','open',
      '${media}','${key}',repeat('e',64),800,800,100,'Held photo','{}'
    );`);
    const flaggedPost = hold === "needs_review" || hold.startsWith("photo-only");
    if (hold === "reported") {
      db.sql(`update public.social_posts set moderation_state='approved', moderated_at=now() where id='${post}';`);
      service(`select id from public.report_social_content('${bob}','post','${post}','other');`);
      db.sql(`update public.social_posts set moderation_state='pending', moderated_at=null where id='${post}';`);
    }
    if (flaggedPost) {
      db.sql(`update public.social_posts set moderation_state='${parentState}', moderated_at=${parentState === "pending" ? "null" : "now()"} where id='${post}';
        update public.social_post_media set moderation_state='needs_review' where id='${media}';`);
    }
    if (isPrimaryHold(hold)) db.sql(`update public.social_post_media set moderation_state='${mediaState}' where id='${media}';`);
    if (isGalleryHold(hold)) {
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
    db.applyFile(forward);
    const hiddenPhoto = false, primaryHidden = false, stillHeld = false;
    const checkPrimary = hold === "needs_review" || hold.startsWith("photo-only") || hold === "primary";
    expect(state(post)).toBe(stillHeld ? parentState : "approved");
    if (stillHeld) {
      expect(service(`select id from public.read_social_post('${post}','${bob}');`)).toBe("");
    } else {
      expect(service(`select body from public.read_social_post('${post}','${bob}');`)).toBe(hold.startsWith("photo-only") ? "" : "Held post");
    }
    if (checkPrimary) {
      expect(db.sql(`select moderation_state from public.social_post_media where id='${media}';`))
        .toBe(primaryHidden ? (isPrimaryHold(hold) ? mediaState : "needs_review") : "approved");
      expect(service(`select object_key from public.read_social_post_media('${bob}','${media}');`)).toBe(primaryHidden ? "" : key);
    }
    if (!stillHeld && checkPrimary) {
      const shownPhoto = primaryHidden ? "" : `${media}|Held photo`;
      expect(service(`select concat_ws('|',photo_media_id,photo_alt_text) from public.read_social_post('${post}','${bob}');`))
        .toBe(shownPhoto);
      expect(service(`select concat_ws('|',feed.photo_media_id,feed.photo_alt_text)
        from public.social_posts post, public.read_social_post_feed(
          '${bob}','discover',null,post.created_at + interval '1 microsecond','${post}',51
        ) feed where post.id='${post}' and feed.id=post.id;`)).toBe(shownPhoto);
    }
    if (!stillHeld && checkPrimary) {
      db.applyFile(rollback);
      const shownPhoto = primaryHidden ? "" : `${media}|Held photo`;
      expect(service(`select concat_ws('|',photo_media_id,photo_alt_text) from public.read_social_post('${post}','${bob}');`))
        .toBe(shownPhoto);
      expect(service(`select concat_ws('|',feed.photo_media_id,feed.photo_alt_text)
        from public.social_posts post, public.read_social_post_feed(
          '${bob}','discover',null,post.created_at + interval '1 microsecond','${post}',51
        ) feed where post.id='${post}' and feed.id=post.id;`)).toBe(shownPhoto);
      db.applyFile(forward);
    }
    if (isGalleryHold(hold)) {
      expect(service(`select moderation_state from public.read_social_post_extra_photos(array['${post}']::uuid[],'${bob}');`))
        .toBe(hiddenPhoto ? "" : "approved");
      const galleryId = db.sql(`select media_id from public.social_post_extra_photos where post_id='${post}';`);
      expect(service(`select object_key from public.read_social_post_extra_photo_object('${bob}','${galleryId}');`))
        .toBe(hiddenPhoto ? "" : `social-extra/${galleryId}/image.jpg`);
    }
    if (hold === "video") {
      expect(service(`select review_state from public.read_social_post_videos(array['${post}']::uuid[],'${bob}');`))
        .toBe(mediaState === "rejected" ? "" : "approved");
    }
    service(`select id from public.edit_social_post(
      '${post}','${alice}',0,'standard','public','Edited words',null,null,'{}','open',
      ${hold === "primary" ? `'${media}','Held photo'` : "null,null"},true
    );`);
    expect(state(post)).toBe("approved");
    expect(service(`select id from public.read_social_post('${post}','${bob}');`)).toBe(post);
    if (hold === "primary") {
      expect(service(`select object_key from public.read_social_post_media('${bob}','${media}');`)).toBe(hiddenPhoto ? "" : key);
    }
  });
});
