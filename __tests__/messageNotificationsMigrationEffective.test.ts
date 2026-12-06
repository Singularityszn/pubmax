import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startPostgres, type PostgresSession } from "./helpers/postgres";

import { exerciseBindingOrdering, FAST_CLOCK_BASE, type BindingVectorStore } from "./helpers/messageBindingVectors";
import { exercisePresenceOrdering } from "./helpers/messagePresenceVectors";

let database: PostgresSession;
const OWNER = "a0000000-0000-4000-8000-000000000001";
const SESSION = "d0000000-0000-4000-8000-000000000001";
const THREAD = "b0000000-0000-4000-8000-000000000001";
const MESSAGE = "c0000000-0000-4000-8000-000000000001";

beforeAll(async () => {
  database = await startPostgres({ label: "message-notifications" });
  database.applyFile(join(process.cwd(), "scripts/rls/session-fixture.sql"));
  database.sql(`create table public.conversations (id uuid primary key); create table public.messages (id uuid primary key);
    insert into auth.users(id) values ('${OWNER}'); insert into auth.sessions(id,user_id) values ('${SESSION}','${OWNER}');
    insert into public.conversations values ('${THREAD}'); insert into public.messages values ('${MESSAGE}');`);
});
afterAll(async () => { await database?.stop(); });

