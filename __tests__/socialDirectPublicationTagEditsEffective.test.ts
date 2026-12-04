import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const skipReason = postgresSkipReason();
const alice = "a2910000-0000-4000-8000-000000000001";
let db: PostgresSession;
beforeAll(async () => {
  if (skipReason) return;
  db = await startMigratedPostgres({ label: "social-tag-edits" });
  db.sql(`insert into public.profiles(id,handle) values ('${alice}','pubalice');`);
}, 300_000);
afterAll(async () => db?.stop());
function service(statement: string): string { return db.sql(asServiceRole(statement)); }
function textPost(body: string): string {
  return service(`select id from public.create_social_post('${alice}','pubalice','standard','public','${body}',null,null,'{}','open',null,null,null,null,null,null,null,'{}');`);
}
describe.skipIf(skipReason !== null)("Social tag edits", () => {
  it.each(["text", "photo"])("edits person tags on a %s post without replacing its media", (kind) => {
    const target = db.sql("select gen_random_uuid();");
    const handle = `tag${kind}`;
    db.sql(`insert into public.profiles(id, handle) values ('${target}', '${handle}');`);
    let post: string;
    let media: string | null = null;
    if (kind === "photo") {
      media = db.sql("select gen_random_uuid();");
      const key = service(`select object_key from public.reserve_social_post_media_upload('${alice}','${media}',repeat('a',64),800,800,100);`);
      db.sql(`update public.social_post_media_uploads set screened=true where media_id='${media}';`);
      post = service(`select id from public.create_social_post('${alice}','pubalice','standard','public','Original',null,null,'{}','open',
        '${media}','${key}',repeat('a',64),800,800,100,'Pub photo','{}');`);
    } else post = textPost("Original");
    const edited = service(`select id from public.edit_social_post_with_tags('${post}','${alice}',0,'standard','public','Original',
      null,null,'{}','open',${media ? `'${media}'` : "null"},${media ? "'Pub photo'" : "null"},false,array['${handle}']);`);
    expect(edited).toBe(post);
    expect(service(`select handle from public.read_social_post_tags_many('${target}',array['${post}']::uuid[]);`)).toBe(handle);
    expect(db.sql(`select coalesce(photo_media_id::text,'none') from public.social_posts where id='${post}';`)).toBe(media ?? "none");
  });
  it.each([
    ["omitted", "null", "target"],
    ["empty", "'{}'::text[]", ""],
    ["explicit", "explicit", "target"],
  ])('replaces a photo with %s tags', (_case, tags, expected) => {
    const target = db.sql("select gen_random_uuid();");
    const handle = `tag${_case}`;
    db.sql(`insert into public.profiles(id,handle) values ('${target}','${handle}');`);
    const tagSql = tags === "explicit" ? `array['${handle}']` : tags;
    const original = db.sql("select gen_random_uuid();");
    const originalKey = service(`select object_key from public.reserve_social_post_media_upload(
      '${alice}','${original}',repeat('a',64),800,800,100
    );`);
    db.sql(`update public.social_post_media_uploads set screened=true where media_id='${original}';`);
    const post = service(`select id from public.create_social_post(
      '${alice}','pubalice','standard','public','Photo tags',null,null,'{}','open',
      '${original}','${originalKey}',repeat('a',64),800,800,100,'Original',array['${handle}']
    );`);
    const replacement = db.sql("select gen_random_uuid();");
    const replacementKey = service(`select object_key from public.reserve_social_post_media_upload(
      '${alice}','${replacement}',repeat('b',64),800,800,100
    );`);
    db.sql(`update public.social_post_media_uploads set screened=true where media_id='${replacement}';`);
    expect(service(`select id from public.edit_social_post_with_media(
      '${post}','${alice}',0,'standard','public','Photo tags',null,null,'{}','open',
      '${replacement}','Replacement',true,'${replacementKey}',repeat('b',64),800,800,100,${tagSql}
    );`)).toBe(post);
    expect(service(`select handle from public.read_social_post_tags_many('${target}',array['${post}']::uuid[]);`)).toBe(expected ? handle : "");
  });
  it.each([
    ["omitted", null, "target"],
    ["empty", "'{}'::text[]", ""],
    ["explicit", "explicit", "target"],
  ])('removes a photo with %s tags', (_case, tags, expected) => {
    const target = db.sql("select gen_random_uuid();");
    const handle = `remove${_case}`;
    db.sql(`insert into public.profiles(id,handle) values ('${target}','${handle}');`);
    const tagSql = tags === "explicit" ? `array['${handle}']` : tags;
    const media = db.sql("select gen_random_uuid();");
    const key = service(`select object_key from public.reserve_social_post_media_upload('${alice}','${media}',repeat('a',64),800,800,100);`);
    db.sql(`update public.social_post_media_uploads set screened=true where media_id='${media}';`);
    const post = service(`select id from public.create_social_post('${alice}','pubalice','standard','public','Photo tags',null,null,'{}','open',
      '${media}','${key}',repeat('a',64),800,800,100,'Original',array['${handle}']);`);
    const edit = tags === null ? "edit_social_post" : "edit_social_post_with_tags";
    expect(service(`select id from public.${edit}('${post}','${alice}',0,'standard','friends','Photo tags',null,null,'{}','open',null,null,true${tags === null ? "" : `,${tagSql}`});`)).toBe(post);
    expect(db.sql(`select coalesce(string_agg(profile.handle, ','), '') from public.social_post_tag_proposals proposal
      join public.profiles profile on profile.id=proposal.target_profile_id
      where proposal.post_id='${post}' and proposal.media_id is null and proposal.state='approved'
        and proposal.audience_visibility='friends';`)).toBe(expected ? handle : "");
  });
  it.each(["author", "target"])("replaces a photo after the %s blocks the other person", (blocker) => {
    const author = db.sql("select gen_random_uuid();");
    const blocked = db.sql("select gen_random_uuid();");
    const kept = db.sql("select gen_random_uuid();");
    const suffix = blocker === "author" ? "a" : "t";
    db.sql(`insert into public.profiles(id, handle) values
      ('${author}', 'replaceauthor${suffix}'), ('${blocked}', 'replaceblocked${suffix}'), ('${kept}', 'replacekept${suffix}');`);
    const original = db.sql("select gen_random_uuid();");
    const originalKey = service(`select object_key from public.reserve_social_post_media_upload('${author}','${original}',repeat('a',64),800,800,100);`);
    db.sql(`update public.social_post_media_uploads set screened=true where media_id='${original}';`);
    const post = service(`select id from public.create_social_post(
      '${author}','replaceauthor${suffix}','standard','public','Photo tags',null,null,'{}','open',
      '${original}','${originalKey}',repeat('a',64),800,800,100,'Original',array['replaceblocked${suffix}','replacekept${suffix}']
    );`);
    service(`select public.set_social_block('${blocker === "author" ? author : blocked}','${blocker === "author" ? blocked : author}',true);`);
    const replacement = db.sql("select gen_random_uuid();");
    const replacementKey = service(`select object_key from public.reserve_social_post_media_upload('${author}','${replacement}',repeat('b',64),800,800,100);`);
    db.sql(`update public.social_post_media_uploads set screened=true where media_id='${replacement}';`);
    expect(service(`select id from public.edit_social_post_with_media(
      '${post}','${author}',0,'standard','public','Photo tags',null,null,'{}','open',
      '${replacement}','Replacement',true,'${replacementKey}',repeat('b',64),800,800,100,null
    );`)).toBe(post);
    expect(db.sql(`select coalesce(string_agg(profile.handle, ',' order by profile.handle), '')
      from public.social_post_tag_proposals proposal join public.profiles profile on profile.id=proposal.target_profile_id
      where proposal.post_id='${post}' and proposal.media_id='${replacement}' and proposal.state='approved';`)).toBe(`replacekept${suffix}`);
  });
});
