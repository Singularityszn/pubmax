import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";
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
  it("publishes new posts, replies and videos without losing the report gate", () => {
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
    expect(service(remove)).toBe("t");
    expect(db.sql(`select illegal_content_category from public.social_content_reports where id='${report}';`)).toBe("terrorism");
    expect(service(remove)).toBe("f");
    expect(db.sql(`select status from public.social_posts where id='${video}';`)).toBe("hidden");
    expect(service(`select id from public.read_social_post('${video}','${bob}');`)).toBe("");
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
    service(`select id from public.edit_social_post(
      '${oldCreate}','${alice}',0,'standard','public','An old client upload',null,null,'{}','open',null,null,true
    );`);
    expect(service(`select id from public.read_social_post('${oldCreate}','${bob}');`)).toBe(oldCreate);
  });
  it("lets staff hide a reported comment, and hide and restore a profile's covers in both stores", () => {
    const comment = service(`select id from public.create_social_comment(
      '${bob}','${textPost("Comment source")}','pubbob','Reported reply',repeat('3',64),repeat('4',64)
    );`);
    service(`select id from public.report_social_content('${alice}','comment','${comment}','harassment');`);
    expect(service(`select public.moderate_social_interaction('${moderator}','comment','${comment}','hide');`)).toBe("t");
    expect(db.sql(`select status from public.social_comments where id='${comment}';`)).toBe("hidden");

    const [profile, current, older, firstPhoto, secondPhoto] = Array.from({ length: 5 }, () => db.sql("select gen_random_uuid();"));
    db.sql(`insert into public.profiles(id, handle, cover_object_key, cover_generation, cover_moderation_state)
      values ('${profile}', 'twostorecover', 'covers/${profile}/${current}/cover.jpg', '${current}', 'approved');
      insert into public.profile_cover_photos(id, profile_id, position, generation, object_key)
      values ('${firstPhoto}', '${profile}', 1, '${current}', 'covers/${profile}/${current}/cover.jpg'),
        ('${secondPhoto}', '${profile}', 2, '${older}', 'covers/${profile}/${older}/cover.jpg');`);
    const covers = () => db.sql(`select (select cover_moderation_state from public.profiles where id='${profile}') || ':' ||
      string_agg(moderation_state, ',' order by position) from public.profile_cover_photos where profile_id='${profile}';`);
    expect(service(`select public.moderate_profile_cover_across_stores('twostorecover','hidden','reviewed');`)).toBe("t");
    expect(covers()).toBe("hidden:hidden,hidden");
    expect(service(`select public.moderate_profile_cover_across_stores('twostorecover','approved',null);`)).toBe("t");
    expect(covers()).toBe("approved:approved,approved");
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
  it.each(["photo", "video"])("publishes a new %s story at once and takes it down only after a report", (kind) => {
    const [author, reader] = ["author", "reader"].map((role) =>
      db.sql(`insert into public.profiles(id, handle) values (gen_random_uuid(), 'story${kind}${role}') returning id;`));
    db.sql(`insert into public.private_social_accounts(id,profile_id,clerk_user_id)
      values ('${author}','${author}','story-${kind}-author'),('${reader}','${reader}','story-${kind}-reader');
      insert into public.follows(follower_id,followee_id) values ('${reader}','${author}');`);
    const id = service(`insert into public.social_stories(author_profile_id,kind,request_digest,state,duration_seconds)
      values ('${author}','${kind}',repeat('a',64),'uploading',${kind === "video" ? 1 : "null"}) returning id;`);
    const read = () => service(`select id from public.read_social_stories('${reader}','${id}');`);
    expect(read()).toBe("");
    const upload = kind === "video"
      ? service(`select upload_id from public.create_social_video_upload('${author}','video/mp4',100);`)
      : null;
    expect(service(`select public.complete_social_story_upload(
      '${author}','${id}','${kind === "video" ? "pending" : "approved"}',${upload ? `'${upload}'` : "null"}
    );`)).toBe("t");
    expect(read()).toBe(id);
    expect(service(`select id from public.social_stories_for_review() where id='${id}';`)).toBe("");
    expect(service(`select public.act_on_social_story('${reader}','${id}','report');`)).toBe("t");
    const revision = service(`select review_revision from public.social_stories_for_review() where id='${id}';`);
    expect(service(`select public.review_social_story('${id}','rejected',${revision},'terrorism');`)).toBe("t");
    expect(read()).toBe("");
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
  });

});
