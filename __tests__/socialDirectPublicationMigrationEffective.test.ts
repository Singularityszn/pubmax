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

    const review = (revision: number) => service(`select public.review_social_story('${story}','rejected',${revision},'terrorism');`);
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
});
