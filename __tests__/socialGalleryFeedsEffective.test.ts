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
const nativeFetch = globalThis.fetch;
let session: Session | undefined;
let store: typeof import("@/lib/socialPostStore").supabaseSocialPostStore;

beforeAll(async () => {
  if (skipReason) return;
  // @ts-expect-error The session harness is JavaScript without declarations.
  const harness = await import("../scripts/rls/session-harness.mjs") as { startRlsSession(): Promise<Session> };
  session = await harness.startRlsSession();
  try {
    const migrations = join(process.cwd(), "supabase/migrations");
    const migration = "20261203120000_0294_social_direct_publication.sql";
    for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql") && name > "20260806035204_0070_v1_release_security.sql" && name < migration).sort()) {
      session.sqlFile(join(migrations, name));
    }
    const result = session.sql(`
      insert into public.profiles(id,handle) values ('${owner}','galleryproof');
      insert into public.social_post_media(id,generation,owner_profile_id,object_key,sha256,width,height,byte_size,moderation_state)
      values ('${primary}','${primary}','${owner}','social/${primary}/${primary}/image.jpg',repeat('a',64),800,800,100,'needs_review');
      insert into public.social_posts(id,author_profile_id,author_handle,kind,visibility,body,area_slug,comment_policy,photo_media_id,photo_alt_text,moderation_state,moderated_at)
      values ('${post}','${owner}','galleryproof','standard','public','','camden','open','${primary}','Held primary','needs_review',now()),
        ('${ordinary}','${owner}','galleryproof','standard','public','Ordinary public post','camden','open',null,null,'approved',now());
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
  it("includes the post in its author's feed and excludes it from the signed-out London lane", async () => {
    const actor = { accountId: owner, profileId: owner, handle: "galleryproof" };
    const author = await store.authorFeed(actor, actor, { limit: 20 });
    expect(author.totalCount).toBe(2);
    expect(author.posts.map((item) => item.id)).toContain(post);
    expect(author.posts.find((item) => item.id === post)?.photo).toBeNull();
    const lane = await store.londonLane({ limit: 20 });
    expect(lane.posts.map((item) => item.id)).toContain(ordinary);
    expect(lane.posts.map((item) => item.id)).not.toContain(post);
  });
});
