import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startPostgres, type PostgresSession } from "./helpers/postgres";

let database: PostgresSession;
const root = join(process.cwd(), "supabase/migrations");
const migration = "20261125210000_0276_plan_push_owners.sql";
const MEMBER = "11111111-1111-4111-8111-111111111111";
const STRANGER = "22222222-2222-4222-8222-222222222222";
const PROFILE = "33333333-3333-4333-8333-333333333333";
const OTHER_PROFILE = "44444444-4444-4444-8444-444444444444";
const SESSION = "55555555-5555-4555-8555-555555555555";
const OTHER_SESSION = "66666666-6666-4666-8666-666666666666";
const PLAN = "77777777-7777-4777-8777-777777777777";

beforeAll(async () => {
  database = await startPostgres({ label: "plan-push-owners" });
  database.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
  database.sql(`
    create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users(id), not_after timestamptz);
    create table public.profiles (id uuid primary key, user_id uuid references auth.users(id), tombstoned_at timestamptz);
    create table public.plan_crew_members (plan_id uuid, user_id uuid references auth.users(id), membership_revoked_at timestamptz);
    create table public.conversations (id uuid primary key);
    create table public.messages (id uuid primary key);
    insert into auth.users (id) values ('${MEMBER}'), ('${STRANGER}');
    insert into auth.sessions (id,user_id) values ('${SESSION}','${MEMBER}'), ('${OTHER_SESSION}','${STRANGER}');
    insert into public.profiles (id,user_id) values ('${PROFILE}','${MEMBER}'), ('${OTHER_PROFILE}','${STRANGER}');
    insert into public.plan_crew_members (plan_id,user_id) values ('${PLAN}','${MEMBER}');
  `);
  database.applyFile(join(root, "20260717120000_0039_push_tokens.sql"));
  database.applyFile(join(root, "20260723121000_0052_web_push_subscriptions.sql"));
  database.applyFile(join(root, "20261116220000_0242_message_notifications.sql"));
  database.sql("insert into public.push_tokens (token,platform) values ('public-only','ios')");
});
afterAll(async () => { await database?.stop(); });

it("selects only opted-in members with active sessions, then safely rolls back", async () => {
  expect((await database.attempt(`set role service_role; select * from public.plan_push_targets('${PLAN}')`)).ok).toBe(false);
  database.applyFile(join(root, migration));
  database.sql(`insert into public.push_tokens (token,platform,owner_profile_id,owner_session_id) values
    ('member-ios','ios','${PROFILE}','${SESSION}'),
    ('member-web','web','${PROFILE}','${SESSION}'),
    ('other-plan','android','${OTHER_PROFILE}','${OTHER_SESSION}'),
    ('wrong-session','ios','${PROFILE}','${OTHER_SESSION}');`);
  const targets = () => database.sql(`set role service_role; select string_agg(token, ',' order by token) from public.plan_push_targets('${PLAN}')`);
  expect(targets()).toBe("member-ios,member-web");
  expect((await database.attempt(`set role anon; select * from public.plan_push_targets('${PLAN}')`)).ok).toBe(false);
  expect((await database.attempt(`set role authenticated; select owner_profile_id from public.push_tokens`)).ok).toBe(false);
  database.sql(`update public.plan_crew_members set membership_revoked_at=now()`);
  expect(targets()).toBe("");
  database.sql("update public.plan_crew_members set membership_revoked_at=null");
  database.sql(`update auth.users set banned_until=now()+interval '1 day' where id='${MEMBER}'`);
  expect(targets()).toBe("");
  database.sql(`update auth.users set banned_until=null where id='${MEMBER}'`);
  database.sql(`update public.profiles set tombstoned_at=now() where id='${PROFILE}'`);
  expect(targets()).toBe("");
  database.sql(`update public.profiles set tombstoned_at=null where id='${PROFILE}'`);
  database.sql(`update auth.sessions set not_after=now()-interval '1 second' where id='${SESSION}'`);
  expect(targets()).toBe("");
  database.sql(`update auth.sessions set not_after=null where id='${SESSION}'`);
  expect(targets()).toBe("member-ios,member-web");
  database.sql("update public.push_tokens set owner_profile_id=null, owner_session_id=null where token='member-web'");
  expect(targets()).toBe("member-ios");
  database.sql(`delete from auth.sessions where id='${SESSION}'`);
  expect(targets()).toBe("");
  database.applyFile(join(root, "rollback", migration.replace(".sql", "_rollback.sql")));
  expect(database.sql("select to_regprocedure('public.plan_push_targets(uuid)') is null")).toBe("t");
  expect(database.sql("select count(*) from public.push_tokens")).toBe("5");
});