describe("message notification privacy migration", () => {
  it("targets live, enabled follower bindings and rolls back without changing consent", () => {
    const root = join(process.cwd(), "supabase/migrations");
    const migration = "20261202203000_0293_new_follower_push";
    const targets = () => database.sql(`set role service_role; select token from public.new_follower_push_targets('${OWNER}'); reset role;`);
    database.applyFile(join(root, "20261116220000_0242_message_notifications.sql"));
    try {
      database.sql(`insert into public.message_notification_preferences (user_id, enabled, preview) values ('${OWNER}', true, true);
        insert into public.message_push_subscriptions (endpoint_hash, user_id, session_id, token)
        values ('new-follower-hash', '${OWNER}', '${SESSION}', 'current-web-binding'),
               ('old-session-hash', '${OWNER}', 'd0000000-0000-4000-8000-000000000009', 'expired-web-binding');`);
      expect(database.sql("select to_regprocedure('public.new_follower_push_targets(uuid)') is null")).toBe("t");
      database.applyFile(join(root, `${migration}.sql`));
      try {
        expect(targets()).toBe("current-web-binding");
        expect(database.sql("select has_function_privilege('authenticated', 'public.new_follower_push_targets(uuid)', 'EXECUTE')")).toBe("f");
        database.sql("update public.message_notification_preferences set enabled = false");
        expect(targets()).toBe("");
        database.sql("update public.message_notification_preferences set enabled = true");
        expect(targets()).toBe("current-web-binding");
      } finally {
        database.applyFile(join(root, "rollback", `${migration}_rollback.sql`));
      }
      expect(database.sql("select to_regprocedure('public.new_follower_push_targets(uuid)') is null")).toBe("t");
      expect(database.sql("select enabled, preview from public.message_notification_preferences")).toBe("t|t");
      expect(database.sql("select count(*) from public.message_push_subscriptions")).toBe("2");
    } finally {
      database.applyFile(join(root, "rollback", "20261116220000_0242_message_notifications_rollback.sql"));
    }
  });

  it("adds durable consent and claims without granting browser access, then rolls back", async () => {
    expect(database.sql("select to_regclass('public.message_push_subscriptions') is null")).toBe("t");
    database.applyFile(join(process.cwd(), "supabase/migrations/20261116220000_0242_message_notifications.sql"));
    expect(database.sql("select to_regprocedure('public.message_notification_presence(uuid,uuid,text,text,uuid,bigint,bigint)') is null")).toBe("t");
    database.sql(`set role service_role;
      insert into public.message_notification_preferences(user_id) values ('${OWNER}');
      insert into public.message_notification_mutes(user_id, conversation_id) values ('${OWNER}', '${THREAD}');
      insert into public.message_push_subscriptions(endpoint_hash, user_id, session_id, token) values ('hash', '${OWNER}', '${SESSION}', 'private-token');
      insert into public.message_notification_claims(user_id, message_id) values ('${OWNER}', '${MESSAGE}'); reset role;`);
    expect(database.sql(`select enabled, preview from public.message_notification_preferences where user_id='${OWNER}'`)).toBe("f|f");
    database.sql(`update public.message_notification_preferences set enabled=true, preview=true where user_id='${OWNER}';
      update public.message_push_subscriptions set active_conversation_id='${THREAD}', last_seen=now() where endpoint_hash='hash';`);
    expect(database.sql(`select token from public.message_notification_targets('${OWNER}', '${THREAD}')`)).toBe("");
    database.applyFile(join(process.cwd(), "supabase/migrations/20261117100000_0243_message_notification_presence_order.sql"));
    expect(database.sql("select token, presence_activity_id, presence_revision from public.message_push_subscriptions where endpoint_hash='hash'")).toBe("private-token|0|0");
    expect(database.sql(`select token from public.message_notification_targets('${OWNER}', '${THREAD}')`)).toBe("");
    expect(database.sql(`select enabled, preview from public.message_notification_preferences where user_id='${OWNER}'`)).toBe("t|t");
    const presence = (conversation: string | null, activity: number, revision: number, session = SESSION) => database.sql(`set role service_role; select public.message_notification_presence('${OWNER}', '${session}', 'hash', 'private-token', ${conversation ? `'${conversation}'` : "null"}, ${activity}, ${revision}); reset role;`);
    await exercisePresenceOrdering({
      start: async scope => {
        const result = await database.sqlAsync(`set role service_role; select public.message_notification_presence_start(
          '${scope === "other-user" ? "a0000000-0000-4000-8000-000000000002" : OWNER}',
          '${scope === "other-session" ? "d0000000-0000-4000-8000-000000000002" : SESSION}',
          '${scope === "other-device" ? "other-hash" : "hash"}', '${scope === "wrong-secret" ? "wrong-token" : "private-token"}'); reset role;`);
        return result ? Number(result) : null;
      },
      write: async (thread, activity, revision, scope) => {
        return database.sql(`set role service_role; select public.message_notification_presence(
          '${scope === "other-user" ? "a0000000-0000-4000-8000-000000000002" : OWNER}',
          '${scope === "other-session" ? "d0000000-0000-4000-8000-000000000002" : SESSION}',
          '${scope === "other-device" ? "other-hash" : "hash"}', '${scope === "wrong-secret" ? "wrong-token" : "private-token"}',
          ${thread ? `'${thread}'` : "null"}, ${activity}, ${revision}); reset role;`) === "t";
      },
      suppressed: async () => database.sql(`select token from public.message_notification_targets('${OWNER}', '${THREAD}')`) === "",
    });
    database.sql(`update public.message_push_subscriptions set presence_activity_id=0, presence_revision=0, presence_generation=0`);
    const start = () => database.sql(`set role service_role; select public.message_notification_presence_start('${OWNER}', '${SESSION}', 'hash', 'private-token'); reset role;`);
    start();
    const otherThread = "b0000000-0000-4000-8000-000000000002";
    const activityA = 1;
    const activityB = 2;
    database.sql(`insert into public.conversations values ('${otherThread}')`);
    presence(THREAD, activityA, 1);
    start();
    presence(otherThread, activityB, 3);
    presence(null, activityA, 4);
    presence(THREAD, activityA, 2);
    expect(database.sql(`select token from public.message_notification_targets('${OWNER}', '${otherThread}')`)).toBe("");
    expect(database.sql(`select token from public.message_notification_targets('${OWNER}', '${THREAD}')`)).toBe("private-token");
    presence(null, activityB, 6);
    presence(otherThread, activityB, 5);
    expect(database.sql(`select token from public.message_notification_targets('${OWNER}', '${otherThread}')`)).toBe("private-token");
    presence(THREAD, activityA, 7, "d0000000-0000-4000-8000-000000000002");
    expect(database.sql(`select token from public.message_notification_targets('${OWNER}', '${THREAD}')`)).toBe("private-token");
    presence(THREAD, activityB, 7);
    expect(database.sql(`select token from public.message_notification_targets('${OWNER}', '${THREAD}')`)).toBe("");
    presence(null, activityB, 20);
    start();
    presence(THREAD, 3, 1);
    expect(database.sql(`select token from public.message_notification_targets('${OWNER}', '${THREAD}')`)).toBe("");
    database.sql(`update public.message_push_subscriptions set active_conversation_id='${THREAD}',last_seen=now()`);
    expect(database.sql(`select token from public.message_notification_targets('${OWNER}', '${THREAD}')`)).toBe("");
    const version = database.sql("select xmin::text from public.message_push_subscriptions where endpoint_hash='hash'");
    expect(database.sql(`set role service_role; select public.message_notification_bind('${OWNER}', '${SESSION}', 'hash', 'private-token');`)).toBe("t");
    database.sql("reset role;");
    expect(database.sql(`select token from public.message_notification_targets('${OWNER}', '${THREAD}')`)).toBe("");
    expect(database.sql("select xmin::text from public.message_push_subscriptions where endpoint_hash='hash'")).toBe(version);
    expect(database.sql(`select public.message_notification_bind('${OWNER}', '${SESSION}', 'hash', 'wrong-secret')`)).toBe("f");
    expect(database.sql(`select public.message_notification_bind('${OWNER}', 'd0000000-0000-4000-8000-000000000002', 'hash', 'private-token')`)).toBe("t");
    expect(database.sql("select active_conversation_id is null and last_seen is null and presence_activity_id = 0 and presence_revision = 0 from public.message_push_subscriptions where endpoint_hash='hash'")).toBe("t");
    expect(database.sql(`select public.message_notification_bind('${OWNER}', '${SESSION}', 'hash', 'private-token')`)).toBe("t");
    database.sql(`update public.message_push_subscriptions set active_conversation_id='${THREAD}',last_seen=now()`);
    database.sql("update public.message_push_subscriptions set last_seen=now()-interval '31 seconds'");
    expect(database.sql(`select token from public.message_notification_targets('${OWNER}', '${THREAD}')`)).toBe("private-token");
    expect(database.sql(`select enabled, preview from public.message_notification_preferences where user_id='${OWNER}'`)).toBe("t|t");
    for (const table of ["message_notification_preferences", "message_notification_mutes", "message_push_subscriptions", "message_notification_claims"]) {
      for (const role of ["anon", "authenticated"]) {
        expect(database.sql(`select has_table_privilege('${role}', 'public.${table}', 'SELECT,INSERT,UPDATE,DELETE')`)).toBe("f");
      }
    }
    expect(database.sql(`with claimed as (insert into public.message_notification_claims(user_id,message_id) values ('${OWNER}','${MESSAGE}') on conflict do nothing returning *) select count(*) from claimed`)).toBe("0");
    database.applyFile(join(process.cwd(), "supabase/migrations/rollback/20261117100000_0243_message_notification_presence_order_rollback.sql"));
    expect(database.sql("select to_regprocedure('public.message_notification_presence(uuid,uuid,text,text,uuid,bigint,bigint)') is null")).toBe("t");
    expect(database.sql(`select token from public.message_notification_targets('${OWNER}', '${THREAD}')`)).toBe("private-token");
    expect(database.sql(`select enabled, preview from public.message_notification_preferences where user_id='${OWNER}'`)).toBe("t|t");
    expect(database.sql("select count(*) from public.message_notification_mutes")).toBe("1");
    expect(database.sql("select count(*) from public.message_notification_claims")).toBe("1");
    expect(database.sql(`set role service_role; select public.message_notification_bind('${OWNER}', 'd0000000-0000-4000-8000-000000000002', 'hash', 'private-token'); reset role;`)).toBe("t");
    expect(database.sql("select active_conversation_id is null and last_seen is null from public.message_push_subscriptions where endpoint_hash='hash'")).toBe("t");
    database.applyFile(join(process.cwd(), "supabase/migrations/20261117100000_0243_message_notification_presence_order.sql"));
    expect(database.sql(`set role service_role; select public.message_notification_bind('${OWNER}', '${SESSION}', 'hash', 'private-token'); reset role;`)).toBe("t");
    start();
    presence(THREAD, 1, 1);
    expect(database.sql(`select token from public.message_notification_targets('${OWNER}', '${THREAD}')`)).toBe("");
    expect(database.sql("select has_function_privilege('service_role', 'public.message_notification_presence(uuid,uuid,text,text,uuid,bigint,bigint)', 'EXECUTE')")).toBe("t");
    expect(database.sql(`set role service_role; select public.message_notification_session_active('${OWNER}', '${SESSION}');`)).toBe("t");
    database.sql("reset role;");
    expect(database.sql(`select public.message_notification_session_active('a0000000-0000-4000-8000-000000000002', '${SESSION}')`)).toBe("f");
    database.sql(`update auth.sessions set not_after=now()-interval '1 second' where id='${SESSION}'`);
    expect(database.sql(`select public.message_notification_session_active('${OWNER}', '${SESSION}')`)).toBe("f");
    database.sql(`delete from auth.sessions where id='${SESSION}'`);
    expect(database.sql(`select public.message_notification_session_active('${OWNER}', '${SESSION}')`)).toBe("f");
    expect(database.sql("select count(*) from public.message_push_subscriptions")).toBe("1");
    expect(database.sql(`select token from public.message_notification_targets('${OWNER}', '${THREAD}')`)).toBe("");
    expect(database.sql("select count(*) from public.message_push_subscriptions")).toBe("0");
    database.sql("drop table auth.sessions");
    expect(database.sql(`select public.message_notification_session_active('${OWNER}', '${SESSION}')`)).toBe("f");
    database.sql("create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, not_after timestamptz)");
    for (const role of ["anon", "authenticated"]) expect(database.sql(`select has_function_privilege('${role}', 'public.message_notification_session_active(uuid,uuid)', 'EXECUTE')`)).toBe("f");
    for (const role of ["anon", "authenticated"]) expect(database.sql(`select has_function_privilege('${role}', 'public.message_notification_targets(uuid,uuid)', 'EXECUTE')`)).toBe("f");
    for (const role of ["anon", "authenticated"]) expect(database.sql(`select has_function_privilege('${role}', 'public.message_notification_bind(uuid,uuid,text,text)', 'EXECUTE')`)).toBe("f");
    for (const role of ["anon", "authenticated"]) expect(database.sql(`select has_function_privilege('${role}', 'public.message_notification_presence_start(uuid,uuid,text,text)', 'EXECUTE')`)).toBe("f");
    for (const role of ["anon", "authenticated"]) expect(database.sql(`select has_function_privilege('${role}', 'public.message_notification_presence(uuid,uuid,text,text,uuid,bigint,bigint)', 'EXECUTE')`)).toBe("f");
    database.sql(`delete from auth.users where id='${OWNER}'`);
    expect(database.sql("select count(*) from public.message_push_subscriptions")).toBe("0");
    expect(database.sql("select count(*) from public.message_notification_claims")).toBe("0");
    database.applyFile(join(process.cwd(), "supabase/migrations/rollback/20261117100000_0243_message_notification_presence_order_rollback.sql"));
    database.applyFile(join(process.cwd(), "supabase/migrations/rollback/20261116220000_0242_message_notifications_rollback.sql"));
    expect(database.sql("select to_regclass('public.message_push_subscriptions') is null")).toBe("t");
  });

  it("lets the device's last-issued binding write win over a delayed one, then rolls back", async () => {
    const other = "a0000000-0000-4000-8000-000000000002";
    const otherSession = "d0000000-0000-4000-8000-000000000002";
    const scope = { A: [OWNER, SESSION], B: [other, otherSession] } as const;
    database.sql(`insert into auth.users(id) values ('${OWNER}'), ('${other}');
      insert into auth.sessions(id,user_id) values ('${SESSION}','${OWNER}'), ('${otherSession}','${other}');`);
    database.applyFile(join(process.cwd(), "supabase/migrations/20261116220000_0242_message_notifications.sql"));
    database.applyFile(join(process.cwd(), "supabase/migrations/20261117100000_0243_message_notification_presence_order.sql"));
    database.sql(`insert into public.message_push_subscriptions(endpoint_hash, user_id, session_id, token) values ('legacy', '${OWNER}', '${SESSION}', 'legacy-token')`);
    database.applyFile(join(process.cwd(), "supabase/migrations/20261125090000_0267_message_push_binding_order.sql"));
    expect(database.sql("select bind_sequence from public.message_push_subscriptions where endpoint_hash='legacy'")).toBe("0");
    const call = (statement: string) => database.sql(`set role service_role; ${statement}; reset role;`);
    const release = (sequence: number, session: string | null) => call(`select public.message_notification_release('hash', 'private-token', ${sequence}, ${session ? `'${session}'` : "null"})`);
    const adapter: BindingVectorStore = {
      bind: async (owner, sequence) => call(`select public.message_notification_bind_ordered('${scope[owner][0]}', '${scope[owner][1]}', 'hash', 'private-token', ${sequence})`) === "t",
      release: async (owner, sequence) => { release(sequence, scope[owner][1]); },
      unbind: async sequence => { release(sequence, null); },
      owner: async () => {
        const owner = database.sql("select user_id from public.message_push_subscriptions where endpoint_hash='hash'");
        return owner === OWNER ? "A" : owner === other ? "B" : owner ? (() => { throw new Error(owner); })() : null;
      },
    };
    await exerciseBindingOrdering(adapter);
    await exerciseBindingOrdering(adapter, FAST_CLOCK_BASE());
    call(`select public.message_notification_release('legacy', 'legacy-token', 1, '${SESSION}')`);
    expect(database.sql("select count(*) from public.message_push_subscriptions where endpoint_hash='legacy'")).toBe("0");
    expect(call(`select public.message_notification_bind_ordered('${OWNER}', '${SESSION}', 'hash', 'private-token', 19)`)).toBe("t");
    expect(call(`select public.message_notification_bind_ordered('${OWNER}', '${SESSION}', 'hash', 'wrong-token', 20)`)).toBe("f");
    database.sql(`update public.message_push_subscriptions set active_conversation_id='${THREAD}', last_seen=now(), presence_generation=1, presence_activity_id=1, presence_revision=1`);
    expect(call(`select public.message_notification_bind_ordered('${OWNER}', '${SESSION}', 'hash', 'private-token', 21)`)).toBe("t");
    expect(database.sql(`select token from public.message_notification_targets('${OWNER}', '${THREAD}')`)).toBe("");
    expect(call(`select public.message_notification_bind_ordered('${other}', '${otherSession}', 'hash', 'private-token', 22)`)).toBe("t");
    expect(database.sql("select active_conversation_id is null and last_seen is null and presence_generation + presence_activity_id + presence_revision = 0 from public.message_push_subscriptions where endpoint_hash='hash'")).toBe("t");
    for (const role of ["anon", "authenticated"]) {
      expect(database.sql(`select has_function_privilege('${role}', 'public.message_notification_bind_ordered(uuid,uuid,text,text,bigint)', 'EXECUTE')`)).toBe("f");
      expect(database.sql(`select has_function_privilege('${role}', 'public.message_notification_release(text,text,bigint,uuid)', 'EXECUTE')`)).toBe("f");
    }
    database.applyFile(join(process.cwd(), "supabase/migrations/rollback/20261125090000_0267_message_push_binding_order_rollback.sql"));
    expect(database.sql("select to_regprocedure('public.message_notification_bind_ordered(uuid,uuid,text,text,bigint)') is null and to_regprocedure('public.message_notification_release(text,text,bigint,uuid)') is null")).toBe("t");
    expect(database.sql(`select user_id from public.message_push_subscriptions where endpoint_hash='hash'`)).toBe(other);
    expect(call(`select public.message_notification_bind('${OWNER}', '${SESSION}', 'hash', 'private-token')`)).toBe("t");
    database.applyFile(join(process.cwd(), "supabase/migrations/rollback/20261117100000_0243_message_notification_presence_order_rollback.sql"));
    database.applyFile(join(process.cwd(), "supabase/migrations/rollback/20261116220000_0242_message_notifications_rollback.sql"));
  });
});

