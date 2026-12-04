import { readdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { postgresSkipReason } from "./helpers/postgres";

type Session = {
  sqlFile(path: string): void;
  sql(statement: string): { ok: boolean; out: string; err: string };
  reloadPostgrestSchema(): Promise<void>;
  stop(): Promise<void>;
  restBaseUrl: string;
  serviceRoleKey: string;
};

const skipReason = postgresSkipReason();
const owner = "a2920000-0000-4000-8000-000000000001";
const post = "a2920000-0000-4000-8000-000000000002";
const primary = "a2920000-0000-4000-8000-000000000003";
const gallery = "a2920000-0000-4000-8000-000000000004";
const ordinary = "a2920000-0000-4000-8000-000000000005";
const heldPost = "a2920000-0000-4000-8000-000000000006";
const heldPrimary = "a2920000-0000-4000-8000-000000000007";
const nativeFetch = globalThis.fetch;
let session: Session | undefined;
let store: typeof import("@/lib/socialPostStore").supabaseSocialPostStore;
const requests: string[] = [];

beforeAll(async () => {
  if (skipReason) return;
  // @ts-expect-error The session harness is JavaScript without declarations.
  const harness = await import("../scripts/rls/session-harness.mjs") as { startRlsSession(): Promise<Session> };
  session = await harness.startRlsSession();
  try {
    const migrations = join(process.cwd(), "supabase/migrations");
    const migration = "20261204125100_0300_social_direct_publication.sql";
    for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql") && name > "20260806035204_0070_v1_release_security.sql" && name < migration).sort()) {
      session.sqlFile(join(migrations, name));
    }
    const result = session.sql(`
      insert into public.profiles(id,handle) values ('${owner}','galleryproof');
      insert into public.social_post_media(id,generation,owner_profile_id,object_key,sha256,width,height,byte_size,moderation_state)
      values ('${primary}','${primary}','${owner}','social/${primary}/${primary}/image.jpg',repeat('a',64),800,800,100,'needs_review');
      insert into public.social_posts(id,author_profile_id,author_handle,kind,visibility,body,area_slug,venue_id,comment_policy,photo_media_id,photo_alt_text,moderation_state,moderated_at)
      values ('${post}','${owner}','galleryproof','standard','public','','camden','gallery-venue','open','${primary}','Held primary','needs_review',now()),
        ('${ordinary}','${owner}','galleryproof','standard','public','Ordinary public post','camden',null,'open',null,null,'approved',now());
      update public.social_posts set hashtags = array['gallery'] where id = '${post}';
      insert into public.social_post_extra_photos(media_id,post_id,owner_profile_id,position,object_key,sha256,width,height,byte_size,alt_text,moderation_state)
      values ('${gallery}','${post}','${owner}',2,'social-extra/${gallery}/image.jpg',repeat('b',64),800,800,100,'Gallery photo','pending');
    `);
    if (!result.ok) throw new Error(result.err);
    session.sqlFile(join(migrations, migration));
    for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql") && name > migration).sort()) {
      session.sqlFile(join(migrations, name));
    }
    await session.reloadPostgrestSchema();
    vi.stubEnv("SUPABASE_URL", session.restBaseUrl);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", session.serviceRoleKey);
    vi.stubEnv("VERCEL_ENV", "preview");
    const base = session.restBaseUrl;
    const origin = new URL(base).origin;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const requested = input instanceof Request ? input.url : String(input);
      requests.push(requested);
      if (new URL(requested).origin !== origin) throw new Error("Unexpected external HTTP request");
      const local = requested.replace(`${base}/rest/v1`, base);
      return nativeFetch(input instanceof Request ? new Request(local, input) : local, init);
    });
    vi.resetModules();
    ({ supabaseSocialPostStore: store } = await import("@/lib/socialPostStore"));
  } catch (error) {
    await session.stop();
    session = undefined;
    throw error;
  }
}, 600_000);

