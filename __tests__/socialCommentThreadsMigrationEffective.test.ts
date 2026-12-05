import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asBrowserRole, asServiceRole, postgresSkipReason, startMigratedPostgres, type PostgresSession } from "./helpers/postgres";

const ALICE = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const EVE = "00000000-0000-4000-8000-0000000000e5";
const POST = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000002";
const FORWARD = join(process.cwd(), "supabase/migrations/20261201180100_0285_social_comment_threads.sql");
const ROLLBACK = join(process.cwd(), "supabase/migrations/rollback/20261201180100_0285_social_comment_threads_rollback.sql");
const skipReason = postgresSkipReason();

let database: PostgresSession;

beforeAll(async () => {
  if (skipReason) return;
  database = await startMigratedPostgres({ label: "social-comment-threads" });
  database.applyFile(join(process.cwd(), "supabase/migrations/rollback/20261204210000_0302_social_direct_publication_rollback.sql"));
  database.sql(`
    insert into public.profiles (id, handle) values ('${ALICE}', 'alice'), ('${BOB}', 'bob'), ('${EVE}', 'eve');
    insert into public.follows (follower_id, followee_id) values ('${ALICE}', '${BOB}'), ('${BOB}', '${ALICE}');
    insert into public.social_posts (id, author_profile_id, author_handle, kind, visibility, body, comment_policy, moderation_state, moderated_at)
      values ('${POST}', '${ALICE}', 'alice', 'standard', 'friends', 'First pub', 'open', 'approved', now()),
             ('${OTHER}', '${ALICE}', 'alice', 'standard', 'friends', 'Second pub', 'open', 'approved', now());
  `);
}, 300_000);

afterAll(async () => database?.stop());

function reply(viewer: string, post: string, parent: string, key: string): string {
  return `select id from public.create_social_comment_reply('${viewer}', '${post}', '${parent}', 'alice', 'A reply', '${key.repeat(64)}', '${"b".repeat(64)}');`;
}

function readReplies(viewer: string, parent: string): string {
  return `select id from public.read_social_comment_thread('${viewer}', '${POST}', null, null, 10, '${parent}');`;
}

describe.skipIf(skipReason !== null)("Social comment threads on effective PostgreSQL", () => {
  it("keeps the old read working, hides replies by audience and parent, and rolls back without exposing them", () => {
    database.applyFile(ROLLBACK);
    const root = database.sql(asServiceRole(`
      select id from public.create_social_comment('${BOB}', '${POST}', 'bob', 'First comment', '${"c".repeat(64)}', '${"d".repeat(64)}');
    `));
    database.sql(asServiceRole(`select public.complete_social_interaction_moderation('comment', '${root}', 'approved');`));
    expect(database.expectRefusal(asServiceRole(readReplies(ALICE, root)))).toMatch(/does not exist/);
    database.applyFile(FORWARD);

    expect(database.expectRefusal(asServiceRole(reply(ALICE, OTHER, root, "e")))).toMatch(/comment not found/);
    expect(database.expectRefusal(asServiceRole(reply(EVE, POST, root, "e")))).toMatch(/post not found/);
    const replyId = database.sql(asServiceRole(reply(ALICE, POST, root, "a")));
    expect(database.sql(asServiceRole(reply(ALICE, POST, root, "a")))).toBe(replyId);
    expect(database.sql(asServiceRole(readReplies(BOB, root)))).toBe("");
    database.sql(asServiceRole(`select public.complete_social_interaction_moderation('comment', '${replyId}', 'approved');`));
    expect(database.expectRefusal(asServiceRole(reply(ALICE, POST, replyId, "f")))).toMatch(/comment not found/);
    expect(database.sql(asServiceRole(readReplies(BOB, root)))).toBe(replyId);
    expect(database.sql(asServiceRole(readReplies(EVE, root)))).toBe("");
    expect(database.sql(asServiceRole(`select id from public.read_social_comments('${ALICE}', '${POST}', null, null, 10);`))).toBe(root);
    const report = asServiceRole(`select id from public.report_social_content('${ALICE}', 'comment', '${replyId}', 'spam');`);
    expect(database.sql(report)).toMatch(/^[0-9a-f-]{36}$/);

    for (const role of ["anon", "authenticated"] as const) {
      expect(database.expectRefusal(asBrowserRole(role, BOB, readReplies(BOB, root)))).toMatch(/permission denied/);
      expect(database.expectRefusal(asBrowserRole(role, BOB, reply(BOB, POST, root, "e")))).toMatch(/permission denied/);
      expect(database.expectRefusal(asBrowserRole(role, BOB, `select public.remove_social_comment('${BOB}', '${root}');`))).toMatch(/permission denied/);
      expect(database.expectRefusal(asBrowserRole(role, BOB, "select * from public.social_comments;"))).toMatch(/permission denied/);
    }
    expect(database.sql(asServiceRole(`select public.remove_social_comment('${ALICE}', '${root}');`))).toBe("f");
    const remove = asServiceRole(`select public.remove_social_comment('${BOB}', '${root}');`);
    expect(database.sql(remove)).toBe("t");
    expect(database.sql(remove)).toBe("t");
    expect(database.sql(asServiceRole(readReplies(ALICE, root)))).toBe("");
    expect(database.expectRefusal(report)).toMatch(/content not found/);
    database.applyFile(ROLLBACK);
    expect(database.sql(asServiceRole(`select count(*) from public.read_social_comments('${ALICE}', '${POST}', null, null, 10);`))).toBe("0");
    expect(database.sql(`select body from public.social_comments where id = '${replyId}';`)).toBe("Removed");
  });
});
