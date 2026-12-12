import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startPostgres, type PostgresSession } from "./helpers/postgres";

const root = process.cwd();
const forward = join(root, "supabase/migrations/20261212130000_0320_message_online.sql");
const rollback = join(root, "supabase/migrations/rollback/20261212130000_0320_message_online_rollback.sql");
const account = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
let db: PostgresSession;

beforeAll(async () => {
  db = await startPostgres({ label: "message-online" });
  db.applyFile(join(root, "scripts/rls/session-fixture.sql"));
  db.sql(`
    create schema pubmax_private;
    create table public.profiles (id uuid primary key, user_id uuid, handle text, tombstoned_at timestamptz);
    create table public.conversations (id uuid primary key, kind text, handle_a text, handle_b text);
    create table public.messages (conversation_id uuid, sender_handle text, visibility_sequence bigint, unsent_at timestamptz);
    create table public.conversation_deletions (conversation_id uuid, handle text, deleted_sequence bigint);
    create table public.social_blocks (blocker_profile_id uuid, blocked_profile_id uuid);
    create table public.withdrawn_test (profile_id uuid, handle text);
    create function public.public_withdrawn_profiles() returns table(profile_id uuid, handle text)
      language sql as 'select profile_id, handle from public.withdrawn_test';
  `);
});

afterAll(async () => { await db?.stop(); });

describe("online status storage", () => {
  it("protects status from browser roles and removes it with the account", () => {
    db.applyFile(forward);
    db.sql(`insert into auth.users (id) values ('${account}'); insert into public.message_online_status (user_id, last_seen_at) values ('${account}', now());`);
    expect(db.sql(`select show_online from public.message_online_status where user_id = '${account}';`)).toBe("t");
    expect(db.expectRefusal("set role authenticated; select * from public.message_online_status;")).toContain("permission denied");
    expect(db.expectRefusal("set role anon; select * from public.message_online_status;")).toContain("permission denied");
    db.sql(`delete from auth.users where id = '${account}';`);
    expect(db.sql("select count(*) from public.message_online_status;")).toBe("0");
    db.applyFile(rollback);
    expect(db.sql("select to_regclass('public.message_online_status') is null;")).toBe("t");
  });
  it("only reveals people who exchanged live messages, with reciprocal privacy", () => {
    db.applyFile(forward);
    const a = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const b = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const c = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const chat = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    db.sql(`insert into auth.users(id) values ('${a}'), ('${b}'), ('${c}');
      insert into public.profiles(id,user_id,handle) values ('${a}','${a}','amy'), ('${b}','${b}','bea'), ('${c}','${c}','cat');
      insert into public.message_online_status(user_id,last_seen_at) values ('${a}',now()),('${b}',now()),('${c}',now());
      insert into public.conversations values ('${chat}','direct','amy','bea'), ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','group',null,null);
      insert into public.messages values ('${chat}','amy',1,null);`);
    const seen = (actor: string) => db.sql(`select coalesce(string_agg(handle, ',' order by handle),'') from public.message_online_read('${actor}');`);
    expect(seen(a)).toBe("");
    expect(seen(b)).toBe("");
    db.sql(`insert into public.messages values ('${chat}','bea',2,null);`);
    expect(seen(a)).toBe("bea");
    expect(seen(b)).toBe("amy");
    expect(seen(c)).toBe("");
    db.sql(`insert into public.social_blocks values ('${a}','${b}');`);
    expect(seen(a)).toBe("");
    db.sql("delete from public.social_blocks");
    db.sql(`insert into public.social_blocks values ('${b}','${a}');`);
    expect(seen(a)).toBe("");
    db.sql("delete from public.social_blocks");
    db.sql(`insert into public.withdrawn_test values ('${b}', 'bea');`);
    expect(seen(a)).toBe("");
    db.sql("delete from public.withdrawn_test");
    db.sql("insert into public.messages select md5(n::text)::uuid, 'other', n, null from generate_series(1, 10000) n; analyze public.messages;");
    expect(db.sql(`explain (costs off) select 1 from public.messages where conversation_id = '${chat}' and sender_handle = 'amy' and unsent_at is null and visibility_sequence > 0;`)).toContain("message_online_sent_idx");
    db.sql(`update public.message_online_status set show_online = false where user_id = '${b}';`);
    expect(seen(a)).toBe("");
    expect(seen(b)).toBe("");
    db.sql(`update public.message_online_status set show_online = true where user_id = '${b}';`);
    db.sql(`update public.messages set unsent_at = now() where sender_handle = 'bea';`);
    expect(seen(a)).toBe("");
    db.sql(`update public.messages set unsent_at = null where sender_handle = 'bea';
      insert into public.conversation_deletions values ('${chat}','bea',2);`);
    expect(seen(a)).toBe("");
    expect(db.expectRefusal(`set role authenticated; select * from public.message_online_read('${a}');`)).toContain("permission denied");
  });

  it("writes a heartbeat at most once per twenty-second window", () => {
    db.sql(`create table public.online_write_audit (n integer);
      create function public.record_online_write() returns trigger language plpgsql as $$ begin insert into public.online_write_audit values (1); return new; end $$;
      create trigger record_online_write after update on public.message_online_status for each row execute function public.record_online_write();
      update public.message_online_status set last_seen_at = now() - interval '21 seconds' where user_id = '${account}';
      truncate public.online_write_audit;
      select public.message_online_beat('${account}') from generate_series(1, 50);`);
    expect(db.sql("select count(*) from public.online_write_audit;")).toBe("1");
  });

});