describe("Plan push ownership migration", () => {
  it.each([false, true])("detaches a deleted owner with an existing tombstone: %s", (detached) => {
    const deletedUser = "a0000000-0000-4000-8000-000000000003";
    const deletedSession = "d0000000-0000-4000-8000-000000000003";
    const hash = "c".repeat(64);
    database.sql("create table if not exists public.plan_crew_members (plan_id uuid, user_id uuid, membership_revoked_at timestamptz)");
    database.applyFile(join(process.cwd(), "supabase/migrations/20261201170000_0282_plan_push_ownership.sql"));
    try {
      database.sql(`insert into auth.users(id) values ('${deletedUser}');
        insert into auth.sessions(id,user_id) values ('${deletedSession}','${deletedUser}'), ('${SESSION}','${OWNER}') on conflict do nothing;`);
      const detach = (sequence: number) => database.sql(`set role service_role;
        select * from public.plan_push_write_owner('${hash}', 'fake-deleted-device', 'web', null, null,
          '${deletedUser}', ${sequence}, null, '${deletedSession}', '${OWNER}', '${SESSION}'); reset role;`);
      expect(database.sql(`set role service_role;
        select * from public.plan_push_write_owner('${hash}', 'fake-deleted-device', 'web', '${deletedUser}', '${deletedSession}',
          null, 1, 0, null, null, null); reset role;`)).toBe("t|0");
      if (detached) expect(detach(2)).toBe("t|1");
      database.sql(`delete from auth.users where id='${deletedUser}'`);
      expect(detach(3)).toBe(detached ? "t|2" : "t|1");
      expect(database.sql(`select count(*) from public.plan_push_session_generations where user_id='${deletedUser}'`)).toBe("0");
      expect(detach(4)).toBe(detached ? "t|3" : "t|2");
      const generation = detached ? 3 : 2;
      expect(database.sql(`set role service_role;
        select * from public.plan_push_write_owner('${hash}', 'fake-deleted-device', 'web', '${OWNER}', '${SESSION}',
          null, 5, ${generation - 1}, null, null, null); reset role;`)).toBe(`t|${generation}`);
      expect(database.sql(`set role service_role;
        select * from public.plan_push_write_owner('${hash}', 'fake-deleted-device', 'web', '${OWNER}', '${SESSION}',
          null, 6, ${generation}, null, null, null); reset role;`)).toBe(`t|${generation}`);
    } finally {
      database.applyFile(join(process.cwd(), "supabase/migrations/rollback/20261201170000_0282_plan_push_ownership_rollback.sql"));
    }
  });

  it.each([true, false])("renews the current session after removal with an initial registration: %s", initiallyRegistered => {
    const hash = "c".repeat(64);
    const otherUser = "a0000000-0000-4000-8000-000000000002";
    const otherSession = "d0000000-0000-4000-8000-000000000002";
    database.sql("create table if not exists public.plan_crew_members (plan_id uuid, user_id uuid, membership_revoked_at timestamptz)");
    database.applyFile(join(process.cwd(), "supabase/migrations/20261201170000_0282_plan_push_ownership.sql"));
    try {
      database.sql(`insert into auth.sessions(id,user_id) values ('${SESSION}','${OWNER}') on conflict do nothing;
        insert into auth.users(id) values ('${otherUser}') on conflict do nothing;
        insert into auth.sessions(id,user_id) values ('${otherSession}','${otherUser}') on conflict do nothing;
        insert into public.plan_crew_members(plan_id,user_id) values ('${THREAD}','${OWNER}'), ('${THREAD}','${otherUser}')`);
      const bind = (user: string, session: string, sequence: number, generation: number) => database.sql(`set role service_role;
        select * from public.plan_push_write_owner('${hash}', 'fake-retry-device', 'ios', '${user}', '${session}', null, ${sequence}, ${generation}, null, null, null); reset role;`);
      const detach = (actor: string, session: string, expected: string, expectedSession: string, sequence: number) => database.sql(`set role service_role;
        select * from public.plan_push_write_owner('${hash}', 'fake-retry-device', 'ios', null, null, '${expected}', ${sequence}, null, '${expectedSession}', '${actor}', '${session}'); reset role;`);
      if (initiallyRegistered) expect(bind(OWNER, SESSION, 1, 0)).toBe("t|0");
      expect(detach(OWNER, SESSION, OWNER, SESSION, 2)).toBe("t|1");
      expect(database.sql(`select token from public.plan_push_targets('${THREAD}')`)).toBe("");
      expect(bind(OWNER, SESSION, 3, 0)).toBe("t|1");
      expect(bind(OWNER, SESSION, 4, 1)).toBe("t|1");
      expect(database.sql(`select token from public.plan_push_targets('${THREAD}')`)).toBe("fake-retry-device");
      expect(detach(otherUser, otherSession, OWNER, SESSION, 5)).toBe("t|2");
      expect(bind(OWNER, SESSION, 6, 2)).toBe("f|");
      expect(bind(otherUser, otherSession, 7, 2)).toBe("t|2");
      expect(detach(otherUser, otherSession, otherUser, otherSession, 8)).toBe("t|3");
      expect(detach(OWNER, SESSION, OWNER, SESSION, 9)).toBe("t|4");
      expect(bind(OWNER, SESSION, 10, 4)).toBe("f|");
      expect(database.sql(`select token from public.plan_push_targets('${THREAD}')`)).toBe("");
    } finally {
      database.applyFile(join(process.cwd(), "supabase/migrations/rollback/20261201170000_0282_plan_push_ownership_rollback.sql"));
    }
  });

  it("targets only active account sessions for 0298 and rolls back", () => {
    const users = ["a0000000-0000-4000-8000-000000000011", "a0000000-0000-4000-8000-000000000012", "a0000000-0000-4000-8000-000000000013"];
    const sessions = ["d0000000-0000-4000-8000-000000000011", "d0000000-0000-4000-8000-000000000012", "d0000000-0000-4000-8000-000000000013"];
    const migration = "20261203150000_0298_account_push_targets.sql";
    database.sql("create table if not exists public.plan_crew_members (plan_id uuid, user_id uuid, membership_revoked_at timestamptz)");
    database.sql("create table if not exists public.plans (id uuid primary key, start_time timestamptz)");
    database.applyFile(join(process.cwd(), "supabase/migrations/20261201170000_0282_plan_push_ownership.sql"));
    database.applyFile(join(process.cwd(), "supabase/migrations", migration));
    try {
      for (const [index, user] of users.entries()) {
        database.sql(`insert into auth.users(id) values ('${user}');
          insert into auth.sessions(id, user_id, not_after) values ('${sessions[index]}', '${user}', ${index === 2 ? "now() - interval '1 day'" : "null"});
          insert into public.plan_push_owners(token_hash, token, platform, user_id, session_id, sequence)
            values ('account-${index}', 'account-device-${index}', 'web', '${user}', '${sessions[index]}', 1);`);
      }
      const targets = (ids: string[]) => database.sql(`set role service_role;
        select token from public.account_push_targets(array[${ids.map((id) => `'${id}'`).join(",")}]::uuid[]) order by token; reset role;`);
      expect(targets(users)).toBe("account-device-0\naccount-device-1");
      expect(targets([users[1]!])).toBe("account-device-1");
      expect(targets([users[2]!])).toBe("");
      expect(targets([])).toBe("");
      expect(database.sql("select has_function_privilege('anon', 'public.account_push_targets(uuid[])', 'EXECUTE')")).toBe("f");
      expect(database.sql("select has_function_privilege('authenticated', 'public.account_push_targets(uuid[])', 'EXECUTE')")).toBe("f");

      const plan = "e0000000-0000-4000-8000-000000000011";
      database.sql(`insert into public.plans(id) values ('${plan}');
        insert into public.plan_crew_members(plan_id, user_id) values ('${plan}', '${users[0]}'), ('${plan}', '${users[1]}');`);
      const permitted = () => database.sql(`set role service_role;
        select token from public.plan_push_permitted_targets('${plan}', array['${users[0]}']::uuid[]); reset role;`);
      expect(permitted()).toBe("account-device-0");
      database.sql(`update public.plan_push_owners set user_id = '${users[1]}', session_id = '${sessions[1]}' where token = 'account-device-0'`);
      expect(permitted()).toBe("");
      expect(database.sql("select has_function_privilege('authenticated', 'public.plan_push_permitted_targets(uuid,uuid[])', 'EXECUTE')")).toBe("f");
      database.sql(`create table if not exists public.plan_stops (plan_id uuid, venue_id text, position integer);
        update public.plans set start_time = '2026-12-04 20:00Z' where id = '${plan}';
        insert into public.plan_stops values ('${plan}', 'lamb', 0);`);
      const claim = (hash: string, venue: string, time: string) => database.sql(`set role service_role;
        select public.claim_plan_start_alert('${plan}', '${hash}', '${venue}', '${time}'); reset role;`);
      expect(claim("lamb-8pm", "lamb", "2026-12-04 20:00Z")).toBe("t");
      expect(claim("lamb-8pm", "lamb", "2026-12-04 20:00Z")).toBe("f");
      database.sql(`update public.plans set start_time = '2026-12-04 21:00Z' where id = '${plan}'; update public.plan_stops set venue_id = 'crown' where plan_id = '${plan}';`);
      expect(claim("crown-9pm", "crown", "2026-12-04 21:00Z")).toBe("t");
      expect(claim("lamb-8pm", "lamb", "2026-12-04 20:00Z")).toBe("f");
      expect(database.sql("select has_function_privilege('authenticated', 'public.claim_plan_start_alert(uuid,text,text,timestamptz)', 'EXECUTE')")).toBe("f");
      expect(database.sql("select has_table_privilege('authenticated', 'public.plan_start_alerts', 'SELECT')")).toBe("f");
      database.sql(`delete from public.plans where id = '${plan}'`);
      expect(database.sql("select count(*) from public.plan_start_alerts")).toBe("0");
    } finally {
      database.applyFile(join(process.cwd(), "supabase/migrations/rollback", migration.replace(/\.sql$/, "_rollback.sql")));
      database.applyFile(join(process.cwd(), "supabase/migrations/rollback/20261201170000_0282_plan_push_ownership_rollback.sql"));
    }
    expect(database.sql("select to_regprocedure('public.account_push_targets(uuid[])') is null")).toBe("t");
    expect(database.sql("select to_regclass('public.plan_start_alerts') is null")).toBe("t");
  });

  it("keeps the later detach when an older bind arrives and denies browser access", () => {
    const migration = join(process.cwd(), "supabase/migrations/20261201170000_0282_plan_push_ownership.sql");
    const rollback = join(process.cwd(), "supabase/migrations/rollback/20261201170000_0282_plan_push_ownership_rollback.sql");
    const hash = "a".repeat(64);
    database.sql("create table if not exists public.plan_crew_members (plan_id uuid, user_id uuid, membership_revoked_at timestamptz)");
    database.applyFile(migration);
    database.sql(`insert into public.plan_crew_members(plan_id, user_id) values ('${THREAD}', '${OWNER}')`);
    database.sql(`insert into auth.sessions(id,user_id) values ('${SESSION}','${OWNER}') on conflict do nothing`);
    database.sql(`insert into auth.users(id) values ('a0000000-0000-4000-8000-000000000002') on conflict do nothing; insert into auth.sessions(id,user_id) values ('d0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000002') on conflict do nothing; insert into public.plan_crew_members(plan_id,user_id) values ('${THREAD}', 'a0000000-0000-4000-8000-000000000002')`);
    const write = (owner: string, session: string, sequence: number, generation = 0) => database.sql(`set role service_role; select * from public.plan_push_write_owner('${hash}', 'fake-device', 'ios', ${owner}, ${session}, '${OWNER}', ${sequence}, ${generation}, '${SESSION}', 'a0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000002'); reset role;`);
    expect(write("null", "null", 2)).toBe("t|1");
    expect(write(`'${OWNER}'`, `'${SESSION}'`, 1)).toBe("f|");
    expect(database.sql(`select token from public.plan_push_targets('${THREAD}')`)).toBe("");
    expect(write(`'${OWNER}'`, `'${SESSION}'`, 3)).toBe("f|");
    expect(write(`'${OWNER}'`, `'${SESSION}'`, 4, 1)).toBe("f|");
    expect(write("'a0000000-0000-4000-8000-000000000002'", "'d0000000-0000-4000-8000-000000000002'", 5, 1)).toBe("t|1");
    const otherHash = "b".repeat(64);
    const otherUser = "a0000000-0000-4000-8000-000000000002";
    const otherSession = "d0000000-0000-4000-8000-000000000002";
    expect(database.sql(`set role service_role; select * from public.plan_push_write_owner('${otherHash}', 'fake-other-device', 'ios', '${otherUser}', '${otherSession}', null, 1, 0, null, null, null); reset role;`)).toBe("t|0");
    expect(database.sql(`set role service_role; select * from public.plan_push_write_owner('${otherHash}', 'fake-other-device', 'ios', null, null, '${otherUser}', 2, null, '${otherSession}', '${OWNER}', '${SESSION}'); reset role;`)).toBe("t|1");
    expect(database.sql(`set role service_role; select * from public.plan_push_write_owner('${otherHash}', 'fake-other-device', 'ios', '${otherUser}', '${otherSession}', null, 3, 1, null, null, null); reset role;`)).toBe("f|");
    expect(database.sql(`select token from public.plan_push_targets('${THREAD}')`)).toBe("fake-device");
    expect(database.sql(`set role service_role; select * from public.plan_push_write_owner('${hash}', 'fake-device', 'ios', null, null, 'a0000000-0000-4000-8000-000000000002', 6, null, 'd0000000-0000-4000-8000-000000000002', '${OWNER}', '${SESSION}'); reset role;`)).toBe("t|2");
    expect(write(`'${OWNER}'`, `'${SESSION}'`, 7, 2)).toBe("t|2");
    expect(write("'a0000000-0000-4000-8000-000000000002'", "'d0000000-0000-4000-8000-000000000002'", 8, 2)).toBe("f|");
    database.sql("update public.plan_crew_members set membership_revoked_at=now()");
    expect(database.sql(`select token from public.plan_push_targets('${THREAD}')`)).toBe("");
    database.sql("update public.plan_crew_members set membership_revoked_at=null");
    database.sql(`delete from auth.sessions where id='${SESSION}'`);
    expect(database.sql(`select token from public.plan_push_targets('${THREAD}')`)).toBe("");
    expect(database.sql("select has_table_privilege('anon', 'public.plan_push_owners', 'SELECT')")).toBe("f");
    expect(database.sql("select has_function_privilege('authenticated', 'public.plan_push_targets(uuid)', 'EXECUTE')")).toBe("f");
    database.applyFile(rollback);
    expect(database.sql("select to_regclass('public.plan_push_owners') is null")).toBe("t");
  });
});
