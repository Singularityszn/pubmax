import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const AUTHOR = "00000000-0000-4000-8000-0000000000a1";
const FOLLOWER = "00000000-0000-4000-8000-0000000000b2";
const STRANGER = "00000000-0000-4000-8000-0000000000e5";
const STORY = "10000000-0000-4000-8000-000000000001";
const SKIP = postgresSkipReason();
let db: PostgresSession;

beforeAll(async () => {
  if (SKIP) return;
  db = await startMigratedPostgres({ label: "social-stories" });
  db.sql(`
    insert into public.profiles (id, handle) values ('${AUTHOR}', 'alice'), ('${FOLLOWER}', 'bob'), ('${STRANGER}', 'eve');
    insert into public.private_social_accounts (profile_id, clerk_user_id)
      values ('${AUTHOR}', 'author'), ('${FOLLOWER}', 'follower'), ('${STRANGER}', 'stranger');
    insert into public.follows (follower_id, followee_id) values ('${FOLLOWER}', '${AUTHOR}');
  `);
}, 300_000);
afterAll(async () => db?.stop());

const read = (viewer: string) => `select id from public.read_social_stories('${viewer}', '${STORY}');`;
const action = (viewer: string, kind: string) => `select public.act_on_social_story('${viewer}', '${STORY}', '${kind}');`;

describe.skipIf(SKIP !== null)("Social story access on PostgreSQL", () => {
  it("checks access at every read and write, expires media, and rolls back its schema", () => {
    expect(db.sql(asServiceRole(read(FOLLOWER)))).toBe("");
    db.sql(`insert into public.social_stories (id, author_profile_id, kind, request_digest, state)
      values ('${STORY}', '${AUTHOR}', 'photo', '${"a".repeat(64)}', 'approved');`);
    expect(db.sql(asServiceRole(read(FOLLOWER)))).toBe(STORY);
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

    for (const role of ["anon", "authenticated"] as const) {
      for (const sql of [read(AUTHOR), viewers(AUTHOR), action(AUTHOR, "delete"), "select * from public.social_stories", "select * from public.social_story_activity"]) {
        expect(db.expectRefusal(asBrowserRole(role, AUTHOR, sql))).toMatch(/permission denied/);
      }
    }
    expect(db.sql(asServiceRole(action(AUTHOR, "delete")))).toBe("t");
    expect(db.sql(asServiceRole(read(AUTHOR)))).toBe("");
    db.sql(`update public.social_stories set state = 'approved', created_at = now() - interval '25 hours' where id = '${STORY}';`);
    expect(db.sql(asServiceRole(read(AUTHOR)))).toBe("");
    expect(db.sql(asServiceRole(action(FOLLOWER, "seen")))).toBe("f");
    db.applyFile(join(process.cwd(), "supabase/migrations/rollback/20261201200000_0287_social_stories_rollback.sql"));
    expect(db.expectRefusal(asServiceRole(read(AUTHOR)))).toMatch(/does not exist/);
  });
});