afterAll(async () => {
  try { await session?.stop(); } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

describe.skipIf(skipReason !== null)("migrated gallery-only posts in durable feeds", () => {
  it("publishes the previously held photo across feeds", async () => {
    const markers = session!.sql(`select json_build_object(
      'primary', (select legacy_screening_pending from public.social_post_media where id='${primary}'),
      'gallery', (select legacy_screening_pending from public.social_post_extra_photos where media_id='${gallery}'))`);
    expect(markers.ok).toBe(true);
    expect(JSON.parse(markers.out)).toEqual({ primary: true, gallery: true });
    const actor = { accountId: owner, profileId: owner, handle: "galleryproof" };
    const author = await store.authorFeed(actor, actor, { limit: 20 });
    expect(author.totalCount).toBe(2);
    expect(author.posts.map((item) => item.id)).toContain(post);
    expect(author.posts.find((item) => item.id === post)?.photo?.mediaId).toBe(primary);
    expect(author.posts.find((item) => item.id === post)?.photo?.moderationState).toBe("approved");
    const venue = await store.venueMedia(actor, "gallery-venue", 20);
    expect(venue.map((item) => item.id)).toContain(post);
    expect(venue.find((item) => item.id === post)?.photo).toMatchObject({ mediaId: primary });
    const projection = session!.sql(`select json_build_object('id', photo_media_id, 'alt', photo_alt_text)
      from public.read_social_venue_posts('${owner}', 'gallery-venue', 20) where id = '${post}'`);
    expect(projection.ok).toBe(true);
    expect(JSON.parse(projection.out)).toEqual({ id: primary, alt: "Held primary" });
    const visitor = { accountId: ordinary, profileId: ordinary, handle: "visitor" };
    expect((await store.venueMedia(visitor, "gallery-venue", 20)).find((item) => item.id === post)).toBeUndefined();
    for (const input of [{ lane: "discover" as const }, { lane: "nearby" as const, area: "camden" as const }, { lane: "discover" as const, tag: "gallery" }]) {
      requests.length = 0;
      const owned = await store.feed(actor, input);
      expect(owned.posts.find((item) => item.id === post)?.photo).toMatchObject({ mediaId: primary });
      expect(requests.filter((url) => url.includes("read_social_post_outbox_item"))).toHaveLength(0);
      const viewed = await store.feed(visitor, input);
      expect(viewed.posts.find((item) => item.id === post)?.photo?.mediaId).toBe(primary);
    }
    const lane = await store.londonLane({ limit: 20 });
    expect(lane.posts.map((item) => item.id)).toContain(ordinary);
    expect(lane.posts.map((item) => item.id)).toContain(post);
  });

  it("keeps an all-held photo post visible to its author", async () => {
    const result = session!.sql(`
      insert into public.social_post_media(id,generation,owner_profile_id,object_key,sha256,width,height,byte_size,moderation_state)
      values ('${heldPrimary}','${heldPrimary}','${owner}','social/${heldPrimary}/${heldPrimary}/image.jpg',repeat('c',64),800,800,100,'needs_review');
      insert into public.social_posts(id,author_profile_id,author_handle,kind,visibility,body,area_slug,comment_policy,photo_media_id,photo_alt_text,moderation_state,moderated_at)
      values ('${heldPost}','${owner}','galleryproof','standard','public','','camden','open','${heldPrimary}','Held photo','needs_review',now());
    `);
    expect(result.ok).toBe(true);
    const actor = { accountId: owner, profileId: owner, handle: "galleryproof" };
    const author = await store.authorFeed(actor, actor, { limit: 20 });
    expect(author.totalCount).toBe(3);
    expect(author.posts.find((item) => item.id === heldPost)?.photo?.mediaId).toBe(heldPrimary);
    expect(author.posts.find((item) => item.id === heldPost)?.photo?.moderationState).toBe("needs_review");
    const single = await store.read(heldPost, actor) ?? await store.readOwned(heldPost, actor);
    expect(single?.photo).toMatchObject({ mediaId: heldPrimary, moderationState: "needs_review" });
    const mixed = await store.read(post, actor);
    expect(mixed?.photo).toMatchObject({ mediaId: primary });
    const visitor = { accountId: ordinary, profileId: ordinary, handle: "visitor" };
    expect((await store.read(post, visitor))?.photo?.mediaId).toBe(primary);
  });
  it("includes approved gallery-only and video-only posts for signed-out readers", async () => {
    const result = session!.sql(`
      insert into public.social_post_media(id,generation,owner_profile_id,object_key,sha256,width,height,byte_size,moderation_state)
      values ('a2920000-0000-4000-8000-000000000013','a2920000-0000-4000-8000-000000000013','${owner}',
        'social/a2920000-0000-4000-8000-000000000013/a2920000-0000-4000-8000-000000000013/image.jpg',repeat('a',64),800,800,100,'needs_review');
      insert into public.social_posts(id,author_profile_id,author_handle,kind,visibility,body,area_slug,comment_policy,photo_media_id,photo_alt_text,moderation_state,moderated_at)
      values ('a2920000-0000-4000-8000-000000000010','${owner}','galleryproof','standard','public','','camden','open',
        'a2920000-0000-4000-8000-000000000013','Held','approved',now());
      insert into public.social_post_extra_photos(media_id,post_id,owner_profile_id,position,object_key,sha256,width,height,byte_size,alt_text,moderation_state)
      values ('a2920000-0000-4000-8000-000000000011','a2920000-0000-4000-8000-000000000010','${owner}',2,'social-extra/a2920000-0000-4000-8000-000000000011/image.jpg',repeat('d',64),800,800,100,'Gallery only','approved');
      insert into public.social_video_uploads(id,owner_profile_id,object_key,content_type,declared_bytes,expires_at,video_screened_at)
      values ('a2920000-0000-4000-8000-000000000012','${owner}','social-video/a2920000-0000-4000-8000-000000000012/video.mp4','video/mp4',100,now()+interval '1 hour',now());
      select id from public.create_social_short_video_post('${owner}','galleryproof','standard','public','','camden',null,'{}','open',false,
        'gallery-video-proof',repeat('f',64),'a2920000-0000-4000-8000-000000000012',100,98,1);
    `);
    if (!result.ok) throw new Error(result.err);
    const videoId = result.out.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0];
    expect(videoId).toBeDefined();
    const page = await store.londonLane({ limit: 20 });
    const galleryPost = page.posts.find((item) => item.id === "a2920000-0000-4000-8000-000000000010");
    expect(galleryPost?.extraPhotos?.[0]?.altText).toBe("Gallery only");
    expect(page.posts.find((item) => item.id === videoId)?.video?.reviewState).toBe("approved");
    expect(await store.londonLaneHasPost(galleryPost!.id)).toBe(true);
    expect(await store.londonLaneHasPost(videoId!)).toBe(true);
  });

});
